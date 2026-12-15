/**
 * Clinician -> reception checkout handoff card.
 *
 * Carries only what the front desk needs to bill and hand over paperwork
 * (tariff, ICD-10, sick-note / script status, follow-up reminder, amount).
 * It deliberately has NO clinical visit-note fields: those stay in
 * clinician-only `clinical_notes`.
 */

import type { PaymentType } from "../supabase/types";
import { followUpDueDate } from "./follow-up";
import type { SaSchedule } from "./sa-medicines";

export type SickNoteCheckoutStatus = "none" | "signed_ready" | "printed";
export type ScriptCheckoutStatus = "none" | "ready_wet_sign" | "printed_wet_sign";
export type CheckoutHandoffStatus = "ready" | "completed";

export const SICK_NOTE_CHECKOUT_STATUSES: readonly SickNoteCheckoutStatus[] = ["none", "signed_ready", "printed"];
export const SCRIPT_CHECKOUT_STATUSES: readonly ScriptCheckoutStatus[] = [
  "none",
  "ready_wet_sign",
  "printed_wet_sign",
];

export interface CheckoutHandoffCard {
  id: string;
  clinicId: string;
  patientId?: string | null;
  patientName: string;
  patientPhoneE164: string;
  /** Saved email of the linked patient; null when unknown. Enables emailing the invoice. */
  patientEmail: string | null;
  paymentType: PaymentType;
  medicalAidScheme: string | null;
  clinicianMemberId: string | null;
  clinicianName: string;
  clinicianHpcsa: string | null;
  clinicianBhf?: string | null;
  highestSchedule?: SaSchedule | null;
  scriptItemCount?: number | null;
  preferredPharmacyName?: string | null;
  preferredPharmacyEmail?: string | null;
  preferredPharmacyPhone?: string | null;
  tariffCode: string | null;
  icd10Code: string | null;
  sickNoteStatus: SickNoteCheckoutStatus;
  sickNoteDates: string | null;
  scriptStatus: ScriptCheckoutStatus;
  scriptSummary: string | null;
  followUpReminder: string | null;
  /** Clinician's recommended interval ("follow-up in N weeks"). */
  followUpWeeks?: number | null;
  /** SAST date ("YYYY-MM-DD") the follow-up is due, from createdAt + weeks. */
  followUpDueDate?: string | null;
  /** Set once the follow-up appointment is booked (by clinician or reception). */
  followUpAppointmentId?: string | null;
  followUpStartsAt?: string | null;
  followUpBookedByMemberId?: string | null;
  amountZar: number | null;
  status: CheckoutHandoffStatus;
  createdAt: string;
  completedByMemberId: string | null;
  completedAt: string | null;
}

export interface CreateCheckoutHandoffInput {
  patientId?: string | null;
  patientName: string;
  patientPhoneE164: string;
  patientEmail?: string | null;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  clinicianMemberId?: string | null;
  clinicianName: string;
  clinicianHpcsa?: string | null;
  clinicianBhf?: string | null;
  highestSchedule?: SaSchedule | null;
  scriptItemCount?: number | null;
  preferredPharmacyName?: string | null;
  preferredPharmacyEmail?: string | null;
  preferredPharmacyPhone?: string | null;
  tariffCode?: string | null;
  icd10Code?: string | null;
  sickNoteStatus?: SickNoteCheckoutStatus;
  sickNoteDates?: string | null;
  scriptStatus?: ScriptCheckoutStatus;
  scriptSummary?: string | null;
  followUpReminder?: string | null;
  followUpWeeks?: number | null;
  followUpAppointmentId?: string | null;
  followUpStartsAt?: string | null;
  followUpBookedByMemberId?: string | null;
  amountZar?: number | null;
}

export interface CheckoutFollowUpBooking {
  appointmentId: string;
  startsAt: string;
  bookedByMemberId: string | null;
}

/** Builds a new `ready` card from validated input (shared by both repositories). */
export function buildCheckoutHandoffCard(
  id: string,
  clinicId: string,
  input: CreateCheckoutHandoffInput,
  createdAt: string,
): CheckoutHandoffCard {
  return {
    id,
    clinicId,
    patientId: input.patientId ?? null,
    patientName: input.patientName,
    patientPhoneE164: input.patientPhoneE164,
    patientEmail: input.patientEmail ?? null,
    paymentType: input.paymentType ?? "unknown",
    medicalAidScheme: input.medicalAidScheme ?? null,
    clinicianMemberId: input.clinicianMemberId ?? null,
    clinicianName: input.clinicianName,
    clinicianHpcsa: input.clinicianHpcsa ?? null,
    clinicianBhf: input.clinicianBhf ?? null,
    highestSchedule: input.highestSchedule ?? null,
    scriptItemCount: input.scriptItemCount ?? null,
    preferredPharmacyName: input.preferredPharmacyName ?? null,
    preferredPharmacyEmail: input.preferredPharmacyEmail ?? null,
    preferredPharmacyPhone: input.preferredPharmacyPhone ?? null,
    tariffCode: input.tariffCode ?? null,
    icd10Code: input.icd10Code ?? null,
    sickNoteStatus: input.sickNoteStatus ?? "none",
    sickNoteDates: input.sickNoteDates ?? null,
    scriptStatus: input.scriptStatus ?? "none",
    scriptSummary: input.scriptSummary ?? null,
    followUpReminder: input.followUpReminder ?? null,
    followUpWeeks: input.followUpWeeks ?? null,
    followUpDueDate: input.followUpWeeks ? followUpDueDate(new Date(createdAt), input.followUpWeeks) : null,
    followUpAppointmentId: input.followUpAppointmentId ?? null,
    followUpStartsAt: input.followUpStartsAt ?? null,
    followUpBookedByMemberId: input.followUpAppointmentId ? (input.followUpBookedByMemberId ?? null) : null,
    amountZar: input.amountZar ?? null,
    status: "ready",
    createdAt,
    completedByMemberId: null,
    completedAt: null,
  };
}

/** Returns the card with its follow-up appointment recorded. */
export function withFollowUpBooking(
  card: CheckoutHandoffCard,
  booking: CheckoutFollowUpBooking,
): CheckoutHandoffCard {
  return {
    ...card,
    followUpAppointmentId: booking.appointmentId,
    followUpStartsAt: booking.startsAt,
    followUpBookedByMemberId: booking.bookedByMemberId,
  };
}

/**
 * Fills `patientEmail` from the linked patient (by id, else by phone) so cards
 * always show the email currently saved on the patient record.
 */
export function withPatientEmail(
  card: CheckoutHandoffCard,
  patients: ReadonlyArray<{ id: string; phone_e164: string; email?: string | null }>,
): CheckoutHandoffCard {
  const patient =
    (card.patientId ? patients.find((p) => p.id === card.patientId) : undefined) ??
    patients.find((p) => p.phone_e164 === card.patientPhoneE164);
  return { ...card, patientEmail: patient?.email ?? card.patientEmail ?? null };
}
