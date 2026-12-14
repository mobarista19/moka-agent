/**
 * GET, POST & PATCH /api/clinic/staff — clinic team roster.
 *
 * Any clinic staff member can list the roster; only owner/admin can add staff
 * or change roles / activation. Audit events carry ids and roles only (no names).
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { isMemberRole } from "@/lib/staff/profiles";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { MemberRole } from "@/lib/supabase/types";

function errorResponse(err: unknown, fallback: string) {
  if (err instanceof StaffAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (err instanceof RepoError && err.code === "501") {
    return NextResponse.json({ error: err.message }, { status: 501 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

function optionalText(value: unknown, max = 40): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, max);
  return trimmed || null;
}

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const profiles = await repo.listStaffProfiles(staff.clinicId);
    return NextResponse.json({ clinicId: staff.clinicId, staff: profiles });
  } catch (err) {
    return errorResponse(err, "Failed to load clinic staff");
  }
}

interface CreateStaffBody {
  name?: string;
  role?: MemberRole;
  title?: string;
  hpcsaNumber?: string | null;
  bhfNumber?: string | null;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request, ["owner", "admin"]);
    let body: CreateStaffBody;
    try {
      body = (await request.json()) as CreateStaffBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 80) {
      return NextResponse.json({ error: "Provide a staff name (2-80 characters)." }, { status: 400 });
    }
    if (!isMemberRole(body.role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const created = await repo.createStaffProfile(staff.clinicId, {
      name,
      role: body.role,
      title: optionalText(body.title, 60) ?? undefined,
      hpcsaNumber: optionalText(body.hpcsaNumber) ?? null,
      bhfNumber: optionalText(body.bhfNumber) ?? null,
    });

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "staff.created",
      entityType: "staff_profile",
      entityId: null,
      metadata: { staff_id: created.id, role: created.role, acted_by_member_id: staff.memberId },
    });

    return NextResponse.json({ staffProfile: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "Failed to add staff member");
  }
}

interface PatchStaffBody {
  staffId?: string;
  isActive?: boolean;
  role?: MemberRole;
  title?: string;
  hpcsaNumber?: string | null;
  bhfNumber?: string | null;
}

export async function PATCH(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request, ["owner", "admin"]);
    let body: PatchStaffBody;
    try {
      body = (await request.json()) as PatchStaffBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const staffId = typeof body.staffId === "string" ? body.staffId.trim() : "";
    if (!staffId) {
      return NextResponse.json({ error: "staffId is required" }, { status: 400 });
    }
    if (body.role !== undefined && !isMemberRole(body.role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }
    if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
      return NextResponse.json({ error: "isActive must be a boolean" }, { status: 400 });
    }
    if (body.isActive === false && staffId === staff.memberId) {
      return NextResponse.json({ error: "You cannot deactivate your own profile" }, { status: 400 });
    }

    const title = optionalText(body.title, 60);
    const repo = getStaffRepository(staff.accessToken);
    const updated = await repo.updateStaffProfile(staff.clinicId, staffId, {
      isActive: body.isActive,
      role: body.role,
      title: title ?? undefined,
      hpcsaNumber: optionalText(body.hpcsaNumber),
      bhfNumber: optionalText(body.bhfNumber),
    });
    if (!updated) {
      return NextResponse.json({ error: "Staff profile not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "staff.updated",
      entityType: "staff_profile",
      entityId: null,
      metadata: {
        staff_id: updated.id,
        role: updated.role,
        is_active: updated.isActive,
        acted_by_member_id: staff.memberId,
      },
    });

    return NextResponse.json({ staffProfile: updated });
  } catch (err) {
    return errorResponse(err, "Failed to update staff member");
  }
}
