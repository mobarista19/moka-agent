/**
 * Server-side validation for POST /api/checkin.
 *
 * Pure and PII-safe: error messages never echo submitted values. Reuses the
 * patient-details validator so ID, passport, phone, email, address and
 * emergency-contact rules are identical to the staff PATCH route.
 */

import { validatePatientDetailsPatch } from "../identity/patient-details";
import { ageFromDateOfBirth, normaliseSaPhone, parseSaId } from "../identity/sa-id";
import { SA_MEDICAL_AID_SCHEMES } from "../pms/adapter";
import type { UpdatePatientDetailsInput } from "../repo/types";
import type { Json, PatientRow } from "../supabase/types";
import { CHECKIN_LANGUAGES, COMMON_ALLERGIES, COMMON_CONDITIONS, GUARDIAN_RELATIONSHIPS } from "./content";

export type CheckInMode = "first" | "child" | "returning";

export interface ValidGuardian {
  name: string;
  relationship: string;
  phoneE164: string;
  idNumber: string | null;
  signsToday: boolean;
}

export interface ValidConsents {
  treatment: boolean;
  privacy: boolean;
  account: boolean;
  reminders: boolean;
}

export interface ValidCheckIn {
  mode: CheckInMode;
  /** Patient columns to write (create or fill-in). */
  patch: UpdatePatientDetailsInput;
  fullName: string;
  /** What to call the patient on screen. */
  firstName: string;
  age: number | null;
  isMinor: boolean;
  guardians: ValidGuardian[];
  signerName: string;
  signerRelationship: string;
  signature: string;
  consents: ValidConsents;
  /** Clinician-only answers, or null when nothing was provided. */
  health: Record<string, Json> | null;
  reason: string | null;
  email: string | null;
}

export type CheckInValidation = { ok: true; value: ValidCheckIn } | { ok: false; field: string; error: string };

type Body = Record<string, unknown>;

const fail = (field: string, error: string): CheckInValidation => ({ ok: false, field, error });
const isObj = (v: unknown): v is Body => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null;
const SIGNATURE_RE = /^[ML0-9.,\s-]+$/;

/** Accepts a 13-digit SA ID (checked) or a 5-20 character alphanumeric ID. Returns the normalised value or null. */
export function normaliseOtherId(raw: string): string | null {
  const compact = raw.replace(/[\s-]/g, "");
  if (/^\d{13}$/.test(compact)) return parseSaId(compact).valid ? compact : null;
  const upper = compact.toUpperCase();
  return /^[A-Z0-9]{5,20}$/.test(upper) ? upper : null;
}

/** Normalises what a returning patient types: 13 digits are an SA ID, anything else a passport number. */
export function normaliseLookupId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const compact = raw.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z0-9]{5,20}$/.test(compact) ? compact : null;
}

/** Validates the signature path data from the signature pad. */
export function validSignature(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (s.length < 10 || s.length > 40_000 || !SIGNATURE_RE.test(s)) return null;
  // At least two drawn points.
  return (s.match(/[0-9.]+[\s,][0-9.]+/g) ?? []).length >= 2 ? s : null;
}

function stringList(v: unknown, allowed: readonly string[], max = 12): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string" && allowed.includes(x))
    .slice(0, max)
    .filter((x, i, arr) => arr.indexOf(x) === i);
}

interface PaymentResult {
  ok: true;
  patch: UpdatePatientDetailsInput;
}

