/**
 * GET & POST /api/checkout-handoffs — clinician -> reception checkout cards.
 *
 * Clinicians (owner/clinician) push a card with tariff, ICD-10, sick-note and
 * script status so reception can bill and hand over paperwork. Cards never
 * contain clinical visit notes; audit events carry ids, enums and booleans only.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  SCRIPT_CHECKOUT_STATUSES,
  SICK_NOTE_CHECKOUT_STATUSES,
  type ScriptCheckoutStatus,
  type SickNoteCheckoutStatus,
} from "@/lib/clinical/checkout-handoff";
import { isValidFollowUpWeeks } from "@/lib/clinical/follow-up";
import type { SaSchedule } from "@/lib/clinical/sa-medicines";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { PaymentType } from "@/lib/supabase/types";

const PHONE_E164_RE = /^\+\d{9,15}$/;
const PAYMENT_TYPES: PaymentType[] = ["cash", "medical_aid", "unknown"];
const SA_SCHEDULES: readonly SaSchedule[] = ["S0", "S1", "S2", "S3", "S4", "S5", "S6"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function errorResponse(err: unknown, fallback: string) {
  if (err instanceof StaffAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (err instanceof RepoError && err.code === "23514") {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed || null;
}

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const handoffs = await repo.listCheckoutHandoffs(staff.clinicId);
    return NextResponse.json({ clinicId: staff.clinicId, handoffs });
  } catch (err) {
    return errorResponse(err, "Failed to load checkout handoffs");
  }
}

interface CreateHandoffBody {
  patientId?: string | null;
  patientName?: string;
  patientPhoneE164?: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  tariffCode?: string | null;
  icd10Code?: string | null;
  sickNoteStatus?: SickNoteCheckoutStatus;
  sickNoteDates?: string | null;
  scriptStatus?: ScriptCheckoutStatus;
  scriptSummary?: string | null;
  followUpReminder?: string | null;
  followUpWeeks?: number | null;
  followUpAppointmentId?: string | null;
  amountZar?: number | null;
  highestSchedule?: SaSchedule | null;
  scriptItemCount?: number | null;
  preferredPharmacyName?: string | null;
  preferredPharmacyEmail?: string | null;
  preferredPharmacyPhone?: string | null;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request, ["owner", "clinician"]);
    let body: CreateHandoffBody;
    try {
      body = (await request.json()) as CreateHandoffBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const patientName = typeof body.patientName === "string" ? body.patientName.trim() : "";
    const patientPhone = typeof body.patientPhoneE164 === "string" ? body.patientPhoneE164.trim() : "";
    if (patientName.length < 2 || !PHONE_E164_RE.test(patientPhone)) {
      return NextResponse.json(
        { error: "Provide a patient name and phone number in international format (e.g. +27821234567)." },
        { status: 400 },
      );
    }
    if (body.sickNoteStatus !== undefined && !SICK_NOTE_CHECKOUT_STATUSES.includes(body.sickNoteStatus)) {
      return NextResponse.json({ error: "Invalid sickNoteStatus" }, { status: 400 });
    }
    if (body.scriptStatus !== undefined && !SCRIPT_CHECKOUT_STATUSES.includes(body.scriptStatus)) {
      return NextResponse.json({ error: "Invalid scriptStatus" }, { status: 400 });
    }
    if (body.paymentType !== undefined && !PAYMENT_TYPES.includes(body.paymentType)) {
      return NextResponse.json({ error: "Invalid paymentType" }, { status: 400 });
    }
    let amountZar: number | null = null;
    if (body.amountZar !== undefined && body.amountZar !== null) {
      amountZar = Number(body.amountZar);
      if (!Number.isFinite(amountZar) || amountZar < 0) {
        return NextResponse.json({ error: "amountZar must be >= 0" }, { status: 400 });
      }
      amountZar = Math.round(amountZar * 100) / 100;
    }

    if (
      body.highestSchedule !== undefined &&
      body.highestSchedule !== null &&
      !SA_SCHEDULES.includes(body.highestSchedule)
    ) {
      return NextResponse.json({ error: "Invalid highestSchedule (expected S0–S6)" }, { status: 400 });
    }
    let scriptItemCount: number | null = null;
    if (body.scriptItemCount !== undefined && body.scriptItemCount !== null) {
      scriptItemCount = Number(body.scriptItemCount);
      if (!Number.isInteger(scriptItemCount) || scriptItemCount < 0) {
        return NextResponse.json({ error: "scriptItemCount must be a non-negative integer" }, { status: 400 });
      }
    }
    const preferredPharmacyEmail = text(body.preferredPharmacyEmail, 200);
    if (preferredPharmacyEmail && !EMAIL_RE.test(preferredPharmacyEmail)) {
      return NextResponse.json({ error: "Invalid preferredPharmacyEmail" }, { status: 400 });
    }

    if (
      body.followUpWeeks !== undefined &&
      body.followUpWeeks !== null &&
      !isValidFollowUpWeeks(body.followUpWeeks)
    ) {
      return NextResponse.json({ error: "followUpWeeks must be a whole number of weeks (1–12)" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    // A follow-up the clinician already booked with the patient in the room.
    const followUpAppointmentId = text(body.followUpAppointmentId, 64);
    let followUpStartsAt: string | null = null;
    if (followUpAppointmentId) {
      const appt = (await repo.listAppointments(staff.clinicId)).find((a) => a.id === followUpAppointmentId);
      if (!appt) {
        return NextResponse.json({ error: "Follow-up appointment not found" }, { status: 400 });
      }
      followUpStartsAt = appt.starts_at;
    }
    const profiles = await repo.listStaffProfiles(staff.clinicId);
    const clinicianProfile = profiles.find((p) => p.id === staff.memberId);
    const paymentType = body.paymentType ?? "unknown";

    const handoff = await repo.createCheckoutHandoff(staff.clinicId, {
      patientId: text(body.patientId, 64),
      patientName,
      patientPhoneE164: patientPhone,
      paymentType,
      medicalAidScheme: paymentType === "medical_aid" ? text(body.medicalAidScheme, 80) : null,
      clinicianMemberId: staff.memberId,
      clinicianName: staff.displayName,
      clinicianHpcsa: clinicianProfile?.hpcsaNumber ?? null,
      clinicianBhf: clinicianProfile?.bhfNumber ?? null,
      highestSchedule: body.highestSchedule ?? null,
      scriptItemCount,
      preferredPharmacyName: text(body.preferredPharmacyName, 120),
      preferredPharmacyEmail,
      preferredPharmacyPhone: text(body.preferredPharmacyPhone, 30),
      tariffCode: text(body.tariffCode, 20),
      icd10Code: text(body.icd10Code, 20),
      sickNoteStatus: body.sickNoteStatus ?? "none",
      sickNoteDates: text(body.sickNoteDates, 80),
      scriptStatus: body.scriptStatus ?? "none",
      scriptSummary: text(body.scriptSummary, 300),
      followUpReminder: text(body.followUpReminder, 200),
      followUpWeeks: body.followUpWeeks ?? null,
      followUpAppointmentId,
      followUpStartsAt,
      followUpBookedByMemberId: followUpAppointmentId ? staff.memberId : null,
      amountZar,
    });

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "checkout_handoff.created",
      entityType: "checkout_handoff",
      entityId: handoff.id,
      metadata: {
        acted_by_member_id: staff.memberId,
        payment_type: handoff.paymentType,
        has_tariff: handoff.tariffCode !== null,
        has_icd10: handoff.icd10Code !== null,
        has_sick_certificate: handoff.sickNoteStatus !== "none",
        script_status: handoff.scriptStatus,
        highest_schedule: handoff.highestSchedule ?? null,
        follow_up_weeks: handoff.followUpWeeks ?? null,
        follow_up_booked: Boolean(handoff.followUpAppointmentId),
      },
    });

    return NextResponse.json({ handoff }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "Failed to create checkout handoff");
  }
}
