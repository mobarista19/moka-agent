/**
 * GET & POST /api/patients — Paperless patient profiles (admin-only fields,
 * payment type, medical aid scheme name, and minor dependants/guardians).
 * Clinic-isolated via staff auth & RLS.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { PaymentType } from "@/lib/supabase/types";

const PHONE_E164_RE = /^\+\d{9,15}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** undefined keeps the stored value; null / blank clears it; strings are trimmed and capped. */
function optionalTrimmed(value: unknown, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return null;
  return value.trim().slice(0, max) || null;
}

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const q = request.nextUrl.searchParams.get("q") || undefined;
    const patients = await repo.listPatients(staff.clinicId, q);
    return NextResponse.json({ clinicId: staff.clinicId, patients });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load patients" }, { status: 500 });
  }
}

interface UpsertPatientBody {
  fullName?: string;
  phoneE164?: string;
  preferredLanguage?: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  adminNotes?: string | null;
  whatsappOptIn?: boolean;
  guardianName?: string | null;
  guardianPhoneE164?: string | null;
  guardianRelationship?: string | null;
  preferredPharmacyName?: string | null;
  preferredPharmacyEmail?: string | null;
  preferredPharmacyPhone?: string | null;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: UpsertPatientBody;
    try {
      body = (await request.json()) as UpsertPatientBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const fullName = body.fullName?.trim() ?? "";
    const phone = body.phoneE164?.trim() ?? "";
    if (fullName.length < 2 || !PHONE_E164_RE.test(phone)) {
      return NextResponse.json(
        { error: "Provide a patient name and phone number in international format (e.g. +27821234567)." },
        { status: 400 },
      );
    }

    const preferredPharmacyName = optionalTrimmed(body.preferredPharmacyName, 120);
    const preferredPharmacyEmail = optionalTrimmed(body.preferredPharmacyEmail, 200);
    const preferredPharmacyPhone = optionalTrimmed(body.preferredPharmacyPhone, 30);
    if (preferredPharmacyEmail && !EMAIL_RE.test(preferredPharmacyEmail)) {
      return NextResponse.json({ error: "Preferred pharmacy email looks invalid." }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const patient = await repo.upsertPatient({
      clinicId: staff.clinicId,
      fullName,
      phoneE164: phone,
      preferredLanguage: body.preferredLanguage ?? "en",
      paymentType: body.paymentType ?? "unknown",
      medicalAidScheme: body.paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
      adminNotes: body.adminNotes?.trim() || null,
      whatsappOptIn: Boolean(body.whatsappOptIn),
      guardianName: body.guardianName,
      guardianPhoneE164: body.guardianPhoneE164,
      guardianRelationship: body.guardianRelationship,
      preferredPharmacyName,
      preferredPharmacyEmail,
      preferredPharmacyPhone,
    });

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "patient.upserted",
      entityType: "patient",
      entityId: patient.id,
      metadata: {
        payment_type: patient.payment_type,
        has_guardian: patient.guardians.length > 0,
        has_preferred_pharmacy: Boolean(patient.preferred_pharmacy_email || patient.preferred_pharmacy_name),
      },
    });

    return NextResponse.json({ patient }, { status: 201 });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to save patient" }, { status: 500 });
  }
}
