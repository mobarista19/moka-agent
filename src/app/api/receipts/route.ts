/**
 * GET & POST /api/receipts — quick cash/card/EFT/SnapScan receipts for private-pay visits.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { ReceiptPaymentMethod } from "@/lib/supabase/types";

const METHODS: ReceiptPaymentMethod[] = ["cash", "card", "eft", "snapscan"];

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const receipts = await repo.listCashReceipts(staff.clinicId);
    return NextResponse.json({ clinicId: staff.clinicId, receipts });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load receipts" }, { status: 500 });
  }
}

interface CreateReceiptBody {
  appointmentId?: string | null;
  walkInId?: string | null;
  patientName?: string;
  patientPhoneE164?: string | null;
  description?: string;
  amountZar?: number;
  paymentMethod?: ReceiptPaymentMethod;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: CreateReceiptBody;
    try {
      body = (await request.json()) as CreateReceiptBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const patientName = body.patientName?.trim() ?? "";
    const description = body.description?.trim() || "Consultation fee";
    const amountZar = Number(body.amountZar);
    const method: ReceiptPaymentMethod =
      body.paymentMethod && METHODS.includes(body.paymentMethod) ? body.paymentMethod : "card";

    if (patientName.length < 2 || !Number.isFinite(amountZar) || amountZar < 0) {
      return NextResponse.json(
        { error: "Provide a patient name and a valid ZAR amount (>= 0)." },
        { status: 400 },
      );
    }

    const repo = getStaffRepository(staff.accessToken);
    const receipt = await repo.createCashReceipt({
      clinicId: staff.clinicId,
      appointmentId: body.appointmentId ?? null,
      walkInId: body.walkInId ?? null,
      patientName,
      patientPhoneE164: body.patientPhoneE164 ?? null,
      description,
      amountZar,
      paymentMethod: method,
      issuedByMemberId: staff.memberId,
    });

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "receipt.issued",
      entityType: "cash_receipt",
      entityId: receipt.id,
      metadata: {
        receipt_number: receipt.receipt_number,
        amount_zar: receipt.amount_zar,
        payment_method: receipt.payment_method,
        acted_by_member_id: staff.memberId,
      },
    });

    return NextResponse.json({ receipt }, { status: 201 });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to issue receipt" }, { status: 500 });
  }
}
