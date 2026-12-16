/**
 * GET /api/patients/[id]/checkin-answers
 *
 * Answers to the practice's own check-in questions. Owner and clinician see
 * everything; reception and admin see only answers the practice marked "reception
 * and clinician". Clinician-only rows are never returned to them (Postgres RLS
 * enforces the same). Answers are never written to audit_events or logs.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;
    const repo = getStaffRepository(staff.accessToken);
    const patients = await repo.listPatients(staff.clinicId);
    if (!patients.some((p) => p.id === id)) return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    const clinical = staff.role === "owner" || staff.role === "clinician";
    const rows = (await repo.listCheckinAnswers(staff.clinicId, id)).filter(
      (r) => clinical || r.visibility === "reception_and_clinician",
    );
    return NextResponse.json({ patientId: id, answers: rows });
  } catch (err) {
    if (err instanceof StaffAuthError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
    return NextResponse.json({ error: "Failed to load check-in answers" }, { status: 500 });
  }
}
