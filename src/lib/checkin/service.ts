/**
 * Self check-in logic behind the public /api/checkin routes.
 *
 * Privacy rules enforced here (POPIA):
 *  - The public caller never receives stored details in full. A returning
 *    patient is verified with ID/passport number plus the last 4 digits of the
 *    cellphone on file, and then only sees masked values.
 *  - An unverified first-visit submission that matches an existing patient may
 *    only FILL BLANK fields. It can never overwrite or read what is stored, so
 *    typing someone else's ID number achieves nothing.
 *  - Health answers go to patient_intake_health (clinician-only RLS) and are
 *    never returned or audited.
 */

import { ageFromDateOfBirth } from "../identity/sa-id";
import { COLUMN_BY_FIELD } from "../repo/patient-details";
import type { MokaRepository, UpdatePatientDetailsInput } from "../repo/types";
import { RepoError } from "../repo/types";
import { classifyMessage } from "../safety";
import type { ClinicRow, PatientRow, WalkInPriority } from "../supabase/types";
import { validatePatientDetailsPatch } from "../identity/patient-details";
import { PRIVACY_CONSENT_MAX_AGE_MONTHS } from "./content";
import { defaultPublishedForm, documentOf, mokaEnabled, practiceSteps, type PublishedForm } from "./form";
import { splitAnswersByVisibility } from "./questions";
import { maskAddress, maskEmail, maskMedicalAid, maskPhone } from "./mask";
import {
  agreedDocuments,
  normaliseLookupId,
  validateDocumentsAndSignature,
  validateHealth,
  validatePayment,
  validatePracticeAnswers,
  validSignature as validSignatureOrNull,
  type ValidCheckIn,
  type ValidPracticeAnswers,
} from "./validate";

export const GENERIC_LOOKUP_ERROR = "We couldn't find you with those details. Check them and try again, or ask at the desk.";
const MINUTES_PER_PATIENT = 10;

export interface CheckInResult {
  firstName: string;
  position: number;
  estimatedWaitMinutes: number;
  /** The reason text suggested an emergency: the patient is told to alert reception now. */
  urgent: boolean;
  /** Intent only: no email service exists yet. */
  emailCopyRequested: boolean;
  /** The record could not be saved against a patient (shared phone); reception finishes it. */
  deskFollowUp: boolean;
}

export interface ReturningSummary {
  firstName: string;
  isMinor: boolean;
  consentExpired: boolean;
  rows: Array<{ key: "phone" | "email" | "address" | "payment"; label: string; masked: string | null }>;
  /**
   * Only present when one of the practice's "every visit" questions has a rule that needs it
   * (payment is medical aid, or the patient's sex), so the page can show the same questions the server will ask.
   */
  ruleContext?: { paymentType: "cash" | "medical_aid" | null; sex: string | null };
}

// ---- Returning-patient verification ------------------------------------------

/** Same result for "no such patient" and "wrong digits" so the endpoint is not an ID oracle. */
export async function findVerifiedPatient(
  repo: MokaRepository,
  clinicId: string,
  idRaw: unknown,
  last4Raw: unknown,
): Promise<PatientRow | null> {
  const id = normaliseLookupId(idRaw);
  const last4 = typeof last4Raw === "string" ? last4Raw.trim() : "";
  if (!id || !/^\d{4}$/.test(last4)) return null;
  const patient = await repo.findPatientByIdNumber(clinicId, id);
  if (!patient || !patient.phone_e164.endsWith(last4)) return null;
  return patient;
}

function monthsAgo(now: Date, months: number): number {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime();
}

async function privacyConsentExpired(repo: MokaRepository, clinicId: string, patientId: string, now: Date) {
  const latest = await repo.getLatestConsent(clinicId, patientId, "privacy_popia");
  return !latest || Date.parse(latest.signed_at) < monthsAgo(now, PRIVACY_CONSENT_MAX_AGE_MONTHS);
}

function paymentLabel(p: PatientRow): string | null {
  if (p.payment_type === "cash") return "Cash / card";
  if (p.payment_type === "medical_aid") {
    return maskMedicalAid(p.medical_aid_scheme, p.medical_aid_member_number) ?? "Medical aid";
  }
  return null;
}

