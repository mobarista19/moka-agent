/**
 * Validation for patient-detail edits (PATCH /api/patients/[id]).
 *
 * Pure and PII-safe: error messages never echo the submitted value.
 * undefined keeps the stored value, "" / null clears it.
 */

import type { UpdatePatientDetailsInput } from "../repo/types";
import type { PatientRow } from "../supabase/types";
import { normaliseSaPhone, parseSaId } from "./sa-id";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PAYMENT_TYPES = ["cash", "medical_aid", "unknown"] as const;
const INVOICE_CHANNELS = ["whatsapp", "email", "both"] as const;
const SEXES = ["female", "male", "other"] as const;
const ID_TYPES = ["sa_id", "passport"] as const;

export type PatientDetailsSection = "contact" | "identity" | "address" | "emergency" | "billing";

export type ValidatedPatientPatch =
  | { ok: true; patch: UpdatePatientDetailsInput; sections: PatientDetailsSection[] }
  | { ok: false; error: string; field: string };

type Existing = Pick<PatientRow, "id_type" | "id_number" | "date_of_birth" | "sex">;

function fail(field: string, error: string): ValidatedPatientPatch {
  return { ok: false, field, error };
}

/** Returns undefined (absent), null (cleared) or the trimmed string; false when not a string. */
function textField(value: unknown, max: number): string | null | undefined | false {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return false;
  const t = value.trim();
  if (t.length > max) return false;
  return t || null;
}

function isRealPastDate(value: string, now: Date): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return false;
  return date.getTime() <= now.getTime() && y >= 1900;
}

