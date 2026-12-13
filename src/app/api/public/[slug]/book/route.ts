/**
 * POST /api/public/[slug]/book
 *
 * Powers the clinic's modernized public booking website using the exact same
 * overlap-locked `appointments` table and safety rules as the AI receptionist.
 */

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  buildIdempotencyKey,
  isOverlapError,
  planBooking,
  recommendAlternatives,
} from "@/lib/booking";
import { getSystemRepository } from "@/lib/repo";
import { classifyMessage } from "@/lib/safety";
import type { PaymentType } from "@/lib/supabase/types";
import { formatSastLabel, parseBusinessHours } from "@/lib/timezone";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

interface PublicBookBody {
  serviceTypeId?: string;
  patientName?: string;
  patientPhoneE164?: string;
  startsAtIso?: string;
  preferredWindow?: string;
  preferredLanguage?: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  whatsappOptIn?: boolean;
  note?: string;
  idempotencyKey?: string;
}

const PHONE_E164_RE = /^\+\d{9,15}$/;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  let body: PublicBookBody;
  try {
    body = (await request.json()) as PublicBookBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const patientName = body.patientName?.trim() ?? "";
  const patientPhone = body.patientPhoneE164?.trim() ?? "";
  if (patientName.length < 2 || !PHONE_E164_RE.test(patientPhone)) {
    return NextResponse.json(
      { error: "Please provide a valid name and phone number in international format (e.g. +27821234567)." },
      { status: 400 },
    );
  }

  const repo = getSystemRepository("public_booking");
  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic) {
    return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
  }

  const now = new Date();
  const hours = parseBusinessHours(clinic.business_hours_json);

  // Safety check on optional note/reason text
  if (body.note) {
    const safety = classifyMessage(body.note);
    if (safety.kind === "emergency") {
      await repo.recordAuditEvent({
        clinicId: clinic.id,
        eventType: "public.emergency_referred",
        entityType: "clinic",
        entityId: clinic.id,
        metadata: { categories: safety.categories },
      });
      return NextResponse.json(
        {
          booked: false,
          action: "emergency_referred",
          message: safety.reply,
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
        idempotencyKey: body.idempotencyKey?.trim() || buildIdempotencyKey(`web_${randomUUID()}`, "medication"),
        source: "manual",
        requestType: "medication_enquiry",
        callerName: patientName,
        callerPhoneE164: patientPhone,
        preferredWindow: body.preferredWindow?.trim() || "Staff medication follow-up",
        preferredLanguage: body.preferredLanguage ?? "en",
        isAfterHours: cbPlan.isAfterHours,
        urgencyFlag: "medication_staff_only",
        responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
      });
      return NextResponse.json({
        booked: false,
        action: "medication_staff_only",
        callbackId: callback.id,
        message: safety.reply,
      });
    }
  }

  const services = await repo.listServiceTypes(clinic.id, true);
  const service = (body.serviceTypeId ? services.find((s) => s.id === body.serviceTypeId) : services[0]) ?? null;
  if (!service) {
    return NextResponse.json({ error: "Selected service is unavailable" }, { status: 422 });
  }

  // True idempotency: if this exact booking request already succeeded, return it cleanly.
  if (body.idempotencyKey?.trim()) {
    const existingByKey = await repo.getAppointmentByIdempotencyKey(clinic.id, body.idempotencyKey.trim());
    if (existingByKey) {
      return NextResponse.json(
        {
          booked: true,
          action: "confirmed",
          created: false,
          appointment: {
            id: existingByKey.id,
            startsAt: existingByKey.starts_at,
            endsAt: existingByKey.ends_at,
            labelSast: formatSastLabel(new Date(existingByKey.starts_at)),
            serviceName: service.name,
          },
          message: `Booked! Your appointment at ${clinic.name} is confirmed for ${formatSastLabel(new Date(existingByKey.starts_at))}.`,
        },
        { status: 200 },
      );
    }
  }

  const requestedStart = body.startsAtIso ? new Date(body.startsAtIso) : undefined;
  if (body.startsAtIso && (!requestedStart || Number.isNaN(requestedStart.getTime()))) {
    return NextResponse.json({ error: "Invalid appointment time" }, { status: 400 });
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

  if (plan.kind === "callback_request") {
    const { callback, created } = await repo.createCallback({
      clinicId: clinic.id,
      idempotencyKey: body.idempotencyKey?.trim() || buildIdempotencyKey(`web_${randomUUID()}`, "callback"),
      source: "manual",
      requestType: "new_appointment",
      callerName: patientName,
      callerPhoneE164: patientPhone,
      preferredWindow: body.preferredWindow?.trim() || (requestedStart ? formatSastLabel(requestedStart) : "Next open slot"),
      preferredLanguage: body.preferredLanguage ?? "en",
      paymentType: body.paymentType ?? "unknown",
      medicalAidScheme: body.paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
      isAfterHours: plan.isAfterHours,
      urgencyFlag: "routine",
      responseDueAt: plan.responseDueAt?.toISOString() ?? null,
    });
    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "public.callback_queued",
      entityType: "callback_request",
      entityId: callback.id,
      metadata: { because: plan.because, created },
    });
    return NextResponse.json({
      booked: false,
      action: "callback_queued",
      callbackId: callback.id,
      message: `Your request has been sent to ${clinic.name}. You are not booked yet — reception will contact you to confirm.`,
    });
  }

  if (plan.kind === "alternatives" || plan.kind === "offer_slots") {
    const slots = plan.kind === "alternatives" ? plan.alternatives : plan.slots;
    return NextResponse.json(
      {
        booked: false,
        action: "offer_alternatives",
        reason: plan.kind === "alternatives" ? plan.reason : "no_time_selected",
        alternatives: slots.map((s) => ({
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          labelSast: formatSastLabel(s.startsAt),
        })),
        message: "That time is no longer available. Please pick one of the next open slots below.",
      },
      { status: 409 },
    );
  }

  try {
    const key = body.idempotencyKey?.trim() || buildIdempotencyKey(`web_${randomUUID()}`, "book");
    const { appointment, created } = await repo.createAppointment({
      clinicId: clinic.id,
      serviceTypeId: service.id,
      idempotencyKey: key,
      patientName,
      patientPhoneE164: patientPhone,
      startsAt: plan.slot.startsAt.toISOString(),
      endsAt: plan.slot.endsAt.toISOString(),
      source: "web_booking",
      paymentType: body.paymentType ?? "unknown",
      medicalAidScheme: body.paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
    });

    // Keep paperless patient directory updated with admin-only contact & payment scheme
    if (created) {
      void repo.upsertPatient({
        clinicId: clinic.id,
        fullName: patientName,
        phoneE164: patientPhone,
        preferredLanguage: body.preferredLanguage ?? "en",
        paymentType: body.paymentType ?? "unknown",
        medicalAidScheme: body.paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
        whatsappOptIn: Boolean(body.whatsappOptIn),
      });
    }

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "public.appointment_confirmed",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { service_type_id: service.id, created },
    });

    if (body.whatsappOptIn && created) {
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

    return NextResponse.json(
      {
        booked: true,
        action: "confirmed",
        created,
        appointment: {
          id: appointment.id,
          startsAt: appointment.starts_at,
          endsAt: appointment.ends_at,
          labelSast: formatSastLabel(new Date(appointment.starts_at)),
          serviceName: service.name,
        },
        message: `Booked! Your appointment at ${clinic.name} is confirmed for ${formatSastLabel(new Date(appointment.starts_at))}.`,
      },
      { status: created ? 201 : 200 },
    );
  } catch (err) {
    if (isOverlapError(err)) {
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
          message: "Someone else just booked that exact slot. Here are the next available times.",
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Could not save booking" }, { status: 500 });
  }
}