export async function summariseForReturning(
  repo: MokaRepository,
  clinicId: string,
  patient: PatientRow,
  form: PublishedForm = defaultPublishedForm(),
  now: Date = new Date(),
): Promise<ReturningSummary> {
  const age = patient.date_of_birth ? ageFromDateOfBirth(patient.date_of_birth, now) : null;
  const needsRuleContext = practiceSteps(form).some((s) =>
    s.block.questions.some((q) => q.showIf?.kind === "sex" || q.showIf?.kind === "payment_medical_aid"),
  );
  return {
    ...(needsRuleContext
      ? {
          ruleContext: {
            paymentType: patient.payment_type === "medical_aid" ? ("medical_aid" as const) : patient.payment_type === "cash" ? ("cash" as const) : null,
            sex: patient.sex ?? null,
          },
        }
      : {}),
    firstName: patient.preferred_name?.trim() || (patient.full_name.split(/\s+/)[0] ?? ""),
    isMinor: age !== null && age < 18,
    consentExpired: await privacyConsentExpired(repo, clinicId, patient.id, now),
    rows: [
      { key: "phone", label: "Cellphone", masked: maskPhone(patient.phone_e164) },
      { key: "email", label: "Email", masked: maskEmail(patient.email) },
      { key: "address", label: "Address", masked: maskAddress(patient.address_line, patient.city) },
      ...(mokaEnabled(form, "medical_aid")
        ? [{ key: "payment" as const, label: "How you pay", masked: paymentLabel(patient) }]
        : []),
    ],
  };
}

// ---- Queue -------------------------------------------------------------------

function priorityFor(age: number | null, urgent: boolean): WalkInPriority {
  if (urgent) return "urgent_triage";
  if (age !== null && (age < 12 || age >= 65)) return "priority_child_elderly";
  return "standard";
}

async function joinQueue(
  repo: MokaRepository,
  clinic: ClinicRow,
  input: {
    patient: PatientRow | null;
    name: string;
    phone: string;
    firstName: string;
    age: number | null;
    urgent: boolean;
    email: string | null;
    deskFollowUp: boolean;
    mode: string;
    isMinor: boolean;
    hasHealth: boolean;
    matched: boolean;
    formVersion: number;
    hasPracticeAnswers: boolean;
    /** Runs once, when this check-in put the patient on the queue (not on a double tap). */
    afterEntry?: (walkInId: string) => Promise<void>;
  },
): Promise<CheckInResult> {
  const waiting = (await repo.listWalkIns(clinic.id)).filter((w) => w.status === "waiting");
  // A double tap must not put the patient in the queue twice.
  let entry = input.patient ? waiting.find((w) => w.patient_id === input.patient!.id) : undefined;
  if (!entry) {
    entry = await repo.createWalkIn({
      clinicId: clinic.id,
      patientId: input.patient?.id ?? null,
      patientName: input.name,
      patientPhoneE164: input.phone,
      paymentType: input.patient?.payment_type ?? "unknown",
      medicalAidScheme: input.patient?.payment_type === "medical_aid" ? (input.patient.medical_aid_scheme ?? null) : null,
      priority: priorityFor(input.age, input.urgent),
      source: "self_checkin",
    });
    waiting.push(entry);
    if (input.afterEntry) await input.afterEntry(entry.id);
    // Zero-PII: booleans and enums only.
    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "checkin.submitted",
      entityType: "walk_in_queue",
      entityId: entry.id,
      metadata: {
        mode: input.mode,
        is_minor: input.isMinor,
        existing_patient: input.matched,
        urgent: input.urgent,
        has_intake: input.hasHealth,
        form_version: input.formVersion,
        has_practice_answers: input.hasPracticeAnswers,
        desk_follow_up: input.deskFollowUp,
        copy_requested: Boolean(input.email),
      },
    });
  }
  const ordered = [...waiting].sort((a, b) => Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at));
  const position = Math.max(1, ordered.findIndex((w) => w.id === entry!.id) + 1);
  return {
    firstName: input.firstName,
    position,
    estimatedWaitMinutes: (position - 1) * MINUTES_PER_PATIENT,
    urgent: input.urgent,
    emailCopyRequested: Boolean(input.email),
    deskFollowUp: input.deskFollowUp,
  };
}

