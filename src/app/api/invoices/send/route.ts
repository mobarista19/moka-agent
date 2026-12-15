/**
 * POST /api/invoices/send — send a neutral invoice / statement to a patient.
 *
 * Gated by the clinic's Invoice Sender toggle (Clinic Settings). Any active
 * staff role may send. WhatsApp uses the approved neutral template (dry-run in
 * the sandbox); email returns a ready-to-open `mailto:` payload. The audit
 * trail is strictly zero-PII: no patient name, phone or email is recorded.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  buildInvoiceEmailPayload,
  buildNeutralInvoiceMessage,
  formatInvoiceAmountZar,
} from "@/lib/billing/invoice-sender";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import { formatSastLabel } from "@/lib/timezone";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

interface SendInvoiceBody {
  patientName?: string;
  patientId?: string | null;
  patientPhoneE164?: string | null;
  patientEmail?: string | null;
  invoiceNumber?: string;
  description?: string;
  amountZar?: number;
  paymentMethod?: string | null;
  tariffCode?: string | null;
  channel?: string;
}

const E164 = /^\+\d{9,15}$/;

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);

    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }
    if (!clinic.has_invoice_sender) {
      return NextResponse.json({ error: "Invoice Sender is disabled in Clinic Settings." }, { status: 403 });
    }

    let body: SendInvoiceBody;
    try {
      body = (await request.json()) as SendInvoiceBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const patientName = typeof body.patientName === "string" ? body.patientName.trim() : "";
    const description =
      (typeof body.description === "string" ? body.description.trim() : "") || "Consultation fee";
    const amountZar = Number(body.amountZar);
    const channel = body.channel ?? (clinic.invoice_sender_channel === "email" ? "email" : "whatsapp");

    if (patientName.length < 2 || !Number.isFinite(amountZar) || amountZar < 0) {
      return NextResponse.json(
        { error: "Provide a patient name and a valid ZAR amount (>= 0)." },
        { status: 400 },
      );
    }
    if (channel !== "whatsapp" && channel !== "email") {
      return NextResponse.json({ error: "channel must be whatsapp or email" }, { status: 400 });
    }

    const patientPhone = typeof body.patientPhoneE164 === "string" ? body.patientPhoneE164.trim() : "";
    if (channel === "whatsapp" && !E164.test(patientPhone)) {
      return NextResponse.json(
        { error: "A valid E.164 patient phone number (e.g. +27821234567) is required for WhatsApp." },
        { status: 400 },
      );
    }

    // The patient's saved email is the recipient; an email typed in the request
    // is only a fallback for patients with none on file.
    let patientEmail: string | null = null;
    if (channel === "email") {
      const patients = await repo.listPatients(staff.clinicId);
      const patientId = typeof body.patientId === "string" ? body.patientId : null;
      const saved = (
        (patientId ? patients.find((p) => p.id === patientId) : undefined) ??
        (patientPhone ? patients.find((p) => p.phone_e164 === patientPhone) : undefined)
      )?.email?.trim();
      const typed = typeof body.patientEmail === "string" ? body.patientEmail.trim() : "";
      patientEmail = saved || typed || null;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const invoiceNumber =
      (typeof body.invoiceNumber === "string" ? body.invoiceNumber.trim() : "") ||
      `INV-${nowIso.slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
    const roundedAmount = Math.round(amountZar * 100) / 100;

    const payloadInput = {
      clinicName: clinic.name,
      practicePhone: clinic.direct_transfer_number_e164 ?? clinic.escalation_contact_phone,
      invoiceNumber,
      patientName,
      patientPhoneE164: patientPhone || null,
      patientEmail,
      description,
      amountZar: roundedAmount,
      paymentMethod: body.paymentMethod ?? null,
      tariffCode: body.tariffCode ?? null,
      issuedAtSast: formatSastLabel(now),
    };
    const text = buildNeutralInvoiceMessage(payloadInput);

    if (channel === "whatsapp") {
      const sent = await sendNeutralWhatsAppTemplate({
        clinic,
        toPhoneE164: patientPhone,
        templateName: "invoice_statement_neutral",
        parameters: [clinic.name, invoiceNumber, formatInvoiceAmountZar(roundedAmount)],
      });
      await repo.recordWhatsAppMessage({
        clinicId: clinic.id,
        metaMessageId: sent.metaMessageId,
        direction: "outbound",
        peerPhoneE164: patientPhone,
        templateName: "invoice_statement_neutral",
        messageCategory: "utility",
        deliveryStatus: sent.status,
      });
      await repo.recordAuditEvent({
        clinicId: staff.clinicId,
        actorUserId: staff.userId,
        eventType: "invoice.sent",
        entityType: "invoice",
        metadata: {
          invoice_number: invoiceNumber,
          amount_zar: roundedAmount,
          channel: "whatsapp",
          dry_run: sent.dryRun,
          acted_by_member_id: staff.memberId,
        },
      });
      return NextResponse.json({ ok: true, channel: "whatsapp", invoiceNumber, dryRun: sent.dryRun, text });
    }

    const emailPayload = buildInvoiceEmailPayload(payloadInput);
    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "invoice.sent",
      entityType: "invoice",
      metadata: {
        invoice_number: invoiceNumber,
        amount_zar: roundedAmount,
        channel: "email",
        dry_run: true,
        acted_by_member_id: staff.memberId,
      },
    });
    return NextResponse.json({
      ok: true,
      channel: "email",
      invoiceNumber,
      dryRun: true,
      mailtoUrl: emailPayload.mailtoUrl,
      subject: emailPayload.subject,
      body: emailPayload.body,
      text,
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to send invoice" }, { status: 500 });
  }
}
