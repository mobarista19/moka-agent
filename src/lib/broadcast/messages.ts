/**
 * "Message patients" broadcast: reasons, message texts and recipient rules.
 * Pure functions only, so the dashboard preview and the POST /api/broadcasts
 * route build exactly the same text.
 *
 * ---------------------------------------------------------------------------
 * META TEMPLATE NOTE (read before going live)
 * ---------------------------------------------------------------------------
 * These are business-initiated messages. Outside the 24-hour customer-service
 * window (a patient has not messaged us in the last 24 hours), WhatsApp only
 * delivers messages that use a Meta-approved TEMPLATE. The texts below are
 * free-form wording for the sandbox and for patients inside the window.
 *
 * TODO(meta-approval): submit one utility template per reason in
 * BROADCAST_TEMPLATE_NAMES to Meta, wait for approval, then send them with
 * sendNeutralWhatsAppTemplate (add the names to ApprovedTemplateName). Until
 * then the names below are PLACEHOLDERS, not approved templates.
 *
 * POPIA: messages carry a first name, the clinic name, the doctor's surname
 * and times only. Never add a diagnosis, service name or any medical detail.
 */

import type { AppointmentRow, PatientRow, WalkInQueueRow } from "../supabase/types";

export type BroadcastReason = "running_late" | "doctor_away" | "closing_early" | "own";

export const BROADCAST_REASONS: ReadonlyArray<{ id: BroadcastReason; label: string }> = [
  { id: "running_late", label: "Doctor running late" },
  { id: "doctor_away", label: "Doctor away (please rebook)" },
  { id: "closing_early", label: "Closing early" },
  { id: "own", label: "Own message" },
];

export const BROADCAST_DELAY_OPTIONS: readonly number[] = [15, 30, 45, 60];

/** Placeholder template names. NOT approved by Meta yet; see the TODO above. */
export const BROADCAST_TEMPLATE_NAMES: Record<BroadcastReason, string> = {
  running_late: "schedule_running_late_notice",
  doctor_away: "schedule_doctor_away_notice",
  closing_early: "schedule_closing_early_notice",
  own: "schedule_custom_notice",
};
export const BROADCAST_TEMPLATES_APPROVED = false;

export const NO_WHATSAPP_NOTE = "no WhatsApp · call instead";
const SAST = "Africa/Johannesburg";
const PHONE_E164_RE = /^\+[1-9]\d{7,14}$/;

export function isValidE164(phone: string | null | undefined): boolean {
  return PHONE_E164_RE.test((phone ?? "").trim());
}

/** "Thabo Nkosi (Sandbox)" -> "Thabo". Falls back to "there". */
export function firstNameOf(fullName: string): string {
  const cleaned = fullName.replace(/\([^)]*\)/g, " ").trim();
  return cleaned.split(/\s+/)[0] || "there";
}

/** "Dr. K. Molefe" -> "Dr. Molefe". */
export function doctorSurname(name: string): string {
  const parts = name.replace(/^dr\.?\s+/i, "").trim().split(/\s+/);
  return `Dr. ${parts[parts.length - 1] || "the doctor"}`;
}

