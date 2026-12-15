/**
 * Practice-type presets. Choosing one fills in a sensible first-visit form: the
 * Moka blocks that fit, the practice's own starter blocks and the documents to
 * sign. Moka maintains these templates; once applied, the practice owns the
 * blocks and documents it was given and can change every one of them.
 *
 * All document wording is placeholder text for the practice to replace.
 */

import type { PracticeType } from "../supabase/types";
import { MOKA_BLOCK_IDS, MOKA_BLOCKS, type MokaBlockId } from "./blocks";
import type { AskWhen, FormBlockEntry, FormDefinition } from "./form";
import type { Question } from "./questions";

export interface PresetBlockTemplate {
  /** Stable name used to point at this block from the template form. */
  ref: string;
  title: string;
  description: string | null;
  questions: Question[];
}

export interface PresetDocumentTemplate {
  key: string;
  title: string;
  body: string;
  requiresSignature: boolean;
  shareWithAssistant: boolean;
}

interface PresetEntry {
  /** A Moka block id, or `practice:<ref>`. */
  ref: string;
  enabled?: boolean;
  when?: AskWhen;
}

export interface PracticePreset {
  type: PracticeType;
  label: string;
  summary: string;
  blocks: PresetBlockTemplate[];
  documents: PresetDocumentTemplate[];
  entries: PresetEntry[];
  /** Documents on the sign step. */
  sign: Array<{ key: string; required: boolean }>;
}

const PLACEHOLDER =
  "PLACEHOLDER TEXT FOR THE PRACTICE TO REPLACE. This is not legal wording. Replace it with the practice's own approved document before real patients use it.";

type Q = Partial<Question> & Pick<Question, "id" | "label" | "type">;
const q = (x: Q): Question => ({
  help: "",
  options: [],
  required: false,
  showIf: null,
  saveTo: { kind: "answers" },
  visibility: "clinician",
  ...x,
});

const CLINICAL_SIGN = [
  { key: "treatment_consent", required: true },
  { key: "privacy_popia", required: true },
  { key: "account_responsibility", required: true },
  { key: "reminders_optin", required: false },
];

const MOKA_STANDARD: PresetEntry[] = [
  { ref: "identity" },
  { ref: "contact" },
  { ref: "emergency" },
  { ref: "guardians" },
  { ref: "medical_aid" },
  { ref: "health" },
];

const GP: PracticePreset = {
  type: "gp",
  label: "GP",
  summary: "The standard doctor's-rooms check-in: identity, contact, medical aid, health history and consents.",
  blocks: [],
  documents: [],
  entries: [...MOKA_STANDARD, { ref: "privacy" }],
  sign: CLINICAL_SIGN,
};

const DENTIST: PracticePreset = {
  type: "dentist",
  label: "Dentist",
  summary: "The standard check-in plus a short dental history.",
  blocks: [
    {
      ref: "dental_history",
      title: "Your teeth",
      description: "Only your dentist sees this.",
      questions: [
        q({ id: "dental_last_visit", label: "When did you last see a dentist?", type: "pick_one", options: ["In the last 6 months", "6 to 12 months ago", "More than a year ago", "Never"] }),
        q({ id: "dental_pain", label: "Do you have tooth pain or swelling right now?", type: "yes_no" }),
        q({ id: "dental_pain_where", label: "Where does it hurt?", type: "short_text", showIf: { kind: "answer", questionId: "dental_pain", equals: "yes" } }),
        q({ id: "dental_bleeding", label: "Do your gums bleed when you brush?", type: "yes_no" }),
        q({ id: "dental_anxious", label: "Do dental visits make you anxious?", type: "yes_no", help: "It helps us look after you better." }),
      ],
    },
  ],
  documents: [],
  entries: [...MOKA_STANDARD, { ref: "practice:dental_history" }, { ref: "privacy" }],
  sign: CLINICAL_SIGN,
};