function isUrgent(reason: string | null): boolean {
  return reason ? classifyMessage(reason).kind === "emergency" : false;
}

// ---- First visit -------------------------------------------------------------

/** Keeps only the fields the stored patient has no value for. */
function fillBlanks(patch: UpdatePatientDetailsInput, existing: PatientRow): UpdatePatientDetailsInput {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined || value === null) continue;
    const column = COLUMN_BY_FIELD[field as keyof UpdatePatientDetailsInput];
    const current = (existing as Record<string, unknown>)[column];
    if (field === "whatsappOptIn") {
      if (value === true && !existing.whatsapp_opt_in) out[field] = true;
    } else if (field === "preferredLanguage") {
      continue;
    } else if (field === "paymentType") {
      if (existing.payment_type === "unknown") out[field] = value;
    } else if (current === null || current === undefined || current === "") {
      out[field] = value;
    }
  }
  // Medical aid fields only fill in when the payment type was blank too.
  if (existing.payment_type !== "unknown") {
    for (const k of ["medicalAidScheme", "medicalAidPlan", "medicalAidMemberNumber", "medicalAidDependantCode", "medicalAidMainMemberName", "medicalAidMainMemberIdNumber"]) {
      const column = COLUMN_BY_FIELD[k as keyof UpdatePatientDetailsInput];
      if ((existing as Record<string, unknown>)[column]) delete out[k];
    }
  }
  return out as UpdatePatientDetailsInput;
}

/** Stores the answers to the practice's own questions, split by who may read them. Never audited. */
async function storePracticeAnswers(
  repo: MokaRepository,
  clinicId: string,
  patientId: string,
  walkInId: string,
  form: { key: string; version: number },
  practice: ValidPracticeAnswers,
): Promise<void> {
  const byVisibility = splitAnswersByVisibility(practice.answers);
  for (const visibility of ["clinician", "reception_and_clinician"] as const) {
    const answers = byVisibility[visibility];
    if (!answers || Object.keys(answers).length === 0) continue;
    await repo.createCheckinAnswers({
      clinicId,
      patientId,
      walkInId,
      formKey: form.key,
      formVersion: form.version,
      visibility,
      answers,
    });
  }
}

