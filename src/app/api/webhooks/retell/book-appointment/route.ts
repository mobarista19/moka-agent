/**
 * POST /api/webhooks/retell/book-appointment
 *
 * Replaces the unsafe starter-repo booking route from Stage 01:
 *   - Verifies `x-retell-signature` before touching the database.
 *   - Resolves clinic strictly from `agent_id` (never trusts payload clinic_id).
 *   - Runs deterministic emergency & medication safety checks FIRST.
 *   - In `direct_booking` mode: uses `planBooking` + atomic insert with
 *     `idempotency_key`. On overlap (`23P01`), re-reads fresh appointments and
 *     returns the next 2 open Johannesburg slots.
 *   - In `callback_queue` mode: never promises a booking; saves a callback
 *     request with an explicit response deadline.
 *   - Sends optional neutral WhatsApp confirmation asynchronously AFTER commit.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  buildIdempotencyKey,
  isOverlapError,
  planBooking,
  recommendAlternatives,
} from "@/lib/booking";
import { getWebhookRepository } from "@/lib/repo";
import { classifyMessage } from "@/lib/safety";
import { formatSastLabel, parseBusinessHours } from "@/lib/timezone";
import { requireVerified, verifyRetellSignature, WebhookAuthError } from "@/lib/webhook-auth";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

interface RetellBookBody {
  agent_id?: string;
  call_id?: string;
  service_type_id?: string;
  patient_name?: string;
  patient_phone_e164?: string;
  starts_at_iso?: string;
  preferred_language?: string;
  whatsapp_opt_in?: boolean;
  caller_utterance?: string;
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const apiKey = process.env.RETELL_API_KEY ?? "";

  try {
    const ok = verifyRetellSignature({
      apiKey,
      rawBody,
      signature: request.headers.get("x-retell-signature"),
    });
    const proof = requireVerified("retell", ok);

    let body: RetellBookBody;
    try {
      body = JSON.parse(rawBody) as RetellBookBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (!body.agent_id || !body.call_id || !body.patient_name || !body.patient_phone_e164) {
      return NextResponse.json(
        { error: "Missing required fields (agent_id, call_id, patient_name, patient_phone_e164)" },
        { status: 400 },
      );
    }

    const repo = getWebhookRepository(proof);
    const clinic = await repo.getClinicByRetellAgentId(body.agent_id);
    if (!clinic) {
      return NextResponse.json({ error: "Unknown agent" }, { status: 404 });
    }

    const now = new Date();
    const hours = parseBusinessHours(clinic.business_hours_json);

    // 1. Deterministic safety gate FIRST (emergency > medication > routine)
    if (body.caller_utterance) {
      const safety = classifyMessage(body.caller_utterance);
      if (safety.kind === "emergency") {
        await repo.upsertCallLog({
          clinicId: clinic.id,
          externalCallId: body.call_id,
          channel: "voice_ai",
          callerPhoneE164: body.patient_phone_e164,
          emergencyTriggered: true,
          outcome: "emergency_referred",
        });
        await repo.recordAuditEvent({
          clinicId: clinic.id,
          eventType: "safety.emergency_referred",
          entityType: "call_log",
          metadata: { categories: safety.categories },
        });
        return NextResponse.json(
          {
            booked: false,
            action: "emergency_referred",
            spokenReply: safety.reply,
          },
          { status: 200 },
        );
      }

      if (safety.kind === "medication_staff_only") {
        const cbPlan = planBooking({
          bookingMode: "callback_queue",
          hours,
          service: { durationMinutes: 30, bufferMinutes: 0 },
          existing: [],
          now,
          callbackSlaMinutes: clinic.default_callback_sla_minutes,
        });
        const { callback } = await repo.createCallback({
          clinicId: clinic.id,
          idempotencyKey: buildIdempotencyKey(body.call_id, "medication_enquiry"),
          source: "voice_ai",
          requestType: "medication_enquiry",
          callerName: body.patient_name,
          callerPhoneE164: body.patient_phone_e164,
          preferredWindow: "Staff medication follow-up",
          preferredLanguage: body.preferred_language ?? "en",
          isAfterHours: cbPlan.isAfterHours,
          urgencyFlag: "medication_staff_only",
          responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
        });
        await repo.recordAuditEvent({
          clinicId: clinic.id,
          eventType: "callback.medication_routed",
          entityType: "callback_request",
          entityId: callback.id,
          metadata: { urgency_flag: "medication_staff_only" },
        });
        return NextResponse.json(
          {
            booked: false,
            action: "medication_staff_only",
            callbackId: callback.id,
            spokenReply: safety.reply,
          },
          { status: 200 },
        );
      }
    }

    const idempotencyKey = buildIdempotencyKey(body.call_id, "book_appointment");
    const existingByKey = await repo.getAppointmentByIdempotencyKey(clinic.id, idempotencyKey);
    if (existingByKey) {
      return NextResponse.json({
        booked: true,
        action: "confirmed",
        created: false,
        appointment: {
          id: existingByKey.id,
          startsAt: existingByKey.starts_at,
          endsAt: existingByKey.ends_at,
          labelSast: formatSastLabel(new Date(existingByKey.starts_at)),
          status: existingByKey.status,
        },
        spokenReply: `You're booked in at ${clinic.name} for ${formatSastLabel(new Date(existingByKey.starts_at))}.`,
      });
    }

    const services = await repo.listServiceTypes(clinic.id, true);
    const service =
      (body.service_type_id ? services.find((s) => s.id === body.service_type_id) : services[0]) ?? null;
    if (!service) {
      return NextResponse.json({ error: "No active service types" }, { status: 422 });
    }

    const requestedStart = body.starts_at_iso ? new Date(body.starts_at_iso) : undefined;
    if (body.starts_at_iso && (!requestedStart || Number.isNaN(requestedStart.getTime()))) {
      return NextResponse.json({ error: "Invalid starts_at_iso" }, { status: 400 });
    }

    const appointments = await repo.listAppointments(clinic.id, now.toISOString());
    const existing = appointments.map((a) => ({
      startsAt: new Date(a.starts_at),
      endsAt: new Date(a.ends_at),
      status: a.status,
    }));

    const plan = planBooking({
      bookingMode: clinic.booking_mode,
      hours,
      service: { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes },
      existing,
      now,
      requestedStart,
      callbackSlaMinutes: clinic.default_callback_sla_minutes,
    });

    // 2. Callback queue mode (or no open slots)
    if (plan.kind === "callback_request") {
      const { callback, created } = await repo.createCallback({
        clinicId: clinic.id,
        idempotencyKey: buildIdempotencyKey(body.call_id, "book_fallback_callback"),
        source: "voice_ai",
        requestType: "new_appointment",
        callerName: body.patient_name,
        callerPhoneE164: body.patient_phone_e164,
        preferredWindow: requestedStart ? formatSastLabel(requestedStart) : "Next available slot",
        preferredLanguage: body.preferred_language ?? "en",
        isAfterHours: plan.isAfterHours,
        urgencyFlag: "routine",
        responseDueAt: plan.responseDueAt?.toISOString() ?? null,
      });

      await repo.recordAuditEvent({
        clinicId: clinic.id,
        eventType: "callback.created",
        entityType: "callback_request",
        entityId: callback.id,
        metadata: { source: "voice_ai", because: plan.because, created },
      });

      const dueLabel = plan.responseDueAt ? formatSastLabel(plan.responseDueAt) : "when the practice opens";
      return NextResponse.json({
        booked: false,
        action: "callback_queued",
        callbackId: callback.id,
        isAfterHours: plan.isAfterHours,
        spokenReply:
          `I've sent your request to ${clinic.name}'s reception team. You are not booked yet — ` +
          `the team will contact you by ${dueLabel}.`,
      });
    }

    // 3. Requested time unavailable -> offer next 2 alternatives
    if (plan.kind === "alternatives" || plan.kind === "offer_slots") {
      const slots = plan.kind === "alternatives" ? plan.alternatives : plan.slots;
      return NextResponse.json(
        {
          booked: false,
          action: "offer_alternatives",
          reason: plan.kind === "alternatives" ? plan.reason : "no_time_specified",
          alternatives: slots.map((s) => ({
            startsAt: s.startsAt.toISOString(),
            endsAt: s.endsAt.toISOString(),
            labelSast: formatSastLabel(s.startsAt),
          })),
          spokenReply:
            slots.length >= 2
              ? `That time isn't free, but I have ${formatSastLabel(slots[0]!.startsAt)} or ${formatSastLabel(slots[1]!.startsAt)} available. Which works better for you?`
              : `I have ${formatSastLabel(slots[0]!.startsAt)} available. Would you like me to book that?`,
        },
        { status: plan.kind === "alternatives" ? 409 : 200 },
      );
    }

    // 4. Direct booking: atomic insert with overlap protection
    try {
      const { appointment, created } = await repo.createAppointment({
        clinicId: clinic.id,
        serviceTypeId: service.id,
        idempotencyKey: buildIdempotencyKey(body.call_id, "book_appointment"),
        patientName: body.patient_name,
        patientPhoneE164: body.patient_phone_e164,
        startsAt: plan.slot.startsAt.toISOString(),
        endsAt: plan.slot.endsAt.toISOString(),
        source: "voice_ai",
      });

      await repo.recordAuditEvent({
        clinicId: clinic.id,
        eventType: "appointment.confirmed",
        entityType: "appointment",
        entityId: appointment.id,
        metadata: { source: "voice_ai", is_after_hours: plan.isAfterHours, created },
      });

      // Async neutral WhatsApp confirmation AFTER commit (only if caller opted in)
      const patientPhone = body.patient_phone_e164;
      if (body.whatsapp_opt_in && created) {
        void sendNeutralWhatsAppTemplate({
          clinic,
          toPhoneE164: patientPhone,
          templateName: "appointment_confirmed_neutral",
          parameters: [clinic.name, formatSastLabel(plan.slot.startsAt)],
        }).then((sent) =>
          repo.recordWhatsAppMessage({
            clinicId: clinic.id,
            metaMessageId: sent.metaMessageId,
            direction: "outbound",
            peerPhoneE164: patientPhone,
            templateName: "appointment_confirmed_neutral",
            messageCategory: "utility",
            deliveryStatus: sent.status,
          }),
        );
      }

      return NextResponse.json({
        booked: true,
        action: "confirmed",
        created,
        appointment: {
          id: appointment.id,
          startsAt: appointment.starts_at,
          endsAt: appointment.ends_at,
          labelSast: formatSastLabel(new Date(appointment.starts_at)),
          status: appointment.status,
        },
        spokenReply: `You're booked in at ${clinic.name} for ${formatSastLabel(new Date(appointment.starts_at))}.`,
      });
    } catch (insertErr) {
      if (isOverlapError(insertErr)) {
        const fresh = await repo.listAppointments(clinic.id, now.toISOString());
        const alternatives = recommendAlternatives({
          hours,
          service: { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes },
          existing: fresh.map((a) => ({
            startsAt: new Date(a.starts_at),
            endsAt: new Date(a.ends_at),
            status: a.status,
          })),
          now,
          requestedStart: plan.slot.startsAt,
          count: 2,
        });
        return NextResponse.json(
          {
            booked: false,
            action: "offer_alternatives",
            reason: "conflict",
            alternatives: alternatives.map((s) => ({
              startsAt: s.startsAt.toISOString(),
              endsAt: s.endsAt.toISOString(),
              labelSast: formatSastLabel(s.startsAt),
            })),
            spokenReply:
              alternatives.length > 0
                ? `Someone just took that slot. The next open times are ${alternatives.map((s) => formatSastLabel(s.startsAt)).join(" or ")}. Which would you like?`
                : "Someone just took that slot and there are no nearby slots open. I can log a callback request for reception.",
          },
          { status: 409 },
        );
      }
      throw insertErr;
    }
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Booking failed" }, { status: 500 });
  }
}
