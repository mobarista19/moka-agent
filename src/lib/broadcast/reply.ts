/**
 * Patient replies to a "Message patients" broadcast ("1" keep, "2" move).
 *
 * Outbound broadcasts are logged in whatsapp_messages with a tagged
 * template_name, so the WhatsApp webhook can recognise a bare "1" or "2" that
 * follows one. No message text is stored.
 */

import type { BroadcastReason } from "./messages";

const TAG_RE = /^broadcast_(running_late|doctor_away|closing_early|own)(_inbox)?$/;

export function broadcastTag(reason: BroadcastReason, repliesToInbox: boolean): string {
  return `broadcast_${reason}${repliesToInbox ? "_inbox" : ""}`;
}

export function parseBroadcastTag(
  templateName: string | null | undefined,
): { reason: BroadcastReason; repliesToInbox: boolean } | null {
  const match = TAG_RE.exec(templateName ?? "");
  if (!match) return null;
  return { reason: match[1] as BroadcastReason, repliesToInbox: match[2] === "_inbox" };
}

/** "1" keeps the time, "2" asks to move. Anything else is not a broadcast reply. */
export function parseBroadcastReply(text: string): "keep" | "move" | null {
  const match = /^\s*([12])\s*[.!]?\s*$/.exec(text);
  if (!match) return null;
  return match[1] === "1" ? "keep" : "move";
}

export const BROADCAST_REPLY_KEEP = "Thank you, we've kept your appointment.";
export const BROADCAST_REPLY_MOVE =
  "No problem. Reception will contact you to find a new day for your appointment.";
