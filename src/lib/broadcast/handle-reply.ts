/**
 * Turns a patient's "1" / "2" reply to a broadcast into a reply and, for "2",
 * an Inbox callback. Called by the WhatsApp webhook before the agent runs.
 */

import type { MokaRepository } from "../repo/types";
import type { ClinicRow } from "../supabase/types";
import {
  BROADCAST_REPLY_KEEP,
  BROADCAST_REPLY_MOVE,
  parseBroadcastReply,
  parseBroadcastTag,
} from "./reply";
import { firstNameOf } from "./messages";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface BroadcastReplyResult {
  outcome: "broadcast_keep" | "broadcast_move";
  replyText: string;
  callbackId?: string;
}

export async function handleBroadcastReply(input: {
  repo: MokaRepository;
  clinic: ClinicRow;
  peerPhoneE164: string;
  text: string;
  messageId: string;
  now: Date;
}): Promise<BroadcastReplyResult | null> {
  const choice = parseBroadcastReply(input.text);
  if (!choice) return null;

  const recent = await input.repo.listWhatsAppMessages(input.clinic.id, 300);
  const sent = recent
    .filter((m) => m.direction === "outbound" && m.peer_phone_e164 === input.peerPhoneE164)
    .filter((m) => input.now.getTime() - Date.parse(m.created_at) <= WINDOW_MS)
    .map((m) => ({ message: m, tag: parseBroadcastTag(m.template_name) }))
    .find((x) => x.tag !== null);
  if (!sent?.tag) return null;

  if (choice === "keep") return { outcome: "broadcast_keep", replyText: BROADCAST_REPLY_KEEP };

  // "2" only reaches the Inbox when staff left that option on; otherwise the
  // normal agent flow answers it.
  if (!sent.tag.repliesToInbox) return null;

  const appointments = await input.repo.listAppointments(input.clinic.id, input.now.toISOString());
  const appt = appointments.find(
    (a) => a.patient_phone_e164 === input.peerPhoneE164 && a.status === "confirmed",
  );
  const { callback } = await input.repo.createCallback({
    clinicId: input.clinic.id,
    idempotencyKey: `broadcast-reply:${input.messageId}`,
    source: "whatsapp",
    requestType: "reschedule",
    callerName: appt ? appt.patient_name : null,
    callerPhoneE164: input.peerPhoneE164,
    preferredWindow: null,
    isAfterHours: false,
    urgencyFlag: "routine",
    responseDueAt: new Date(
      input.now.getTime() + input.clinic.default_callback_sla_minutes * 60_000,
    ).toISOString(),
    // Booking details only, never the patient's own words.
    staffNote: appt
      ? `${firstNameOf(appt.patient_name)} replied 2 to the schedule message: wants to move their appointment to another day.`
      : "Replied 2 to the schedule message: wants to move their appointment to another day.",
  });
  return { outcome: "broadcast_move", replyText: BROADCAST_REPLY_MOVE, callbackId: callback.id };
}
