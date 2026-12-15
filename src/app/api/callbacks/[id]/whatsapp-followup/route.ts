/**
 * POST /api/callbacks/[id]/whatsapp-followup
 *
 * Sends an approved, strictly neutral Meta WhatsApp utility template (zero
 * clinical details) to the caller linked to this callback ticket.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requireStaffIdentity(request);
    const { id } = await context.params;
    const repo = getStaffRepository(staff.accessToken);

    const callback = await repo.getCallback(staff.clinicId, id);
    if (!callback) {
      return NextResponse.json({ error: "Callback request not found" }, { status: 404 });
    }
    if (callback.source === "voice_ai") {
      return NextResponse.json({ error: "No WhatsApp permission for voice callbacks." }, { status: 403 });
    }

    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    const sent = await sendNeutralWhatsAppTemplate({
      clinic,
      toPhoneE164: callback.caller_phone_e164,
      templateName: "staff_followup_neutral",
      parameters: [clinic.name],
    });

    const { message } = await repo.recordWhatsAppMessage({
      clinicId: clinic.id,
      callbackRequestId: callback.id,
      metaMessageId: sent.metaMessageId,
      direction: "outbound",
      peerPhoneE164: callback.caller_phone_e164,
      templateName: "staff_followup_neutral",
      messageCategory: "utility",
      deliveryStatus: sent.status,
    });

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      actorUserId: staff.userId,
      eventType: sent.dryRun ? "callback.whatsapp_followup_simulated" : "callback.whatsapp_followup_sent",
      entityType: "callback_request",
      entityId: callback.id,
      metadata: { template_name: "staff_followup_neutral", dry_run: sent.dryRun, status: sent.status },
    });

    return NextResponse.json({ ok: true, dryRun: sent.dryRun, message });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to send WhatsApp follow-up" }, { status: 500 });
  }
}
