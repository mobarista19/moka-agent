/**
 * PATCH /api/walk-ins/[id] — move a walk-in patient through waiting -> in_consult -> done / left,
 * or record that reception checked their ID ({ confirmId: true }).
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { WalkInStatus } from "@/lib/supabase/types";

const ALLOWED: WalkInStatus[] = ["waiting", "in_consult", "done", "left"];

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;
    let body: { status?: WalkInStatus; confirmId?: boolean };
    try {
      body = (await request.json()) as { status?: WalkInStatus; confirmId?: boolean };
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (body.confirmId === true && body.status === undefined) {
      const repo = getStaffRepository(staff.accessToken);
      const checked = await repo.confirmWalkInId(staff.clinicId, id);
      if (!checked) {
        return NextResponse.json({ error: "Walk-in entry not found" }, { status: 404 });
      }
      await repo.recordAuditEvent({
        clinicId: staff.clinicId,
        actorUserId: staff.userId,
        eventType: "walk_in.id_confirmed",
        entityType: "walk_in_queue",
        entityId: checked.id,
        metadata: { acted_by_member_id: staff.memberId },
      });
      return NextResponse.json({ walkIn: checked });
    }

    if (!body.status || !ALLOWED.includes(body.status)) {
      return NextResponse.json({ error: "Invalid walk-in status" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const updated = await repo.updateWalkInStatus(staff.clinicId, id, body.status);
    if (!updated) {
      return NextResponse.json({ error: "Walk-in entry not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "walk_in.status_updated",
      entityType: "walk_in_queue",
      entityId: updated.id,
      metadata: { status: updated.status, acted_by_member_id: staff.memberId },
    });

    return NextResponse.json({ walkIn: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to update walk-in status" }, { status: 500 });
  }
}