const PHYSIO: PracticePreset = {
  type: "physio",
  label: "Physiotherapist",
  summary: "The standard check-in plus what hurts, for how long, and who referred you.",
  blocks: [
    {
      ref: "pain_and_injury",
      title: "Your pain or injury",
      description: "Only your physiotherapist sees this.",
      questions: [
        q({ id: "physio_area", label: "Where is the problem?", type: "pick_many", options: ["Neck", "Shoulder", "Back", "Hip", "Knee", "Ankle or foot", "Arm or hand", "Other"], required: true }),
        q({ id: "physio_duration", label: "How long has it been going on?", type: "pick_one", options: ["Less than a week", "1 to 4 weeks", "1 to 3 months", "More than 3 months"] }),
        q({ id: "physio_referred", label: "Did a doctor send you?", type: "yes_no" }),
        q({ id: "physio_doctor", label: "The doctor's name", type: "short_text", showIf: { kind: "answer", questionId: "physio_referred", equals: "yes" } }),
        q({ id: "physio_injury", label: "Was it an injury at work or in a car accident?", type: "yes_no", help: "This changes who pays the account." }),
      ],
    },
  ],
  documents: [],
  entries: [...MOKA_STANDARD, { ref: "practice:pain_and_injury" }, { ref: "privacy" }],
  sign: CLINICAL_SIGN,
};

const THERAPIST: PracticePreset = {
  type: "therapist",
  label: "Psychologist / therapist",
  summary: "Family background, what brings you here, and a therapy agreement. No medical health history.",
  blocks: [
    {
      ref: "about_you",
      title: "About you & your family",
      description: "Only your therapist sees this.",
      questions: [
        q({ id: "about_relationship", label: "Relationship status", type: "pick_one", options: ["Single", "In a relationship", "Married", "Divorced", "Widowed"] }),
        q({ id: "about_children", label: "Children", type: "number", help: "How many?" }),
        q({ id: "about_occupation", label: "Occupation", type: "short_text" }),
        q({ id: "about_mother", label: "Mother's name", type: "short_text" }),
        q({ id: "about_mother_status", label: "Is your mother living?", type: "pick_one", options: ["Living", "Passed away"] }),
        q({ id: "about_father", label: "Father's name", type: "short_text" }),
        q({ id: "about_father_status", label: "Is your father living?", type: "pick_one", options: ["Living", "Passed away"] }),
      ],
    },
    {
      ref: "what_brings_you",
      title: "What brings you here",
      description: "Only your therapist sees this. In crisis right now? Call the SADAG helpline on 0800 567 567, any time.",
      questions: [
        q({ id: "brings_reason", label: "In your own words, what brings you here?", type: "long_text" }),
        q({ id: "brings_referrer", label: "Who referred you?", type: "pick_one", options: ["Myself", "My GP", "Other"] }),
        q({ id: "brings_gp", label: "GP's name", type: "short_text", showIf: { kind: "answer", questionId: "brings_referrer", equals: "My GP" } }),
        q({ id: "brings_before", label: "Seen a therapist before?", type: "yes_no" }),
        q({ id: "brings_medicine", label: "Medicine you take", type: "short_text" }),
      ],
    },
    {
      ref: "therapy_agreement",
      title: "Therapy agreement",
      description: "Confidentiality, fees and cancellation. You sign once at the end.",
      questions: [
        q({ id: "agree_consent", label: "I agree to the informed consent for therapy", type: "agree_document", documentKey: "therapy_consent", required: true }),
        q({ id: "agree_fees", label: "I agree to the session fees", type: "agree_document", documentKey: "session_fees", required: true }),
        q({ id: "agree_cancel", label: "I agree to the cancellation policy", type: "agree_document", documentKey: "cancellation_policy", required: true }),
        q({ id: "agree_online", label: "Online sessions are OK for me", type: "agree_document", documentKey: "online_sessions", required: false }),
      ],
    },
  ],
  documents: [
    {
      key: "therapy_consent",
      title: "Informed consent for therapy",
      body: `${PLACEHOLDER}\n\nWhat you say stays private, except when someone's safety is at risk or a court orders it. You can stop therapy at any time.`,
      requiresSignature: true,
      shareWithAssistant: false,
    },
    {
      key: "session_fees",
      title: "Session fees",
      body: `${PLACEHOLDER}\n\nSessions are 50 minutes and cost R [FEE] each. Payment is due at the end of each session.`,
      requiresSignature: true,
      shareWithAssistant: true,
    },
    {
      key: "cancellation_policy",
      title: "Cancellation policy",
      body: `${PLACEHOLDER}\n\nPlease cancel at least 24 hours before your session. Sessions cancelled later, or missed, are charged in full.`,
      requiresSignature: true,
      shareWithAssistant: true,
    },
    {
      key: "online_sessions",
      title: "Online sessions",
      body: `${PLACEHOLDER}\n\nSessions can take place online if you and your therapist agree. You are responsible for being somewhere private.`,
      requiresSignature: true,
      shareWithAssistant: true,
    },
  ],
  entries: [
    { ref: "identity" },
    { ref: "contact" },
    { ref: "emergency" },
    { ref: "guardians" },
    { ref: "medical_aid" },
    { ref: "health", enabled: false },
    { ref: "practice:about_you" },
    { ref: "practice:what_brings_you" },
    { ref: "practice:therapy_agreement" },
    { ref: "privacy" },
  ],
  sign: [
    { key: "privacy_popia", required: true },
    { key: "reminders_optin", required: false },
  ],
};

