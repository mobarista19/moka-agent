/**
 * GET /api/public/[slug]/availability
 *
 * Public booking-page endpoint. Returns ONLY non-sensitive clinic info,
 * online-bookable services, and open Africa/Johannesburg time slots.
 * Never returns any patient names, phone numbers, or appointment notes.
 */

import { NextRequest, NextResponse } from "next/server";
import { generateAvailableSlots } from "@/lib/booking";
import { getSystemRepository } from "@/lib/repo";
import { buildAfterHoursPrompt } from "@/lib/safety";
import {
  formatSastDate,
  formatSastLabel,
  isAfterHours,
  nextOpeningTime,
  parseBusinessHours,
  sastDateOf,
} from "@/lib/timezone";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const repo = getSystemRepository("public_booking");

  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic) {
    return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
  }

  const services = await repo.listServiceTypes(clinic.id, true);
  const requestedServiceId = request.nextUrl.searchParams.get("serviceTypeId");
  const selectedService =
    (requestedServiceId ? services.find((s) => s.id === requestedServiceId) : services[0]) ?? null;

  const now = new Date();
  const hours = parseBusinessHours(clinic.business_hours_json);
  const afterHours = isAfterHours(hours, now);
  const nextOpening = nextOpeningTime(hours, now);

  let slots: Array<{ startsAt: string; endsAt: string; dateSast: string; labelSast: string }> = [];
  if (selectedService && clinic.booking_mode === "direct_booking") {
    const appointments = await repo.listAppointments(clinic.id, now.toISOString());
    const open = generateAvailableSlots({
      hours,
      service: {
        durationMinutes: selectedService.duration_minutes,
        bufferMinutes: selectedService.buffer_minutes,
      },
      existing: appointments.map((a) => ({
        startsAt: new Date(a.starts_at),
        endsAt: new Date(a.ends_at),
        status: a.status,
      })),
      now,
      days: 7,
      limit: 24,
    });
    slots = open.map((s) => ({
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      dateSast: formatSastDate(sastDateOf(s.startsAt)),
      labelSast: formatSastLabel(s.startsAt),
    }));
  }

  return NextResponse.json({
    clinic: {
      slug: clinic.slug,
      name: clinic.name,
      specialty: clinic.specialty,
      city: clinic.city,
      timezone: clinic.timezone,
      isSandbox: clinic.is_sandbox,
      bookingMode: clinic.booking_mode,
      hasVoiceAi: clinic.has_voice_ai,
    },
    isAfterHours: afterHours,
    afterHoursNotice: afterHours
      ? buildAfterHoursPrompt({
          clinicName: clinic.name,
          specialty: clinic.specialty,
          bookingMode: clinic.booking_mode,
          nextSlots: slots.slice(0, 2).map((s) => new Date(s.startsAt)),
          nextOpening,
        })
      : null,
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      durationMinutes: s.duration_minutes,
    })),
    selectedServiceId: selectedService?.id ?? null,
    slots,
  });
}
