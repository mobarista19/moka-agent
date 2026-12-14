/**
 * PATCH /api/callbacks/[id] — claim, contact, confirm visit, or close a callback ticket.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { CallbackStatus } from "@/lib/supabase/types";

const ALLOWED_STATUSES: CallbackStatus[] = [
  "new",
  "claimed",
  "contacted",
  "confirmed_visit",
  "closed",
  "escalated",
];

const RESOLVING_STATUSES: CallbackStatus[] = ["contacted", "confirmed_visit", "closed"];

interface PatchCallbackBody {
  status?: CallbackStatus;
  claim?: boolean;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;

    let body: PatchCallbackBody;
    try {
      body = (await request.json()) as PatchCallbackBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (body.status && !ALLOWED_STATUSES.includes(body.status)) {
      return NextResponse.json({ error: "Invalid callback status" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const isClaiming = Boolean(body.claim) || body.status === "claimed";
    const isResolving = body.status !== undefined && RESOLVING_STATUSES.includes(body.status);
    let assignedToMemberId: string | undefined;
    if (isClaiming) {
      assignedToMemberId = staff.memberId;
    } else if (isResolving) {
      // Attribute the resolution to whoever handled it, unless already assigned.
      const existing = await repo.getCallback(staff.clinicId, id);
      if (existing && !existing.assigned_to_member_id) assignedToMemberId = staff.memberId;
    }
    const updated = await repo.updateCallback(staff.clinicId, id, {
      status: body.status ?? (body.claim ? "claimed" : undefined),
      assignedToMemberId,
    });

    if (!updated) {
      return NextResponse.json({ error: "Callback request not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "callback.updated",
      entityType: "callback_request",
      entityId: updated.id,
      metadata: { status: updated.status, acted_by_member_id: staff.memberId },
    });

    return NextResponse.json({ callback: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to update callback" }, { status: 500 });
  }
}