export function validatePatientDetailsPatch(
  body: Record<string, unknown>,
  existing: Existing,
  now: Date = new Date(),
): ValidatedPatientPatch {
  const patch: UpdatePatientDetailsInput = {};
  const sections = new Set<PatientDetailsSection>();

  // ---- Contact
  if (body.fullName !== undefined) {
    const v = textField(body.fullName, 120);
    if (!v) return fail("fullName", "Enter the patient's full name.");
    patch.fullName = v;
    sections.add("contact");
  }
  if (body.phoneE164 !== undefined) {
    const phone = typeof body.phoneE164 === "string" ? normaliseSaPhone(body.phoneE164) : null;
    if (!phone) return fail("phoneE164", "Enter a valid cellphone number, e.g. 082 123 4567.");
    patch.phoneE164 = phone;
    sections.add("contact");
  }
  if (body.email !== undefined) {
    const v = textField(body.email, 200);
    if (v === false || (v !== null && v !== undefined && !EMAIL_RE.test(v))) {
      return fail("email", "That email address looks wrong.");
    }
    patch.email = v ?? null;
    sections.add("contact");
  }
  if (body.preferredLanguage !== undefined) {
    if (typeof body.preferredLanguage !== "string" || !/^[a-z]{2,3}$/.test(body.preferredLanguage)) {
      return fail("preferredLanguage", "Choose a language from the list.");
    }
    patch.preferredLanguage = body.preferredLanguage;
    sections.add("contact");
  }
  if (body.preferredInvoiceChannel !== undefined) {
    if (!(INVOICE_CHANNELS as readonly unknown[]).includes(body.preferredInvoiceChannel)) {
      return fail("preferredInvoiceChannel", "Choose WhatsApp, email or both.");
    }
    patch.preferredInvoiceChannel = body.preferredInvoiceChannel as UpdatePatientDetailsInput["preferredInvoiceChannel"];
    sections.add("contact");
  }

  // ---- Identity
  const typeGiven = body.idType !== undefined;
  const numberGiven = body.idNumber !== undefined;
  if (typeGiven || numberGiven || body.passportCountry !== undefined || body.dateOfBirth !== undefined || body.sex !== undefined) {
    sections.add("identity");
  }

  let idType: "sa_id" | "passport" | null = existing.id_type ?? null;
  if (typeGiven) {
    if (body.idType !== null && !(ID_TYPES as readonly unknown[]).includes(body.idType)) {
      return fail("idType", "Choose SA ID or passport.");
    }
    const next = (body.idType ?? null) as "sa_id" | "passport" | null;
    // Switching type drops the old number (and country) unless a new number comes with it.
    if (next !== idType && !numberGiven) {
      patch.idNumber = null;
      patch.passportCountry = null;
    }
    if (next === null) {
      patch.idNumber = null;
      patch.passportCountry = null;
    }
    patch.idType = next;
    idType = next;
  }

  let derivedDob: string | undefined;
  let derivedSex: UpdatePatientDetailsInput["sex"];
  if (numberGiven) {
    const raw = textField(body.idNumber, 30);
    if (raw === false) return fail("idNumber", "That ID number looks wrong.");
    if (raw === null || raw === undefined) {
      patch.idNumber = null;
    } else {
      if (!idType) return fail("idNumber", "Choose SA ID or passport first.");
      if (idType === "sa_id") {
        const parsed = parseSaId(raw, now);
        if (!parsed.valid) return fail("idNumber", parsed.reason ?? "That SA ID number is not valid.");
        patch.idNumber = raw.replace(/[\s-]/g, "");
        derivedDob = parsed.dateOfBirth;
        derivedSex = parsed.sex;
        patch.passportCountry = null;
      } else {
        const passport = raw.replace(/\s/g, "").toUpperCase();
        if (!/^[A-Z0-9]{5,20}$/.test(passport)) {
          return fail("idNumber", "A passport number is 5 to 20 letters and digits.");
        }
        patch.idNumber = passport;
      }
    }
    patch.idType = idType;
  }

  if (body.passportCountry !== undefined) {
    const v = textField(body.passportCountry, 60);
    if (v === false || (v !== null && v !== undefined && v.length < 2)) {
      return fail("passportCountry", "Enter the issuing country.");
    }
    patch.passportCountry = v ?? null;
  }

  if (body.dateOfBirth !== undefined) {
    const v = textField(body.dateOfBirth, 10);
    if (v === false || (v !== null && v !== undefined && !isRealPastDate(v, now))) {
      return fail("dateOfBirth", "Enter a real date of birth (YYYY-MM-DD) that is not in the future.");
    }
    patch.dateOfBirth = v ?? null;
  } else if (derivedDob) {
    patch.dateOfBirth = derivedDob;
  }

  if (body.sex !== undefined) {
    if (body.sex !== null && !(SEXES as readonly unknown[]).includes(body.sex)) {
      return fail("sex", "Choose female, male or other.");
    }
    patch.sex = (body.sex ?? null) as UpdatePatientDetailsInput["sex"];
  } else if (derivedSex) {
    patch.sex = derivedSex;
  }

  // ---- Address
  for (const [field, max, key] of [
    ["addressLine", 200, "addressLine"],
    ["city", 80, "city"],
  ] as const) {
    if (body[field] !== undefined) {
      const v = textField(body[field], max);
      if (v === false) return fail(field, "That is too long.");
      patch[key] = v ?? null;
      sections.add("address");
    }
  }
  if (body.postalCode !== undefined) {
    const v = textField(body.postalCode, 10);
    if (v === false || (v !== null && v !== undefined && !/^[A-Za-z0-9 -]{3,10}$/.test(v))) {
      return fail("postalCode", "Enter a postal code, e.g. 0299.");
    }
    patch.postalCode = v ?? null;
    sections.add("address");
  }

  // ---- Emergency contact
  if (body.emergencyContactName !== undefined) {
    const v = textField(body.emergencyContactName, 120);
    if (v === false) return fail("emergencyContactName", "That name is too long.");
    patch.emergencyContactName = v ?? null;
    sections.add("emergency");
  }
  if (body.emergencyContactPhoneE164 !== undefined) {
    const raw = textField(body.emergencyContactPhoneE164, 30);
    if (raw === false) return fail("emergencyContactPhoneE164", "Enter a valid cellphone number.");
    if (raw === null || raw === undefined) {
      patch.emergencyContactPhoneE164 = null;
    } else {
      const phone = normaliseSaPhone(raw);
      if (!phone) return fail("emergencyContactPhoneE164", "Enter a valid cellphone number, e.g. 082 123 4567.");
      patch.emergencyContactPhoneE164 = phone;
    }
    sections.add("emergency");
  }
  if (body.emergencyContactRelationship !== undefined) {
    const v = textField(body.emergencyContactRelationship, 60);
    if (v === false) return fail("emergencyContactRelationship", "That is too long.");
    patch.emergencyContactRelationship = v ?? null;
    sections.add("emergency");
  }

  // ---- Billing
  if (body.paymentType !== undefined) {
    if (!(PAYMENT_TYPES as readonly unknown[]).includes(body.paymentType)) {
      return fail("paymentType", "Choose cash or medical aid.");
    }
    patch.paymentType = body.paymentType as UpdatePatientDetailsInput["paymentType"];
    sections.add("billing");
  }
  if (body.medicalAidScheme !== undefined) {
    const v = textField(body.medicalAidScheme, 80);
    if (v === false) return fail("medicalAidScheme", "That scheme name is too long.");
    patch.medicalAidScheme = v ?? null;
    sections.add("billing");
  }

  if (Object.keys(patch).length === 0) return fail("", "Nothing to update.");
  return { ok: true, patch, sections: [...sections] };
}