/** Cash or medical aid, with the scheme details. Shared by the first-visit and returning flows. */
export function validatePayment(raw: unknown): PaymentResult | { ok: false; field: string; error: string } {
  if (!isObj(raw)) return { ok: false, field: "payment", error: "Choose how you will pay." };
  if (raw.type === "cash") return { ok: true, patch: { paymentType: "cash" } };
  if (raw.type !== "medical_aid") return { ok: false, field: "payment", error: "Choose cash / card or medical aid." };

  const scheme = str(raw.scheme, 80);
  if (!scheme || !(SA_MEDICAL_AID_SCHEMES as readonly string[]).includes(scheme)) {
    return { ok: false, field: "scheme", error: "Choose your medical aid from the list." };
  }
  const member = str(raw.memberNumber, 30)?.replace(/\s/g, "");
  if (!member || !/^[A-Za-z0-9-]{3,30}$/.test(member)) {
    return { ok: false, field: "memberNumber", error: "Enter your medical aid member number." };
  }
  const plan = raw.plan === undefined || raw.plan === "" ? null : str(raw.plan, 80);
  if (raw.plan !== undefined && raw.plan !== "" && !plan) return { ok: false, field: "plan", error: "That plan name is too long." };
  const dependant = raw.dependantCode === undefined || raw.dependantCode === "" ? null : str(raw.dependantCode, 3);
  if (dependant !== null && !/^\d{1,3}$/.test(dependant)) {
    return { ok: false, field: "dependantCode", error: "The dependant code is 1 to 3 digits, e.g. 00." };
  }

  let mainName: string | null = null;
  let mainId: string | null = null;
  if (raw.mainMember === "other") {
    mainName = str(raw.mainMemberName, 120);
    if (!mainName) return { ok: false, field: "mainMemberName", error: "Enter the main member's name." };
    mainId = typeof raw.mainMemberIdNumber === "string" ? normaliseOtherId(raw.mainMemberIdNumber) : null;
    if (!mainId) return { ok: false, field: "mainMemberIdNumber", error: "Enter the main member's valid ID number." };
  } else if (raw.mainMember !== "me") {
    return { ok: false, field: "mainMember", error: "Choose who the main member is." };
  }

  return {
    ok: true,
    patch: {
      paymentType: "medical_aid",
      medicalAidScheme: scheme,
      medicalAidPlan: plan,
      medicalAidMemberNumber: member,
      medicalAidDependantCode: dependant,
      medicalAidMainMemberName: mainName,
      medicalAidMainMemberIdNumber: mainId,
    },
  };
}

/** Health answers. Pregnancy is only kept for female patients aged 12 to 55. */
export function validateHealth(
  raw: unknown,
  sex: string | null | undefined,
  age: number | null,
  reasonRaw: unknown,
): { health: Record<string, Json> | null; reason: string | null } {
  const reason = typeof reasonRaw === "string" && reasonRaw.trim() ? reasonRaw.trim().slice(0, 300) : null;
  const h = isObj(raw) ? raw : {};
  const out: Record<string, Json> = {};

  const allergies = stringList(h.allergies, [...COMMON_ALLERGIES, "None"]);
  const allergiesOther = typeof h.allergiesOther === "string" ? h.allergiesOther.trim().slice(0, 200) : "";
  const conditions = stringList(h.conditions, [...COMMON_CONDITIONS, "None"]);
  const conditionsOther = typeof h.conditionsOther === "string" ? h.conditionsOther.trim().slice(0, 200) : "";
  const medicine = typeof h.medicine === "string" ? h.medicine.trim().slice(0, 400) : "";

  if (allergies.length) out.allergies = allergies;
  if (allergiesOther) out.allergies_other = allergiesOther;
  if (conditions.length) out.conditions = conditions;
  if (conditionsOther) out.conditions_other = conditionsOther;
  if (medicine) out.regular_medicine = medicine;
  const pregnancyApplies = sex === "female" && age !== null && age >= 12 && age <= 55;
  if (pregnancyApplies && (h.pregnant === "yes" || h.pregnant === "no" || h.pregnant === "unsure")) {
    out.pregnant = h.pregnant;
  }
  if (reason) out.reason_for_visit = reason;

  return { health: Object.keys(out).length ? out : null, reason };
}

