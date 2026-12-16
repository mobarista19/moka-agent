import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "../repo";
import { RepoError, type MokaRepository, type StaffIdentity } from "../repo/types";
import { requireStaffIdentity, StaffAuthError } from "../staff-auth";

/** The form builder is for the people who run the practice. */
export const FORM_ADMIN_ROLES: Array<StaffIdentity["role"]> = ["owner", "admin"];

export async function formAdmin(request: NextRequest): Promise<{ staff: StaffIdentity; repo: MokaRepository }> {
  const staff = await requireStaffIdentity(request, FORM_ADMIN_ROLES);
  return { staff, repo: getStaffRepository(staff.accessToken) };
}

export async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const badJson = () => NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

/** Maps auth and repo errors to JSON. Never echoes internals. */
export function formErrorResponse(err: unknown, fallback: string) {
  if (err instanceof StaffAuthError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
  if (err instanceof RepoError && err.code === "23514") return NextResponse.json({ error: err.message }, { status: 400 });
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** Zero-PII audit event for a form-builder change: ids, keys and counts only. */
export async function auditForm(
  repo: MokaRepository,
  staff: StaffIdentity,
  eventType: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, string | number | boolean | null> = {},
) {
  await repo.recordAuditEvent({
    clinicId: staff.clinicId,
    actorUserId: staff.userId,
    eventType,
    entityType,
    entityId,
    metadata: { ...metadata, acted_by_member_id: staff.memberId },
  });
}