export function formatClock(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function sastDay(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SAST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function shiftIso(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

export interface BroadcastMessageInput {
  reason: BroadcastReason;
  patientName: string;
  clinicName: string;
  doctorName: string;
  delayMinutes: number;
  /** The patient's booked start time (ISO). */
  startsAt: string;
  /** Free text for reason "own". Staff are told: no medical details. */
  ownText?: string;
}

export function buildBroadcastMessage(input: BroadcastMessageInput): string {
  const first = firstNameOf(input.patientName);
  const clinic = input.clinicName.replace(/\s*\(Sandbox\)\s*$/i, "").trim();
  const doctor = doctorSurname(input.doctorName);
  const time = formatClock(input.startsAt);
  const intro = `Hi ${first}, it's ${clinic}.`;
  switch (input.reason) {
    case "running_late": {
      const minutes = input.delayMinutes;
      const newTime = formatClock(shiftIso(input.startsAt, minutes));
      return `${intro} ${doctor} is running about ${minutes} minutes late today. Your ${time} appointment will now be around ${newTime}. Reply 1 to keep it, or 2 to move to another day.`;
    }
    case "doctor_away":
      return `${intro} ${doctor} is away today, so we can't keep your ${time} appointment. Reply 2 and reception will help you find another day.`;
    case "closing_early":
      return `${intro} We are closing early today, so we can't keep your ${time} appointment. Reply 2 and reception will help you find another day.`;
    case "own":
      return `${intro} ${(input.ownText ?? "").trim()}`.trim();
  }
}

// ---------------------------------------------------------------------------
// Recipients
// ---------------------------------------------------------------------------

export interface BroadcastRecipient {
  appointmentId: string;
  patientName: string;
  phoneE164: string;
  startsAt: string;
  /** Short note shown next to the name ("booked by Moka", "no WhatsApp ..."). */
  note: string;
  /** False = opted out or no valid number; shown unticked, never messaged. */
  canMessage: boolean;
}

/** Fallback grace: a booking this long past its time and still not here is not "to arrive". */
const LATE_GRACE_MINUTES = 15;

/**
 * Today's confirmed bookings for one doctor that have not arrived yet.
 *
 * How a booking maps to a doctor: `appointments.clinician_member_id` when set.
 * Bookings with no doctor set (voice/WhatsApp agent bookings, older rows) are
 * included for every doctor, because the practice cannot tell whose they are.
 */
export function computeRecipients(input: {
  appointments: readonly AppointmentRow[];
  patients: readonly Pick<PatientRow, "id" | "phone_e164" | "whatsapp_opt_in">[];
  walkIns: readonly Pick<WalkInQueueRow, "patient_phone_e164" | "status">[];
  doctorMemberId: string | null;
  now: Date;
}): BroadcastRecipient[] {
  const today = sastDay(input.now);
  const here = new Set(
    input.walkIns
      .filter((w) => w.status === "waiting" || w.status === "in_consult")
      .map((w) => w.patient_phone_e164),
  );
  const cutoff = input.now.getTime() - LATE_GRACE_MINUTES * 60_000;
  return input.appointments
    .filter(
      (a) =>
        a.status === "confirmed" &&
        sastDay(a.starts_at) === today &&
        Date.parse(a.starts_at) >= cutoff &&
        !here.has(a.patient_phone_e164) &&
        (!a.clinician_member_id || !input.doctorMemberId || a.clinician_member_id === input.doctorMemberId),
    )
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
    .map((a) => {
      const patient =
        input.patients.find((p) => p.id === a.patient_id) ??
        input.patients.find((p) => p.phone_e164 === a.patient_phone_e164);
      const canMessage = Boolean(patient?.whatsapp_opt_in) && isValidE164(a.patient_phone_e164);
      const parts: string[] = [];
      if (!canMessage) parts.push(NO_WHATSAPP_NOTE);
      else if (a.source === "voice_ai" || a.source === "whatsapp") parts.push("booked by Moka");
      return {
        appointmentId: a.id,
        patientName: a.patient_name,
        phoneE164: a.patient_phone_e164,
        startsAt: a.starts_at,
        note: parts.join(" · "),
        canMessage,
      };
    });
}

/** Whether the appointment may be messaged: same rule the server re-applies. */
export function isMessageable(
  appointment: Pick<AppointmentRow, "patient_id" | "patient_phone_e164">,
  patients: readonly Pick<PatientRow, "id" | "phone_e164" | "whatsapp_opt_in">[],
): boolean {
  const patient =
    patients.find((p) => p.id === appointment.patient_id) ??
    patients.find((p) => p.phone_e164 === appointment.patient_phone_e164);
  return Boolean(patient?.whatsapp_opt_in) && isValidE164(appointment.patient_phone_e164);
}
