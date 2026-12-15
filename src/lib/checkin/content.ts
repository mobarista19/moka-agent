/**
 * Static content for the QR self check-in flow: option lists and the consent
 * documents. Shared by the public page and the server-side validation.
 */

import type { ConsentDocumentKey } from "../supabase/types";

export const CHECKIN_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "zu", label: "isiZulu" },
  { code: "st", label: "Sesotho" },
  { code: "af", label: "Afrikaans" },
] as const;

/** A small static list of common countries for passport holders. */
export const PASSPORT_COUNTRIES = [
  "Botswana",
  "Democratic Republic of the Congo",
  "Eswatini",
  "Ethiopia",
  "Ghana",
  "India",
  "Kenya",
  "Lesotho",
  "Malawi",
  "Mozambique",
  "Namibia",
  "Nigeria",
  "Pakistan",
  "Rwanda",
  "South Africa",
  "Tanzania",
  "Uganda",
  "United Kingdom",
  "United States",
  "Zambia",
  "Zimbabwe",
  "Other",
] as const;

export const COMMON_ALLERGIES = ["Penicillin", "Sulfa", "Aspirin", "Latex", "Nuts", "Other medicine"] as const;
export const COMMON_CONDITIONS = [
  "Diabetes",
  "Asthma",
  "High blood pressure",
  "Heart disease",
  "HIV",
  "Epilepsy",
  "TB",
] as const;

export const GUARDIAN_RELATIONSHIPS = ["mother", "father", "guardian"] as const;

export interface ConsentDocument {
  key: ConsentDocumentKey;
  /** Bump when the practice replaces the placeholder text, so old signatures stay traceable. */
  version: string;
  title: string;
  required: boolean;
  body: string;
}

const PLACEHOLDER =
  "PLACEHOLDER TEXT FOR THE PRACTICE TO REPLACE. This is not legal wording. Replace it with the practice's own approved document before real patients use it.";

export const CONSENT_DOCUMENTS: readonly ConsentDocument[] = [
  {
    key: "treatment_consent",
    version: "placeholder-2026-12",
    title: "Consent to treatment",
    required: true,
    body: `${PLACEHOLDER}\n\nI agree that the doctors and nurses at this practice may examine and treat me (or my child), and I understand I can ask questions or refuse any treatment.`,
  },
  {
    key: "privacy_popia",
    version: "placeholder-2026-12",
    title: "How we use your information (POPIA)",
    required: true,
    body: `${PLACEHOLDER}\n\nThe practice keeps the details you give us to treat you, bill you and meet its legal duties under POPIA. Your health information is seen only by clinicians. You can ask to see or correct your information.`,
  },
  {
    key: "account_responsibility",
    version: "placeholder-2026-12",
    title: "I pay what medical aid doesn't cover",
    required: true,
    body: `${PLACEHOLDER}\n\nI understand I am responsible for the practice's account, including any amount my medical aid does not pay.`,
  },
  {
    key: "reminders_optin",
    version: "placeholder-2026-12",
    title: "Reminders by WhatsApp and email",
    required: false,
    body: `${PLACEHOLDER}\n\nThe practice may send me appointment reminders and a copy of my invoices by WhatsApp and email. Reminders never include clinical details.`,
  },
];

export function consentDocument(key: ConsentDocumentKey): ConsentDocument {
  return CONSENT_DOCUMENTS.find((d) => d.key === key)!;
}

/** Re-sign the POPIA notice when the last signature is older than this. */
export const PRIVACY_CONSENT_MAX_AGE_MONTHS = 12;
