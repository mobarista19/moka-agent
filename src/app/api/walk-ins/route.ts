/**
 * GET & POST /api/walk-ins — Hybrid walk-in queue for South African GP reception.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { PaymentType, WalkInPriority } from "@/lib/supabase/types";

const PHONE_E164_RE = /^\+\d{9,15}$/;
const PRIORITIES: WalkInPriority[] = ["standard", "priority_child_elderly", "urgent_triage"];

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const walkIns = await repo.listWalkIns(staff.clinicId);
    return NextResponse.json({ clinicId: staff.clinicId, walkIns });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load walk-in queue" }, { status: 500 });
  }
}

interface CreateWalkInBody {
  patientName?: string;
  patientPhoneE164?: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  priority?: WalkInPriority;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: CreateWalkInBody;
    try {
      body = (await request.json()) as CreateWalkInBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const patientName = body.patientName?.trim() ?? "";
    const patientPhone = body.patientPhoneE164?.trim() ?? "";
    if (patientName.length < 2 || !PHONE_E164_RE.test(patientPhone)) {
      return NextResponse.json(
        { error: "Provide a patient name and phone number in international format (e.g. +27821234567)." },
        { status: 400 },
      );
    }

    const priority: WalkInPriority =
      body.priority && PRIORITIES.includes(body.priority) ? body.priority : "standard";

    const repo = getStaffRepository(staff.accessToken);
    const walkIn = await repo.createWalkIn({
      clinicId: staff.clinicId,
      patientName,
      patientPhoneE164: patientPhone,
      paymentType: body.paymentType ?? "unknown",
      medicalAidScheme: body.paymentType === "medical_aid" ? (body.medicalAidScheme?.trim() || null) : null,
      priority,
      checkedInByMemberId: staff.memberId,
    });

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "walk_in.checked_in",
      entityType: "walk_in_queue",
      entityId: walkIn.id,
      metadata: {
        priority: walkIn.priority,
        payment_type: walkIn.payment_type,
        acted_by_member_id: staff.memberId,
      },
    });

    return NextResponse.json({ walkIn }, { status: 201 });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to check in walk-in patient" }, { status: 500 });
  }
}
