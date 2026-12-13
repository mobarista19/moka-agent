/**
 * PATCH /api/appointments/[id] — update appointment status (completed, cancelled, no_show).
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { AppointmentStatus } from "@/lib/supabase/types";

const ALLOWED: AppointmentStatus[] = ["confirmed", "cancelled", "rescheduled", "no_show", "completed"];

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;

    let body: { status?: AppointmentStatus };
    try {
      body = (await request.json()) as { status?: AppointmentStatus };
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (!body.status || !ALLOWED.includes(body.status)) {
      return NextResponse.json({ error: "Invalid appointment status" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const updated = await repo.updateAppointmentStatus(staff.clinicId, id, body.status);
    if (!updated) {
      return NextResponse.json({ error: "Appointment not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "appointment.status_updated",
      entityType: "appointment",
      entityId: updated.id,
      metadata: { status: updated.status },
    });

    return NextResponse.json({ appointment: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to update appointment" }, { status: 500 });
  }
}
