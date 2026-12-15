/**
 * POST /api/broadcasts: "Message patients" (running late, doctor away, closing early).
 *
 * Staff pick today's not-yet-arrived appointments; the server re-checks every
 * one (confirmed, today, WhatsApp opt-in, valid E.164), sends through the
 * existing WhatsApp client (sandbox = dry-run), can shift the appointment times
 * for "running late", and writes ONE zero-PII audit event with counts only.
 *
 * Business-initiated messages need Meta-approved templates outside the 24-hour
 * window; see src/lib/broadcast/messages.ts (placeholder names, TODO).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  BROADCAST_DELAY_OPTIONS,
  BROADCAST_REASONS,
  BROADCAST_TEMPLATE_NAMES,
  BROADCAST_TEMPLATES_APPROVED,
  buildBroadcastMessage,
  isMessageable,
  sastDay,
  shiftIso,
  type BroadcastReason,
} from "@/lib/broadcast/messages";
import { broadcastTag } from "@/lib/broadcast/reply";
import { getStaffRepository, RepoError } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import { sendWhatsAppSessionText } from "@/lib/whatsapp-client";

const MAX_RECIPIENTS = 100;
const MAX_OWN_TEXT = 300;

interface BroadcastBody {
  reason?: unknown;
  clinicianMemberId?: unknown;
  delayMinutes?: unknown;
  appointmentIds?: unknown;
  shiftTimes?: unknown;
  repliesToInbox?: unknown;
  ownText?: unknown;
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    let body: BroadcastBody;
    try {
      body = (await request.json()) as BroadcastBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const reason = BROADCAST_REASONS.find((r) => r.id === body.reason)?.id as BroadcastReason | undefined;
    if (!reason) return NextResponse.json({ error: "Invalid reason" }, { status: 400 });

    const ids = Array.isArray(body.appointmentIds)
      ? [...new Set(body.appointmentIds.filter((x): x is string => typeof x === "string" && x.length > 0))]
      : [];
    if (ids.length === 0) {
      return NextResponse.json({ error: "Pick at least one patient." }, { status: 400 });
    }
    if (ids.length > MAX_RECIPIENTS) {
      return NextResponse.json({ error: `Send to at most ${MAX_RECIPIENTS} patients at a time.` }, { status: 400 });
    }

    const delayMinutes = Number(body.delayMinutes ?? 0);
    if (reason === "running_late" && !BROADCAST_DELAY_OPTIONS.includes(delayMinutes)) {
      return NextResponse.json({ error: "Pick how late the doctor is running." }, { status: 400 });
    }

    const ownText = typeof body.ownText === "string" ? body.ownText.trim() : "";
    if (reason === "own" && (ownText.length < 3 || ownText.length > MAX_OWN_TEXT)) {
      return NextResponse.json(
        { error: `Write a message of 3 to ${MAX_OWN_TEXT} characters (no medical details).` },
        { status: 400 },
      );
    }

    const repo = getStaffRepository(staff.accessToken);
    const clinic = await repo.getClinicById(staff.clinicId);
    if (!clinic) return NextResponse.json({ error: "Clinic not found" }, { status: 404 });

    const profiles = await repo.listStaffProfiles(staff.clinicId);
    const doctorId = typeof body.clinicianMemberId === "string" ? body.clinicianMemberId : null;
    const doctor = doctorId ? profiles.find((p) => p.id === doctorId) : undefined;
    if ((reason === "running_late" || reason === "doctor_away") && !doctor) {
      return NextResponse.json({ error: "Pick which doctor this is about." }, { status: 400 });
    }

    const shiftTimes = reason === "running_late" && body.shiftTimes === true;
    const repliesToInbox = body.repliesToInbox === true;

    const now = new Date();
    const today = sastDay(now);
    const [appointments, patients] = await Promise.all([
      repo.listAppointments(staff.clinicId),
      repo.listPatients(staff.clinicId),
    ]);
    const byId = new Map(appointments.map((a) => [a.id, a]));

    let skippedNoWhatsApp = 0;
    let skippedUnavailable = 0;
    const targets = [];
    for (const id of ids) {
      const appt = byId.get(id);
      if (!appt || appt.status !== "confirmed" || sastDay(appt.starts_at) !== today) {
        skippedUnavailable++;
      } else if (!isMessageable(appt, patients)) {
        skippedNoWhatsApp++;
      } else {
        targets.push(appt);
      }
    }
    // Latest first, so moving a booking later never lands on one that has not moved yet.
    targets.sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));

    let sentCount = 0;
    let failedCount = 0;
    let shiftedCount = 0;
    let shiftFailedCount = 0;
    let dryRun = true;
    const tag = broadcastTag(reason, repliesToInbox);

    for (const appt of targets) {
      const text = buildBroadcastMessage({
        reason,
        patientName: appt.patient_name,
        clinicName: clinic.name,
        doctorName: doctor?.name ?? "",
        delayMinutes,
        startsAt: appt.starts_at,
        ownText,
      });
      const sent = await sendWhatsAppSessionText({
        clinic,
        toPhoneE164: appt.patient_phone_e164,
        body: text,
      });
      dryRun = sent.dryRun;
      await repo.recordWhatsAppMessage({
        clinicId: clinic.id,
        metaMessageId: sent.metaMessageId,
        direction: "outbound",
        peerPhoneE164: appt.patient_phone_e164,
        templateName: tag,
        messageCategory: "utility",
        deliveryStatus: sent.status === "failed" ? "failed" : "sent",
      });
      if (sent.status === "failed") failedCount++;
      else sentCount++;

      if (shiftTimes && sent.status !== "failed") {
        try {
          const moved = await repo.rescheduleAppointment(
            staff.clinicId,
            appt.id,
            shiftIso(appt.starts_at, delayMinutes),
            shiftIso(appt.ends_at, delayMinutes),
          );
          if (moved) shiftedCount++;
          else shiftFailedCount++;
        } catch (err) {
          if (err instanceof RepoError && (err.code === "23P01" || err.code === "23514")) shiftFailedCount++;
          else throw err;
        }
      }
    }

    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: dryRun ? "broadcast.simulated" : "broadcast.sent",
      entityType: "broadcast",
      entityId: null,
      // Counts and enums only: no names, phone numbers or message text.
      metadata: {
        reason,
        delay_minutes: reason === "running_late" ? delayMinutes : null,
        selected: ids.length,
        sent: sentCount,
        failed: failedCount,
        skipped_no_whatsapp: skippedNoWhatsApp,
        skipped_unavailable: skippedUnavailable,
        times_shifted: shiftedCount,
        shift_failed: shiftFailedCount,
        replies_to_inbox: repliesToInbox,
        planned_template: BROADCAST_TEMPLATE_NAMES[reason],
        template_approved: BROADCAST_TEMPLATES_APPROVED,
        dry_run: dryRun,
        acted_by_member_id: staff.memberId,
      },
    });

    return NextResponse.json({
      ok: true,
      sentCount,
      failedCount,
      skippedNoWhatsApp,
      skippedUnavailable,
      shiftedCount,
      shiftFailedCount,
      dryRun,
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to send messages" }, { status: 500 });
  }
}
