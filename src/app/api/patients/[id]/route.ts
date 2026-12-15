/**
 * PATCH /api/patients/[id] — edit a patient's details (contact, identity,
 * address, emergency contact, billing). Any active staff role may edit.
 *
 * Personal information under POPIA: the audit event records the patient id and
 * which SECTIONS changed, never a value (no names, phones, emails or IDs).
 */

import { NextRequest, NextResponse } from "next/server";
import { validatePatientDetailsPatch } from "@/lib/identity/patient-details";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const patients = await repo.listPatients(staff.clinicId);
    const existing = patients.find((p) => p.id === id);
    if (!existing) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }

    const result = validatePatientDetailsPatch(body as Record<string, unknown>, existing);
    if (!result.ok) {
      return NextResponse.json({ error: result.error, field: result.field }, { status: 400 });
    }

    let patient;
    try {
      patient = await repo.updatePatientDetails(staff.clinicId, id, result.patch);
    } catch (err) {
      if (err instanceof RepoError && err.code === "23505") {
        const idClash = result.patch.idNumber !== undefined;
        return NextResponse.json(
          {
            error: idClash
              ? "Another patient in this clinic already has this ID number."
              : "Another patient in this clinic already has this phone number.",
            field: idClash ? "idNumber" : "phoneE164",
          },
          { status: 409 },
        );
      }
      throw err;
    }
    if (!patient) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "patient.details_updated",
      entityType: "patient",
      entityId: patient.id,
      metadata: {
        changed_sections: result.sections,
        acted_by_member_id: staff.memberId,
      },
    });

    return NextResponse.json({ patient });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to update patient" }, { status: 500 });
  }
}