export const PRACTICE_PRESETS: Readonly<Record<PracticeType, PracticePreset>> = {
  gp: GP,
  therapist: THERAPIST,
  dentist: DENTIST,
  physio: PHYSIO,
};

export const PRACTICE_TYPES = Object.keys(PRACTICE_PRESETS) as PracticeType[];

export function isPracticeType(v: unknown): v is PracticeType {
  return typeof v === "string" && v in PRACTICE_PRESETS;
}

/** The preset that suits a clinic's specialty. */
export function presetForSpecialty(specialty: string): PracticeType {
  return specialty === "dental" ? "dentist" : specialty === "physio" ? "physio" : "gp";
}

/**
 * Builds the first-visit definition for a preset. `blockIds` maps each template
 * block ref to the id of the practice block created for it.
 */
export function presetDefinition(preset: PracticePreset, blockIds: Readonly<Record<string, string>>): FormDefinition {
  const blocks: FormBlockEntry[] = [];
  for (const e of preset.entries) {
    const when = e.when ?? "first_visit";
    if (e.ref.startsWith("practice:")) {
      const id = blockIds[e.ref.slice("practice:".length)];
      if (id) blocks.push({ blockId: id, source: "practice", enabled: e.enabled !== false, when });
    } else if ((MOKA_BLOCK_IDS as readonly string[]).includes(e.ref)) {
      const id = e.ref as MokaBlockId;
      blocks.push({ blockId: id, source: "moka", enabled: e.enabled !== false, when, acknowledgedVersion: MOKA_BLOCKS[id].version });
    }
  }
  // Every block the preset did not mention (a switched-off Moka block) stays available to switch on.
  for (const id of MOKA_BLOCK_IDS) {
    if (!blocks.some((b) => b.blockId === id)) {
      blocks.push({ blockId: id, source: "moka", enabled: false, when: "first_visit", acknowledgedVersion: MOKA_BLOCKS[id].version });
    }
  }
  const signKeys = new Set(preset.sign.map((s) => s.key));
  return {
    blocks,
    documents: [
      ...preset.sign.map((s) => ({ key: s.key, enabled: true, required: s.required })),
      ...["treatment_consent", "account_responsibility", "reminders_optin"]
        .filter((k) => !signKeys.has(k))
        .map((k) => ({ key: k, enabled: false, required: k !== "reminders_optin" })),
    ],
  };
}
