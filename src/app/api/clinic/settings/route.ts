/**
 * GET & PATCH /api/clinic/settings
 *
 * Allows clinic owners/admins to update package flags (`has_voice_ai`),
 * `booking_mode` (`direct_booking` vs `callback_queue`), SLA timer, transfer
 * line (rejecting loops equal to `twilio_number_e164`), and business hours.
 */

import { NextRequest, NextResponse } from "next/server";
import { isInvoiceChannel, type InvoiceChannel } from "@/lib/billing/invoice-sender";
import { sanitisePmsPortalUrl } from "@/lib/pms/adapter";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { BookingMode, Json } from "@/lib/supabase/types";
import { BusinessHoursError } from "@/lib/timezone";

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const [clinic, auditEvents, whatsappMessages, callLogs] = await Promise.all([
      repo.getClinicById(staff.clinicId),
      repo.listAuditEvents(staff.clinicId, 20),
      repo.listWhatsAppMessages(staff.clinicId, 20),
      repo.listCallLogs(staff.clinicId, 50),
    ]);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }
    return NextResponse.json({ clinic, staff, mode: repo.mode, auditEvents, whatsappMessages, callLogs });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load clinic settings" }, { status: 500 });
  }
}

interface PatchSettingsBody {
  bookingMode?: BookingMode;
  hasVoiceAi?: boolean;
  directTransferNumberE164?: string | null;
  defaultCallbackSlaMinutes?: number;
  escalationContactPhone?: string | null;
  emergencyScriptText?: string | null;
  afterHoursScriptText?: string | null;
  businessHoursJson?: Json;
  pmsName?: string;
  pmsPortalUrl?: string | null;
  defaultConsultFeeZar?: number;
  hasInvoiceSender?: boolean;
  invoiceSenderChannel?: InvoiceChannel;
}

export async function PATCH(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request, ["owner", "admin"]);

    let body: PatchSettingsBody;
    try {
      body = (await request.json()) as PatchSettingsBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (
      body.bookingMode !== undefined &&
      body.bookingMode !== "direct_booking" &&
      body.bookingMode !== "callback_queue"
    ) {
      return NextResponse.json({ error: "Invalid bookingMode" }, { status: 400 });
    }

    if (
      body.defaultCallbackSlaMinutes !== undefined &&
      (!Number.isInteger(body.defaultCallbackSlaMinutes) ||
        body.defaultCallbackSlaMinutes < 5 ||
        body.defaultCallbackSlaMinutes > 1440)
    ) {
      return NextResponse.json(
        { error: "defaultCallbackSlaMinutes must be an integer between 5 and 1440" },
        { status: 400 },
      );
    }

    if (
      body.pmsPortalUrl !== undefined &&
      body.pmsPortalUrl !== null &&
      body.pmsPortalUrl.trim() !== "" &&
      sanitisePmsPortalUrl(body.pmsPortalUrl) === null
    ) {
      return NextResponse.json(
        { error: "PMS portal URL must start with https:// or http://" },
        { status: 400 },
      );
    }

    if (
      body.defaultConsultFeeZar !== undefined &&
      (!Number.isFinite(body.defaultConsultFeeZar) || body.defaultConsultFeeZar < 0)
    ) {
      return NextResponse.json({ error: "defaultConsultFeeZar must be >= 0" }, { status: 400 });
    }

    if (body.hasInvoiceSender !== undefined && typeof body.hasInvoiceSender !== "boolean") {
      return NextResponse.json({ error: "hasInvoiceSender must be a boolean" }, { status: 400 });
    }

    if (body.invoiceSenderChannel !== undefined && !isInvoiceChannel(body.invoiceSenderChannel)) {
      return NextResponse.json(
        { error: "invoiceSenderChannel must be whatsapp, email or both" },
        { status: 400 },
      );
    }

    const repo = getStaffRepository(staff.accessToken);
    const updated = await repo.updateClinicSettings(staff.clinicId, body);
    if (!updated) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "clinic.settings_updated",
      entityType: "clinic",
      entityId: updated.id,
      metadata: {
        booking_mode: updated.booking_mode,
        has_voice_ai: updated.has_voice_ai,
        sla_minutes: updated.default_callback_sla_minutes,
        has_invoice_sender: updated.has_invoice_sender ?? false,
      },
    });

    return NextResponse.json({ clinic: updated });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    if (err instanceof BusinessHoursError || (err instanceof RepoError && err.code === "23514")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to update clinic settings" }, { status: 500 });
  }
}
