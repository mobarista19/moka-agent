/**
 * POST /api/sandbox/simulate
 *
 * Sandbox-only test harness letting the founder test Voice AI turns, WhatsApp
 * Setswana/English code-switching, GP/dental emergencies, medication routing,
 * and after-hours next-day booking right from the browser — zero paid API keys
 * needed. Strictly refuses any non-sandbox clinic.
 */

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { buildIdempotencyKey, planBooking } from "@/lib/booking";
import { getSystemRepository, isSupabaseConfigured } from "@/lib/repo";
import {
  buildAfterHoursPrompt,
  buildAiDisclosure,
  buildHumanOptOutText,
  classifyMessage,
  detectHumanRequest,
} from "@/lib/safety";
import { formatSastLabel, parseBusinessHours, sastDateOf, sastToUtc } from "@/lib/timezone";
import { triageInboundWhatsAppText } from "@/lib/whatsapp-client";

interface SimulateBody {
  clinicSlug?: string;
  channel?: "voice_ai" | "whatsapp";
  callerName?: string;
  callerPhoneE164?: string;
  message?: string;
  simulateAfterHours?: boolean;
  autoBookFirstSlot?: boolean;
}

export async function POST(request: NextRequest) {
  if (isSupabaseConfigured() && process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Simulator is disabled in live mode" }, { status: 403 });
  }

  let body: SimulateBody;
  try {
    body = (await request.json()) as SimulateBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const slug = body.clinicSlug || "sandton-smile-dental";
  const channel = body.channel || "voice_ai";
  const callerName = body.callerName?.trim() || "Sandbox Caller";
  const callerPhone = body.callerPhoneE164?.trim() || "+27110009999";
  const message = body.message?.trim() || "";

  const repo = getSystemRepository("public_booking");
  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic || !clinic.is_sandbox) {
    return NextResponse.json({ error: "Sandbox clinic not found" }, { status: 404 });
  }

  const hours = parseBusinessHours(clinic.business_hours_json);
  // Allow simulating an 23:15 SAST night call deterministically
  const now = body.simulateAfterHours
    ? sastToUtc(sastDateOf(new Date()), 23 * 60 + 15)
    : new Date();

  if (channel === "whatsapp") {
    const triage = triageInboundWhatsAppText(clinic, message);
    const metaId = `sim_wa_${randomUUID()}`;

    await repo.recordWhatsAppMessage({
      clinicId: clinic.id,
      metaMessageId: metaId,
      direction: "inbound",
      peerPhoneE164: callerPhone,
      messageCategory: "service",
      deliveryStatus: "delivered",
      detectedLanguage: triage.language,
    });

    let createdCallbackId: string | null = null;
    if (triage.kind !== "emergency") {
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
        idempotencyKey: buildIdempotencyKey(metaId, "sim_whatsapp"),
        source: "whatsapp",
        requestType: triage.requestType,
        callerName,
        callerPhoneE164: callerPhone,
        preferredWindow: message.slice(0, 120) || "WhatsApp reply",
        preferredLanguage: triage.language,
        isAfterHours: cbPlan.isAfterHours,
        urgencyFlag: triage.urgencyFlag,
        responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
      });
      createdCallbackId = callback.id;
    }

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: `simulator.whatsapp.${triage.kind}`,
      entityType: createdCallbackId ? "callback_request" : "whatsapp_message",
      entityId: createdCallbackId,
      metadata: { language: triage.language, code_switching: triage.codeSwitching },
    });

    return NextResponse.json({
      channel: "whatsapp",
      clinicName: clinic.name,
      outcome: triage.kind,
      detectedLanguage: triage.language,
      codeSwitching: triage.codeSwitching,
      reply: triage.replyText,
      createdCallbackId,
    });
  }

  // Voice AI simulation
  const opening = buildAiDisclosure(clinic.name);
  const safety = classifyMessage(message);
  const callId = `sim_call_${randomUUID()}`;

  if (safety.kind === "emergency") {
    await repo.upsertCallLog({
      clinicId: clinic.id,
      externalCallId: callId,
      channel: "web_sandbox",
      callerPhoneE164: callerPhone,
      isAfterHours: Boolean(body.simulateAfterHours),
      aiDisclosed: true,
      emergencyTriggered: true,
      outcome: "emergency_referred",
    });
    return NextResponse.json({
      channel: "voice_ai",
      clinicName: clinic.name,
      opening,
      outcome: "emergency_referred",
      categories: safety.categories,
      reply: safety.reply,
    });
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
      idempotencyKey: buildIdempotencyKey(callId, "sim_medication"),
      source: "voice_ai",
      requestType: "medication_enquiry",
      callerName,
      callerPhoneE164: callerPhone,
      preferredWindow: "Staff medication follow-up",
      preferredLanguage: "en",
      isAfterHours: cbPlan.isAfterHours,
      urgencyFlag: "medication_staff_only",
      responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
    });
    return NextResponse.json({
      channel: "voice_ai",
      clinicName: clinic.name,
      opening,
      outcome: "medication_staff_only",
      reply: safety.reply,
      createdCallbackId: callback.id,
    });
  }

  if (detectHumanRequest(message)) {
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
      idempotencyKey: buildIdempotencyKey(callId, "sim_human_opt_out"),
      source: "voice_ai",
      requestType: "general_callback",
      callerName,
      callerPhoneE164: callerPhone,
      preferredWindow: "Caller requested human callback",
      preferredLanguage: "en",
      isAfterHours: cbPlan.isAfterHours,
      urgencyFlag: "routine",
      responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
    });
    return NextResponse.json({
      channel: "voice_ai",
      clinicName: clinic.name,
      opening,
      outcome: "declined_ai",
      reply: buildHumanOptOutText({
        withinStaffedHours: !cbPlan.isAfterHours,
        hasDirectTransfer: Boolean(clinic.direct_transfer_number_e164),
      }),
      createdCallbackId: callback.id,
    });
  }

  const services = await repo.listServiceTypes(clinic.id, true);
  const service = services[0];
  const existingAppts = await repo.listAppointments(clinic.id, now.toISOString());
  const plan = planBooking({
    bookingMode: clinic.booking_mode,
    hours,
    service: {
      durationMinutes: service?.duration_minutes ?? 30,
      bufferMinutes: service?.buffer_minutes ?? 0,
    },
    existing: existingAppts.map((a) => ({
      startsAt: new Date(a.starts_at),
      endsAt: new Date(a.ends_at),
      status: a.status,
    })),
    now,
    callbackSlaMinutes: clinic.default_callback_sla_minutes,
    offerCount: 2,
  });

  if (plan.kind === "offer_slots" && body.autoBookFirstSlot && service && plan.slots[0]) {
    const chosen = plan.slots[0];
    const { appointment } = await repo.createAppointment({
      clinicId: clinic.id,
      serviceTypeId: service.id,
      idempotencyKey: buildIdempotencyKey(callId, "sim_book"),
      patientName: callerName,
      patientPhoneE164: callerPhone,
      startsAt: chosen.startsAt.toISOString(),
      endsAt: chosen.endsAt.toISOString(),
      source: "voice_ai",
    });
    const prefix = plan.isAfterHours
      ? buildAfterHoursPrompt({
          clinicName: clinic.name,
          specialty: clinic.specialty,
          bookingMode: clinic.booking_mode,
          nextSlots: [chosen.startsAt],
        }) + " "
      : "";
    return NextResponse.json({
      channel: "voice_ai",
      clinicName: clinic.name,
      opening,
      outcome: "appointment_booked",
      isAfterHours: plan.isAfterHours,
      reply: `${prefix}Booked! You're confirmed for ${formatSastLabel(chosen.startsAt)}.`,
      createdAppointmentId: appointment.id,
      bookedSlotSast: formatSastLabel(chosen.startsAt),
    });
  }

  const slots = plan.kind === "offer_slots" ? plan.slots : [];
  const reply = plan.isAfterHours
    ? buildAfterHoursPrompt({
        clinicName: clinic.name,
        specialty: clinic.specialty,
        bookingMode: clinic.booking_mode,
        nextSlots: slots.map((s) => s.startsAt),
        nextOpening: plan.kind === "callback_request" ? plan.nextOpening : null,
      })
    : slots.length > 0
      ? `I have live openings at ${slots.map((s) => formatSastLabel(s.startsAt)).join(" or ")}. Would you like me to book one of those?`
      : `I'll log a callback request for ${clinic.name}'s reception team to confirm a time with you.`;

  return NextResponse.json({
    channel: "voice_ai",
    clinicName: clinic.name,
    opening,
    outcome: plan.kind,
    isAfterHours: plan.isAfterHours,
    offeredSlots: slots.map((s) => ({
      startsAt: s.startsAt.toISOString(),
      labelSast: formatSastLabel(s.startsAt),
    })),
    reply,
  });
}
