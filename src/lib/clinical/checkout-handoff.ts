/**
 * Clinician -> reception checkout handoff card.
 *
 * Carries only what the front desk needs to bill and hand over paperwork
 * (tariff, ICD-10, sick-note / script status, follow-up reminder, amount).
 * It deliberately has NO clinical visit-note fields: those stay in
 * clinician-only `clinical_notes`.
 */

import type { PaymentType } from "../supabase/types";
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
  amountZar?: number | null;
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
    amountZar: input.amountZar ?? null,
    status: "ready",
    createdAt,
    completedByMemberId: null,
    completedAt: null,
  };
}
