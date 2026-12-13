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
    const updated = await repo.updateCallback(staff.clinicId, id, {
      status: body.status ?? (body.claim ? "claimed" : undefined),
      assignedToMemberId: body.claim || body.status === "claimed" ? staff.memberId : undefined,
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
      metadata: { status: updated.status },
    });

    return NextResponse.json({ callback: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to update callback" }, { status: 500 });
  }
}