export async function submitFirstVisit(
  repo: MokaRepository,
  clinic: ClinicRow,
  v: ValidCheckIn,
  now: Date = new Date(),
): Promise<CheckInResult> {
  const idNumber = v.patch.idNumber ?? "";
  const phone = v.patch.phoneE164 ?? "";
  const urgent = isUrgent(v.reason);

  const byId = idNumber ? await repo.findPatientByIdNumber(clinic.id, idNumber) : null;
  const byPhone = byId ? null : await repo.findPatientByPhone(clinic.id, phone);
  // A shared phone (a parent's number on a child, or a different person) is not the same patient.
  const phoneMatchIsSamePerson = byPhone && !v.isMinor && (!byPhone.id_number || byPhone.id_number === idNumber);
  const existing = byId ?? (phoneMatchIsSamePerson ? byPhone : null);
  const phoneTakenByAnother = Boolean(!existing && byPhone);

  const desk = (): Promise<CheckInResult> =>
    joinQueue(repo, clinic, {
      patient: null,
      name: v.fullName,
      phone,
      firstName: v.firstName,
      age: v.age,
      urgent,
      email: v.email,
      deskFollowUp: true,
      mode: v.mode,
      isMinor: v.isMinor,
      hasHealth: false,
      matched: false,
      formVersion: v.formVersion,
      hasPracticeAnswers: false,
    });

  // The patients table allows one patient per cellphone, so a child on a parent's
  // number cannot get their own record yet. Reception finishes it at the desk.
  if (phoneTakenByAnother) return desk();

  let patient: PatientRow;
  try {
    if (existing) {
      const fill = fillBlanks(v.patch, existing);
      const updated = Object.keys(fill).length
        ? await repo.updatePatientDetails(clinic.id, existing.id, fill)
        : { ...existing, guardians: [] };
      patient = updated ?? existing;
    } else {
      const created = await repo.upsertPatient({
        clinicId: clinic.id,
        fullName: v.fullName,
        phoneE164: phone,
        preferredLanguage: v.patch.preferredLanguage,
      });
      patient = (await repo.updatePatientDetails(clinic.id, created.id, v.patch)) ?? created;
    }
  } catch (err) {
    if (err instanceof RepoError && err.code === "23505") return desk();
    throw err;
  }

  for (const g of v.guardians) {
    await repo.addGuardian({
      clinicId: clinic.id,
      patientId: patient.id,
      guardianName: g.name,
      phoneE164: g.phoneE164,
      relationship: g.relationship,
      idNumber: g.idNumber,
      signsToday: g.signsToday,
    });
  }

  for (const doc of v.signedDocuments) {
    await repo.createPatientConsent({
      clinicId: clinic.id,
      patientId: patient.id,
      documentKey: doc.key,
      documentVersion: doc.version,
      signerName: v.signerName,
      signerRelationship: v.signerRelationship,
      signatureData: v.signature,
      source: "self_checkin",
    });
  }

  if (v.health) await repo.createIntakeHealth({ clinicId: clinic.id, patientId: patient.id, answers: v.health });

  return joinQueue(repo, clinic, {
    patient,
    name: v.fullName,
    phone: patient.phone_e164,
    firstName: v.firstName,
    age: v.age,
    urgent,
    email: v.email ?? patient.email ?? null,
    deskFollowUp: false,
    mode: v.mode,
    isMinor: v.isMinor,
    hasHealth: Boolean(v.health),
    matched: Boolean(existing),
    formVersion: v.formVersion,
    hasPracticeAnswers: v.practice.answers.length > 0,
    afterEntry: (walkInId) =>
      storePracticeAnswers(repo, clinic.id, patient.id, walkInId, { key: v.formKey, version: v.formVersion }, v.practice),
  });
}

// ---- Returning patient -------------------------------------------------------

export type ReturningResult =
  | { ok: true; result: CheckInResult }
  | { ok: false; status: number; field?: string; error: string };