function validateGuardians(raw: unknown): { ok: true; guardians: ValidGuardian[] } | { ok: false; field: string; error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) {
    return { ok: false, field: "guardians", error: "Add at least one parent or guardian." };
  }
  const guardians: ValidGuardian[] = [];
  for (const g of raw) {
    if (!isObj(g)) return { ok: false, field: "guardians", error: "Check the parent or guardian details." };
    const name = str(g.name, 120);
    if (!name || name.length < 2) return { ok: false, field: "guardianName", error: "Enter the parent or guardian's name." };
    const phone = typeof g.phone === "string" ? normaliseSaPhone(g.phone) : null;
    if (!phone) return { ok: false, field: "guardianPhone", error: "Enter a valid cellphone number for the parent or guardian." };
    const relationship = typeof g.relationship === "string" ? g.relationship.toLowerCase() : "";
    if (!(GUARDIAN_RELATIONSHIPS as readonly string[]).includes(relationship)) {
      return { ok: false, field: "guardianRelationship", error: "Choose mother, father or guardian." };
    }
    let idNumber: string | null = null;
    if (typeof g.idNumber === "string" && g.idNumber.trim()) {
      idNumber = normaliseOtherId(g.idNumber);
      if (!idNumber) return { ok: false, field: "guardianIdNumber", error: "That parent or guardian ID number looks wrong." };
    }
    guardians.push({ name, relationship, phoneE164: phone, idNumber, signsToday: g.signsToday === true });
  }
  // Exactly one signer; default to the first guardian.
  const signerIndex = Math.max(0, guardians.findIndex((g) => g.signsToday));
  guardians.forEach((g, i) => (g.signsToday = i === signerIndex));
  return { ok: true, guardians };
}

export function validateConsentsAndSignature(
  body: Body,
  required: { treatment: boolean; privacy: boolean; account: boolean },
): { ok: true; consents: ValidConsents; signature: string } | { ok: false; field: string; error: string } {
  const c = isObj(body.consents) ? body.consents : {};
  const consents: ValidConsents = {
    treatment: c.treatment === true,
    privacy: c.privacy === true,
    account: c.account === true,
    reminders: c.reminders === true,
  };
  if (required.treatment && !consents.treatment) return { ok: false, field: "treatment", error: "Please agree to the consent to treatment." };
  if (required.privacy && !consents.privacy) return { ok: false, field: "privacy", error: "Please agree to the privacy notice." };
  if (required.account && !consents.account) return { ok: false, field: "account", error: "Please agree to the account terms." };
  const signature = validSignature(body.signature);
  if (!signature) return { ok: false, field: "signature", error: "Please sign with your finger in the box." };
  return { ok: true, consents, signature };
}

