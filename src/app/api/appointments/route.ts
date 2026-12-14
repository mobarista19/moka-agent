/**
 * GET  /api/appointments — authenticated staff appointments list for their clinic.
 * POST /api/appointments — staff book a specific slot (e.g. a follow-up chosen
 *      with the patient at the desk or in the consult room). Optionally links
 *      the booking to a checkout handoff card so reception sees it as done.
 */

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { buildIdempotencyKey, checkSlotAvailability, isOverlapError, recommendAlternatives } from "@/lib/booking";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { PaymentType } from "@/lib/supabase/types";
import { formatSastLabel, parseBusinessHours } from "@/lib/timezone";

const PHONE_E164_RE = /^\+\d{9,15}$/;
const PAYMENT_TYPES: PaymentType[] = ["cash", "medical_aid", "unknown"];

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const fromIso = request.nextUrl.searchParams.get("from") || undefined;
    const toIso = request.nextUrl.searchParams.get("to") || undefined;

    const [appointments, services] = await Promise.all([
      repo.listAppointments(staff.clinicId, fromIso, toIso),
      repo.listServiceTypes(staff.clinicId),
    ]);

    const serviceNames = Object.fromEntries(services.map((s) => [s.id, s.name]));
    return NextResponse.json({
      clinicId: staff.clinicId,
      mode: repo.mode,
      appointments: appointments.map((a) => ({
        ...a,
        service_name: a.service_type_id ? (serviceNames[a.service_type_id] ?? "Visit") : "Visit",
      })),
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load appointments" }, { status: 500 });
  }
}

interface StaffBookBody {
  patientName?: string;
  patientPhoneE164?: string;
  startsAtIso?: string;
  serviceTypeId?: string | null;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  idempotencyKey?: string;
  checkoutHandoffId?: string | null;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: StaffBookBody;
    try {
      body = (await request.json()) as StaffBookBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const patientName = typeof body.patientName === "string" ? body.patientName.trim() : "";
    const patientPhone = typeof body.patientPhoneE164 === "string" ? body.patientPhoneE164.trim() : "";
    if (patientName.length < 2 || !PHONE_E164_RE.test(patientPhone)) {
      return NextResponse.json(
        { error: "Provide a patient name and phone number in international format (e.g. +27821234567)." },
        { status: 400 },
      );
    }
    const startsAt = typeof body.startsAtIso === "string" ? new Date(body.startsAtIso) : null;
    if (!startsAt || Number.isNaN(startsAt.getTime())) {
      return NextResponse.json({ error: "Provide startsAtIso for the slot to book." }, { status: 400 });
    }
    if (body.paymentType !== undefined && !PAYMENT_TYPES.includes(body.paymentType)) {
      return NextResponse.json({ error: "Invalid paymentType" }, { status: 400 });
    }
    const paymentType = body.paymentType ?? "unknown";

    const repo = getStaffRepository(staff.accessToken);
    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    const handoffId = typeof body.checkoutHandoffId === "string" ? body.checkoutHandoffId.trim() : "";
    if (handoffId) {
      const handoff = (await repo.listCheckoutHandoffs(staff.clinicId)).find((h) => h.id === handoffId);
      if (!handoff) {
        return NextResponse.json({ error: "Checkout handoff not found" }, { status: 404 });
      }
      if (handoff.followUpAppointmentId) {
        return NextResponse.json(
          { error: "A follow-up is already booked for this checkout.", handoff },
          { status: 409 },
        );
      }
    }

    const services = (await repo.listServiceTypes(staff.clinicId)).filter((s) => s.is_active);
    const service = (body.serviceTypeId ? services.find((s) => s.id === body.serviceTypeId) : services[0]) ?? null;
    if (!service) {
      return NextResponse.json({ error: "Selected service is unavailable" }, { status: 422 });
    }
    const spec = { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes };
    const hours = parseBusinessHours(clinic.business_hours_json);
    const now = new Date();

    const toExisting = (rows: Awaited<ReturnType<typeof repo.listAppointments>>) =>
      rows.map((a) => ({ startsAt: new Date(a.starts_at), endsAt: new Date(a.ends_at), status: a.status }));
    const alternativesResponse = async (reason: string) => {
      const fresh = toExisting(await repo.listAppointments(staff.clinicId, now.toISOString()));
      const alternatives = recommendAlternatives({ hours, service: spec, existing: fresh, now, requestedStart: startsAt, count: 3 });
      return NextResponse.json(
        {
          booked: false,
          reason,
          error: "That time is no longer available.",
          alternatives: alternatives.map((s) => ({
            startsAt: s.startsAt.toISOString(),
            endsAt: s.endsAt.toISOString(),
            labelSast: formatSastLabel(s.startsAt),
          })),
        },
        { status: 409 },
      );
    };

    const check = checkSlotAvailability({
      hours,
      service: spec,
      existing: toExisting(await repo.listAppointments(staff.clinicId, now.toISOString())),
      now,
      startsAt,
      minLeadMinutes: 0,
    });
    if (!check.available) return alternativesResponse(check.reason);

    let result;
    try {
      result = await repo.createAppointment({
        clinicId: staff.clinicId,
        serviceTypeId: service.id,
        idempotencyKey: body.idempotencyKey?.trim() || buildIdempotencyKey(`staff_${randomUUID()}`, "book"),
        patientName,
        patientPhoneE164: patientPhone,
        startsAt: check.slot.startsAt.toISOString(),
        endsAt: check.slot.endsAt.toISOString(),
        source: "staff",
        paymentType,
        medicalAidScheme: paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
      });
    } catch (err) {
      if (isOverlapError(err)) return alternativesResponse("conflict");
      throw err;
    }
    const { appointment, created } = result;

    const handoff = handoffId
      ? await repo.recordCheckoutFollowUp(staff.clinicId, handoffId, {
          appointmentId: appointment.id,
          startsAt: appointment.starts_at,
          bookedByMemberId: staff.memberId,
        })
      : null;

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "appointment.staff_booked",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: {
        acted_by_member_id: staff.memberId,
        service_type_id: service.id,
        created,
        via_checkout_handoff: handoff !== null,
      },
    });

    return NextResponse.json(
      {
        booked: true,
        created,
        appointment: { ...appointment, service_name: service.name },
        labelSast: formatSastLabel(new Date(appointment.starts_at)),
        handoff,
      },
      { status: created ? 201 : 200 },
    );
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    if (err instanceof RepoError && err.code === "23514") {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to book appointment" }, { status: 500 });
  }
}