export async function submitReturning(
  repo: MokaRepository,
  clinic: ClinicRow,
  patient: PatientRow,
  body: Record<string, unknown>,
  form: PublishedForm = defaultPublishedForm(),
  now: Date = new Date(),
): Promise<ReturningResult> {
  const bad = (field: string, error: string): ReturningResult => ({ ok: false, status: 400, field, error });
  const updates = typeof body.updates === "object" && body.updates !== null ? (body.updates as Record<string, unknown>) : {};
  const age = patient.date_of_birth ? ageFromDateOfBirth(patient.date_of_birth, now) : null;
  const isMinor = age !== null && age < 18;

  // Only fields the patient chose to change.
  const detailsBody: Record<string, unknown> = {};
  if (updates.phone !== undefined) detailsBody.phoneE164 = updates.phone;
  if (updates.email !== undefined) detailsBody.email = updates.email;
  for (const k of ["addressLine", "city", "postalCode"] as const) if (updates[k] !== undefined) detailsBody[k] = updates[k];
  let patch: UpdatePatientDetailsInput = {};
  if (Object.keys(detailsBody).length) {
    const r = validatePatientDetailsPatch(
      detailsBody,
      { id_type: patient.id_type ?? null, id_number: patient.id_number ?? null, date_of_birth: patient.date_of_birth ?? null, sex: patient.sex ?? null },
      now,
    );
    if (!r.ok) return bad(r.field, r.error);
    patch = r.patch;
  }
  if (updates.payment !== undefined && mokaEnabled(form, "medical_aid")) {
    const pay = validatePayment(updates.payment);
    if (!pay.ok) return bad(pay.field, pay.error);
    patch = { ...patch, ...pay.patch };
  }

  // Privacy consent: re-sign when older than 12 months.
  const expired = await privacyConsentExpired(repo, clinic.id, patient.id, now);
  let signature: string | null = null;
  let signerName = patient.full_name;
  let signerRelationship = "self";
  let privacyVersion = documentOf(form, "privacy_popia")?.version ?? "";
  if (expired) {
    const signed = validateDocumentsAndSignature(body, form, ["privacy_popia"]);
    if (!signed.ok) return bad(signed.field, signed.error);
    signature = signed.signature;
    privacyVersion = signed.signed[0]?.version ?? privacyVersion;
    if (isMinor) {
      const name = typeof body.signerName === "string" ? body.signerName.trim().slice(0, 120) : "";
      if (name.length < 2) return bad("signerName", "Enter the name of the parent or guardian signing.");
      signerName = name;
      signerRelationship = "guardian";
    }
  }

  const withHealth = mokaEnabled(form, "health");
  const { health, reason } = withHealth
    ? validateHealth(updates.health, patient.sex, age, body.reason)
    : { health: null, reason: typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 300) : null };

  // The practice's "every visit" questions.
  const practice = validatePracticeAnswers(form, body.blocks, {
    isMinor,
    paymentType: patient.payment_type === "medical_aid" ? "medical_aid" : patient.payment_type === "cash" ? "cash" : null,
    sex: patient.sex ?? null,
  });
  if (!practice.ok) return bad(practice.field, practice.error);
  const agreed = agreedDocuments(form, practice.value, []);
  if (Object.keys(practice.value.patientPatch).length) patch = { ...patch, ...practice.value.patientPatch };
  // Agreeing to a document needs a signature: the re-signed privacy one, or one drawn for this.
  const agreeSignature = agreed.length > 0 ? (signature ?? validSignatureOrNull(body.signature)) : null;
  if (agreed.length > 0 && !agreeSignature) return bad("signature", "Please sign with your finger in the box.");
  if (agreed.length > 0 && isMinor && signerRelationship === "self") {
    const name = typeof body.signerName === "string" ? body.signerName.trim().slice(0, 120) : "";
    if (name.length < 2) return bad("signerName", "Enter the name of the parent or guardian signing.");
    signerName = name;
    signerRelationship = "guardian";
  }

  let current = patient;
  if (Object.keys(patch).length) {
    try {
      current = (await repo.updatePatientDetails(clinic.id, patient.id, patch)) ?? patient;
    } catch (err) {
      if (err instanceof RepoError && err.code === "23505") {
        return bad("phone", "That cellphone number belongs to another patient. Ask at the desk.");
      }
      throw err;
    }
  }
  if (signature) {
    await repo.createPatientConsent({
      clinicId: clinic.id,
      patientId: patient.id,
      documentKey: "privacy_popia",
      documentVersion: privacyVersion,
      signerName,
      signerRelationship,
      signatureData: signature,
      source: "self_checkin",
    });
  }
  // Documents agreed to in "every visit" questions share the patient's signature when they signed one;
  // otherwise the agreement needs a signature of its own.
  if (agreed.length > 0) {
    for (const doc of agreed) {
      await repo.createPatientConsent({
        clinicId: clinic.id,
        patientId: patient.id,
        documentKey: doc.key,
        documentVersion: doc.version,
        signerName,
        signerRelationship,
        signatureData: agreeSignature,
        source: "self_checkin",
      });
    }
  }
  if (health) await repo.createIntakeHealth({ clinicId: clinic.id, patientId: patient.id, answers: health });

  const urgent = isUrgent(reason);
  const result = await joinQueue(repo, clinic, {
    patient: current,
    name: current.full_name,
    phone: current.phone_e164,
    firstName: current.preferred_name?.trim() || (current.full_name.split(/\s+/)[0] ?? ""),
    age,
    urgent,
    email: current.email ?? null,
    deskFollowUp: false,
    mode: "returning",
    isMinor,
    hasHealth: Boolean(health),
    matched: true,
    formVersion: form.version,
    hasPracticeAnswers: practice.value.answers.length > 0,
    afterEntry: (walkInId) =>
      storePracticeAnswers(repo, clinic.id, patient.id, walkInId, { key: form.key, version: form.version }, practice.value),
  });
  return { ok: true, result };
}