export function validateFirstVisit(body: Body, mode: "first" | "child", now: Date = new Date()): CheckInValidation {
  const firstNames = str(body.firstNames, 80);
  const surname = str(body.surname, 80);
  if (!firstNames) return fail("firstNames", "Enter your first names.");
  if (!surname) return fail("surname", "Enter your surname.");
  const fullName = `${firstNames} ${surname}`;
  const preferredName = typeof body.preferredName === "string" && body.preferredName.trim() ? body.preferredName.trim().slice(0, 60) : null;

  const idType = body.idType;
  if (idType !== "sa_id" && idType !== "passport") return fail("idType", "Choose SA ID or passport.");
  if (typeof body.idNumber !== "string" || !body.idNumber.trim()) {
    return fail("idNumber", idType === "sa_id" ? "Enter the SA ID number." : "Enter the passport number.");
  }

  const emergency = isObj(body.emergencyContact) ? body.emergencyContact : {};
  const language =
    typeof body.language === "string" && CHECKIN_LANGUAGES.some((l) => l.code === body.language) ? body.language : "en";

  const detailsBody: Body = {
    fullName,
    phoneE164: body.phone,
    email: typeof body.email === "string" ? body.email : undefined,
    preferredLanguage: language,
    idType,
    idNumber: body.idNumber,
    addressLine: body.addressLine,
    city: body.city,
    postalCode: typeof body.postalCode === "string" ? body.postalCode : undefined,
  };
  if (idType === "passport") {
    detailsBody.passportCountry = body.passportCountry;
    detailsBody.dateOfBirth = body.dateOfBirth;
    detailsBody.sex = body.sex;
    if (body.dateOfBirth === undefined || body.dateOfBirth === "" || body.dateOfBirth === null) {
      return fail("dateOfBirth", "Enter the date of birth.");
    }
    if (!str(body.passportCountry, 60)) return fail("passportCountry", "Choose the country that issued the passport.");
    if (body.sex !== "female" && body.sex !== "male" && body.sex !== "other") return fail("sex", "Choose female, male or other.");
  }
  if (typeof body.phone !== "string" || !normaliseSaPhone(body.phone)) {
    return fail("phone", "Enter a valid cellphone number, e.g. 082 123 4567.");
  }
  if (!str(body.addressLine, 200)) return fail("addressLine", "Enter your home address.");
  if (!str(body.city, 80)) return fail("city", "Enter your city or town.");

  const emergencyGiven = ["name", "phone", "relationship"].some((k) => typeof emergency[k] === "string" && (emergency[k] as string).trim());
  // Children are covered by their parents' details; adults must give an emergency contact.
  const earlyDob =
    idType === "sa_id" ? parseSaId(body.idNumber as string, now).dateOfBirth : typeof body.dateOfBirth === "string" ? body.dateOfBirth : undefined;
  const earlyAge = earlyDob ? ageFromDateOfBirth(earlyDob, now) : null;
  const likelyMinor = mode === "child" || (earlyAge !== null && earlyAge < 18);
  if (emergencyGiven || !likelyMinor) {
    if (!str(emergency.name, 120)) return fail("emergencyName", "Enter an emergency contact's name.");
    if (!str(emergency.relationship, 60)) return fail("emergencyRelationship", "Enter how the emergency contact is related to you.");
    detailsBody.emergencyContactName = emergency.name;
    detailsBody.emergencyContactPhoneE164 = emergency.phone;
    detailsBody.emergencyContactRelationship = emergency.relationship;
    if (typeof emergency.phone !== "string" || !normaliseSaPhone(emergency.phone)) {
      return fail("emergencyPhone", "Enter a valid cellphone number for the emergency contact.");
    }
  }

  const payment = validatePayment(body.payment);
  if (!payment.ok) return fail(payment.field, payment.error);

  const details = validatePatientDetailsPatch(
    detailsBody,
    { id_type: null, id_number: null, date_of_birth: null, sex: null } as Pick<
      PatientRow,
      "id_type" | "id_number" | "date_of_birth" | "sex"
    >,
    now,
  );
  if (!details.ok) return fail(details.field, details.error);

  const patch: UpdatePatientDetailsInput = {
    ...details.patch,
    ...payment.patch,
    preferredName,
    whatsappOptIn: (isObj(body.consents) ? body.consents.reminders === true : false) || undefined,
  };
  if (!patch.dateOfBirth) return fail("idNumber", "We could not read a date of birth from that ID.");
  const age = ageFromDateOfBirth(patch.dateOfBirth, now);
  const isMinor = mode === "child" || (age !== null && age < 18);

  let guardians: ValidGuardian[] = [];
  let signerName = fullName;
  let signerRelationship = "self";
  if (isMinor) {
    const g = validateGuardians(body.guardians);
    if (!g.ok) return fail(g.field, g.error);
    guardians = g.guardians;
    const signer = guardians.find((x) => x.signsToday)!;
    signerName = signer.name;
    signerRelationship = signer.relationship;
  }

  const signed = validateConsentsAndSignature(body, { treatment: true, privacy: true, account: true });
  if (!signed.ok) return fail(signed.field, signed.error);

  const { health, reason } = validateHealth(body.health, patch.sex, age, body.reason);
  const email = typeof patch.email === "string" ? patch.email : null;

  return {
    ok: true,
    value: {
      mode,
      patch,
      fullName,
      firstName: preferredName ?? firstNames.split(/\s+/)[0] ?? firstNames,
      age,
      isMinor,
      guardians,
      signerName,
      signerRelationship,
      signature: signed.signature,
      consents: signed.consents,
      health,
      reason,
      email,
    },
  };
}
