/**
 * Shared mapping from a patient-details patch to `patients` columns, used by
 * both the sandbox store and the Supabase repository so they behave the same.
 * Only keys present on the patch (not undefined) are returned.
 */

import type { PatientRow } from "../supabase/types";
import type { UpdatePatientDetailsInput } from "./types";

const COLUMN_BY_FIELD: Record<keyof UpdatePatientDetailsInput, keyof PatientRow> = {
  fullName: "full_name",
  phoneE164: "phone_e164",
  email: "email",
  preferredLanguage: "preferred_language",
  preferredInvoiceChannel: "preferred_invoice_channel",
  idType: "id_type",
  idNumber: "id_number",
  passportCountry: "passport_country",
  dateOfBirth: "date_of_birth",
  sex: "sex",
  addressLine: "address_line",
  city: "city",
  postalCode: "postal_code",
  emergencyContactName: "emergency_contact_name",
  emergencyContactPhoneE164: "emergency_contact_phone_e164",
  emergencyContactRelationship: "emergency_contact_relationship",
  paymentType: "payment_type",
  medicalAidScheme: "medical_aid_scheme",
};

export function patientDetailsColumns(patch: UpdatePatientDetailsInput): Partial<PatientRow> {
  const out: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(COLUMN_BY_FIELD)) {
    const value = patch[field as keyof UpdatePatientDetailsInput];
    if (value !== undefined) out[column] = value;
  }
  // Cash patients carry no scheme; an ID number always has a type.
  if (out.payment_type === "cash") out.medical_aid_scheme = null;
  return out as Partial<PatientRow>;
}
