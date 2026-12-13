/**
 * GET /api/appointments — authenticated staff appointments list for their clinic.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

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
