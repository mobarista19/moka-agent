/**
 * POST /api/webhooks/retell/availability
 *
 * Retell AI tool call: returns the clinic's next open Africa/Johannesburg slots
 * (default 2–3 choices) so the voice assistant can offer real times — including
 * tomorrow morning when someone calls late at night. Zero patient PII returned.
 */

import { NextRequest, NextResponse } from "next/server";
import { planBooking } from "@/lib/booking";
import { getWebhookRepository } from "@/lib/repo";
import { buildAfterHoursPrompt } from "@/lib/safety";
import { formatSastLabel, parseBusinessHours } from "@/lib/timezone";
import { requireVerified, verifyRetellSignature, WebhookAuthError } from "@/lib/webhook-auth";

interface RetellAvailabilityBody {
  agent_id?: string;
  service_type_id?: string;
  requested_start_iso?: string;
  offer_count?: number;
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

    let body: RetellAvailabilityBody;
    try {
      body = JSON.parse(rawBody) as RetellAvailabilityBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (!body.agent_id) {
      return NextResponse.json({ error: "Missing agent_id" }, { status: 400 });
    }

    const repo = getWebhookRepository(proof);
    const clinic = await repo.getClinicByRetellAgentId(body.agent_id);
    if (!clinic) {
      return NextResponse.json({ error: "Unknown agent" }, { status: 404 });
    }

    const services = await repo.listServiceTypes(clinic.id, true);
    const service =
      (body.service_type_id ? services.find((s) => s.id === body.service_type_id) : services[0]) ?? null;
    if (!service) {
      return NextResponse.json({ error: "No active bookable services configured" }, { status: 422 });
    }

    const now = new Date();
    const hours = parseBusinessHours(clinic.business_hours_json);
    const appointments = await repo.listAppointments(clinic.id, now.toISOString());
    const existing = appointments.map((a) => ({
      startsAt: new Date(a.starts_at),
      endsAt: new Date(a.ends_at),
      status: a.status,
    }));

    const requestedStart = body.requested_start_iso ? new Date(body.requested_start_iso) : undefined;
    if (requestedStart && Number.isNaN(requestedStart.getTime())) {
      return NextResponse.json({ error: "Invalid requested_start_iso" }, { status: 400 });
    }

    const plan = planBooking({
      bookingMode: clinic.booking_mode,
      hours,
      service: { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes },
      existing,
      now,
      requestedStart,
      callbackSlaMinutes: clinic.default_callback_sla_minutes,
      offerCount: Math.min(Math.max(body.offer_count ?? 3, 1), 6),
    });

    const slots =
      plan.kind === "book"
        ? [plan.slot]
        : plan.kind === "offer_slots"
          ? plan.slots
          : plan.kind === "alternatives"
            ? plan.alternatives
            : [];

    return NextResponse.json({
      clinicName: clinic.name,
      bookingMode: clinic.booking_mode,
      timezone: clinic.timezone,
      service: { id: service.id, name: service.name, durationMinutes: service.duration_minutes },
      isAfterHours: plan.isAfterHours,
      planKind: plan.kind,
      slots: slots.map((s) => ({
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        labelSast: formatSastLabel(s.startsAt),
      })),
      afterHoursNotice: plan.isAfterHours
        ? buildAfterHoursPrompt({
            clinicName: clinic.name,
            specialty: clinic.specialty,
            bookingMode: clinic.booking_mode,
            nextSlots: slots.map((s) => s.startsAt),
            nextOpening: plan.kind === "callback_request" ? plan.nextOpening : null,
          })
        : null,
    });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Availability lookup failed" }, { status: 500 });
  }
}
