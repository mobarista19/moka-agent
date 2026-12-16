/**
 * Last check on any reply the language model wrote, before it reaches a patient.
 *
 * The model only writes the conversational replies (greetings, thanks, practice
 * questions). If a reply claims a booking, mentions a time that is not in the
 * practice facts, drifts into medical advice, or carries a link we did not give
 * it, the deterministic reply is used instead.
 */

import type { PracticeFacts } from "./practice-info";

export const MAX_REPLY_CHARS = 600;

const BOOKING_CLAIM_RE =
  /\b(you('| a)re (now )?(booked|confirmed)|(is|are|been|has been|have been) (booked|confirmed|scheduled)|i('ve| have) (booked|scheduled|confirmed)|booking (is )?confirmed|see you (on|at|tomorrow))\b/i;

const MEDICAL_ADVICE_RE =
  /\b(diagnos\w*|you (probably|might|may|likely) have|sounds like (a|an)?\s?\w*(infection|abscess|flu|virus)|take (\d+|some|an?|two|one)\b|\d+\s?(mg|ml|tablets?|pills?)\b|ibuprofen|paracetamol|panado|antibiotic|dosage|apply (ice|heat)|rinse with|nothing to worry|not serious|it'?s serious)\b/i;

const TIME_RE = /\b([01]?\d|2[0-3])[:h.]([0-5]\d)\b/g;
const URL_RE = /\b(https?:\/\/|www\.)\S+/i;

export type GuardResult = { ok: true; reply: string } | { ok: false; reason: string };

/** Every HH:MM that appears in the practice facts (opening and closing times). */
function allowedTimes(facts: PracticeFacts): Set<string> {
  const allowed = new Set<string>();
  for (const line of facts.hoursLines) {
    for (const m of line.matchAll(TIME_RE)) allowed.add(`${m[1]!.padStart(2, "0")}:${m[2]}`);
  }
  // Times the practice wrote in its own shared policies may be repeated.
  for (const policy of facts.policies) {
    for (const m of policy.text.matchAll(TIME_RE)) allowed.add(`${m[1]!.padStart(2, "0")}:${m[2]}`);
  }
  return allowed;
}

export function checkModelReply(reply: string, facts: PracticeFacts): GuardResult {
  const text = reply.trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (text.length > MAX_REPLY_CHARS) return { ok: false, reason: "too_long" };
  if (BOOKING_CLAIM_RE.test(text)) return { ok: false, reason: "booking_claim" };
  if (MEDICAL_ADVICE_RE.test(text)) return { ok: false, reason: "medical_advice" };
  if (URL_RE.test(text)) return { ok: false, reason: "link" };

  const allowed = allowedTimes(facts);
  for (const m of text.matchAll(TIME_RE)) {
    if (!allowed.has(`${m[1]!.padStart(2, "0")}:${m[2]}`)) return { ok: false, reason: "unknown_time" };
  }
  return { ok: true, reply: text };
}
