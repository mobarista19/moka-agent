/**
 * Handoff note for reception on a callback request created by the WhatsApp agent.
 *
 * Built ONLY from booking details the agent already holds as structured data:
 * the kind of request, the clinic's own service name, the day/time window the
 * patient asked for (as a computed label), language and after-hours. The
 * patient's own words never go in, so symptoms and diagnoses cannot reach it.
 */

export const STAFF_NOTE_MAX_CHARS = 300;

export type StaffNoteKind =
  | "booking_request"
  | "no_availability"
  | "reschedule_or_cancel"
  | "unanswered_question"
  | "asked_for_person"
  | "medicine_request";

const KIND_LABELS: Record<StaffNoteKind, string> = {
  booking_request: "Wants an appointment (this practice confirms times by phone)",
  no_availability: "Wants an appointment, but no open slot matched",
  reschedule_or_cancel: "Wants to move or cancel an appointment",
  unanswered_question: "Asked a practice question the assistant could not answer",
  asked_for_person: "Asked to speak to a person",
  medicine_request: "Medicine or script request: staff only, nothing was promised",
};

const LANGUAGE_LABELS: Record<string, string> = {
  en: "English",
  tn: "Setswana",
  mixed: "English and Setswana",
};

export interface StaffNoteInput {
  kind: StaffNoteKind;
  serviceName?: string | null;
  preferredWindow?: string | null;
  language: "en" | "tn" | "mixed";
  isAfterHours: boolean;
  /** Label of a slot the patient had picked, if any. */
  chosenSlotLabel?: string | null;
}

export function buildStaffNote(input: StaffNoteInput): string {
  const parts = [`WhatsApp assistant: ${KIND_LABELS[input.kind]}`];
  if (input.serviceName) parts.push(`Service: ${input.serviceName}`);
  if (input.preferredWindow) parts.push(`Prefers: ${input.preferredWindow}`);
  if (input.chosenSlotLabel) parts.push(`Had picked: ${input.chosenSlotLabel}`);
  parts.push(`Language: ${LANGUAGE_LABELS[input.language] ?? "English"}`);
  if (input.isAfterHours) parts.push("Sent after hours");
  const note = parts.join(" · ");
  return note.length <= STAFF_NOTE_MAX_CHARS ? note : `${note.slice(0, STAFF_NOTE_MAX_CHARS - 1)}…`;
}
