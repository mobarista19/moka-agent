/**
 * GET /api/appointments/availability?week=YYYY-MM-DD[&serviceTypeId=]
 *
 * Staff-only week view for booking follow-ups: per day, how many confirmed
 * appointments there are against the day's capacity, plus the open slots.
 * Returns counts and times only — never other patients' names or numbers.
 */

import { NextRequest, NextResponse } from "next/server";
import { buildWeekAvailability, mondayOf, parseIsoDate } from "@/lib/clinical/follow-up";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import { addDaysSast, formatSastDate, parseBusinessHours, sastDateOf, sastToUtc } from "@/lib/timezone";

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    const weekParam = request.nextUrl.searchParams.get("week");
    const now = new Date();
    const anchor = weekParam ? parseIsoDate(weekParam) : sastDateOf(now);
    if (!anchor) {
      return NextResponse.json({ error: "week must be a date in YYYY-MM-DD format" }, { status: 400 });
    }

    const services = await repo.listServiceTypes(staff.clinicId);
    const active = services.filter((s) => s.is_active);
    const requestedId = request.nextUrl.searchParams.get("serviceTypeId");
    const service = (requestedId ? active.find((s) => s.id === requestedId) : active[0]) ?? null;
    if (!service) {
      return NextResponse.json({ error: "No active service types for this clinic" }, { status: 422 });
    }

    const weekStart = mondayOf(anchor);
    const appointments = await repo.listAppointments(
      staff.clinicId,
      sastToUtc(weekStart).toISOString(),
      sastToUtc(addDaysSast(weekStart, 7)).toISOString(),
    );

    const days = buildWeekAvailability({
      hours: parseBusinessHours(clinic.business_hours_json),
      service: { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes },
      existing: appointments.map((a) => ({
        startsAt: new Date(a.starts_at),
        endsAt: new Date(a.ends_at),
        status: a.status,
      })),
      now,
      anchor: weekStart,
    });

    return NextResponse.json({
      weekStart: formatSastDate(weekStart),
      today: formatSastDate(sastDateOf(now)),
      service: { id: service.id, name: service.name, durationMinutes: service.duration_minutes },
      services: active.map((s) => ({ id: s.id, name: s.name, durationMinutes: s.duration_minutes })),
      days,
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load availability" }, { status: 500 });
  }
}
