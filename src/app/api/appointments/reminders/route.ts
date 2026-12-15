/**
 * POST /api/appointments/reminders
 *
 * Sends neutral WhatsApp appointment reminders (single or batch) for confirmed
 * upcoming appointments that have not yet been reminded (`reminder_sent_at IS NULL`).
 * Zero clinical details in reminder templates.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import { formatSastLabel } from "@/lib/timezone";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: { appointmentId?: string } = {};
    try {
      const text = await request.text();
      if (text.trim()) body = JSON.parse(text) as { appointmentId?: string };
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const repo = getStaffRepository(staff.accessToken);
    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const upcoming = await repo.listAppointments(staff.clinicId, nowIso);
    const targets = upcoming.filter((a) => {
      // Voice callers have not authorised persistent WhatsApp reminders.
      if (a.source === "voice_ai") return false;
      if (a.status !== "confirmed") return false;
      if (a.reminder_sent_at !== null) return false;
      if (body.appointmentId && a.id !== body.appointmentId) return false;
      return true;
    });

    const sentIds: string[] = [];
    let dryRun = true;

    for (const appt of targets) {
      const sent = await sendNeutralWhatsAppTemplate({
        clinic,
        toPhoneE164: appt.patient_phone_e164,
        templateName: "appointment_reminder_neutral",
        parameters: [clinic.name, formatSastLabel(new Date(appt.starts_at))],
      });
      dryRun = sent.dryRun;

      await repo.recordWhatsAppMessage({
        clinicId: clinic.id,
        metaMessageId: sent.metaMessageId,
        direction: "outbound",
        peerPhoneE164: appt.patient_phone_e164,
        templateName: "appointment_reminder_neutral",
        messageCategory: "utility",
        deliveryStatus: sent.status,
      });

      await repo.markAppointmentReminderSent(clinic.id, appt.id, nowIso);
      await repo.recordAuditEvent({
        clinicId: clinic.id,
        actorUserId: staff.userId,
        eventType: sent.dryRun ? "appointment.reminder_simulated" : "appointment.reminder_sent",
        entityType: "appointment",
        entityId: appt.id,
        metadata: { template_name: "appointment_reminder_neutral", dry_run: sent.dryRun },
      });
      sentIds.push(appt.id);
    }

    return NextResponse.json({
      ok: true,
      sentCount: sentIds.length,
      sentIds,
      dryRun,
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to send reminders" }, { status: 500 });
  }
}
