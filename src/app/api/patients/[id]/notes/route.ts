/**
 * GET & POST /api/patients/[id]/notes — clinician-only, append-only clinical notes.
 *
 * Only `owner` and `clinician` roles may read or write (reception/admin get 403, and
 * Postgres RLS enforces the same). Note text is a full medical record under POPIA:
 * it is NEVER written to audit_events, logs or WhatsApp. Host on the clinic's own PC
 * in South Africa or clear via Gate B before live use.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

const CLINICAL_ROLES = ["owner", "clinician"] as const;
const MIN_SUMMARY_LENGTH = 3;

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const staff = await requireStaffIdentity(request, [...CLINICAL_ROLES]);
    const { id } = await context.params;
    const repo = getStaffRepository(staff.accessToken);

    const patients = await repo.listPatients(staff.clinicId);
    if (!patients.some((p) => p.id === id)) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }

    const notes = await repo.listClinicalNotes(staff.clinicId, id);
    return NextResponse.json({ patientId: id, notes });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load clinical notes" }, { status: 500 });
  }
}

interface CreateNoteBody {
  visitSummary?: unknown;
  followUpPlan?: unknown;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const staff = await requireStaffIdentity(request, [...CLINICAL_ROLES]);
    const { id } = await context.params;

    let body: CreateNoteBody;
    try {
      body = (await request.json()) as CreateNoteBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const visitSummary = typeof body.visitSummary === "string" ? body.visitSummary.trim() : "";
    if (visitSummary.length < MIN_SUMMARY_LENGTH) {
      return NextResponse.json(
        { error: `visitSummary is required (at least ${MIN_SUMMARY_LENGTH} characters).` },
        { status: 400 },
      );
    }
    if (body.followUpPlan !== undefined && body.followUpPlan !== null && typeof body.followUpPlan !== "string") {
      return NextResponse.json({ error: "followUpPlan must be a string" }, { status: 400 });
    }
    const followUpPlan = typeof body.followUpPlan === "string" ? body.followUpPlan.trim() || null : null;

    const repo = getStaffRepository(staff.accessToken);
    const patients = await repo.listPatients(staff.clinicId);
    if (!patients.some((p) => p.id === id)) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }

    const note = await repo.createClinicalNote({
      clinicId: staff.clinicId,
      patientId: id,
      authorMemberId: staff.memberId,
      authorName: staff.displayName,
      visitSummary,
      followUpPlan,
    });

    // Zero-PII audit: ids only — never the note text.
    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "clinical_note.created",
      entityType: "clinical_note",
      entityId: note.id,
      metadata: { patient_id: id },
    });

    return NextResponse.json({ note }, { status: 201 });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to save clinical note" }, { status: 500 });
  }
}
