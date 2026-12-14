/**
 * PATCH /api/checkout-handoffs/[id] — reception marks a checkout card completed.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;

    let body: { status?: string } = {};
    const raw = await request.text();
    if (raw.trim()) {
      try {
        body = JSON.parse(raw) as { status?: string };
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
      }
    }
    if (body.status !== undefined && body.status !== "completed") {
      return NextResponse.json({ error: "Only status 'completed' is supported" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const updated = await repo.completeCheckoutHandoff(staff.clinicId, id, staff.memberId);
    if (!updated) {
      return NextResponse.json({ error: "Checkout handoff not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "checkout_handoff.completed",
      entityType: "checkout_handoff",
      entityId: updated.id,
      metadata: { status: updated.status, acted_by_member_id: staff.memberId },
    });

    return NextResponse.json({ handoff: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to complete checkout handoff" }, { status: 500 });
  }
}
