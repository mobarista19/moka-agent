/**
 * Safety rules for Moka's receptionist channels (voice + WhatsApp).
 *
 * Moka is an ADMIN assistant. It never diagnoses, never reassures medically and
 * never promises medicines. These helpers are deterministic (no LLM) so the
 * safety-critical paths are testable and cannot be talked out of their job.
 *
 * ALL WORDING HERE IS SANDBOX WORDING. Before any real caller (Gate B) the
 * clinic's clinical lead must approve the exact emergency / after-hours text.
 *
 * Twilio cannot dial 10177, 112 or 082 911, so Moka's only possible action is
 * to tell the caller to hang up and dial the emergency number themselves.
 */

import { formatSastLabel } from "./timezone";

export type Specialty = "dental" | "gp" | "vet" | "physio";
export type BookingMode = "direct_booking" | "callback_queue";

export const EMERGENCY_NUMBERS = {
  ambulance: "10177",
  generalEmergency: "112",
  netcare911: "082 911",
} as const;

// ---------------------------------------------------------------------------
// Text normalisation
// ---------------------------------------------------------------------------

function normalise(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’´`]/g, "'")
    .replace(/\bcan\s*not\b/g, "cannot")
    .replace(/\bcant\b/g, "can't")
    .replace(/\bdont\b/g, "don't")
    .replace(/\bwont\b/g, "won't")
    .replace(/\bdoesnt\b/g, "doesn't")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Emergency detection
// ---------------------------------------------------------------------------

export type EmergencyCategory =
  | "chest_pain"
  | "breathing_difficulty"
  | "heavy_bleeding"
  | "stroke_signs"
  | "fainting"
  | "severe_allergic_reaction"
  | "suicidal_crisis"
  | "infant_high_fever"
  | "airway_swelling";

interface EmergencyRule {
  category: EmergencyCategory;
  /** Any one match triggers the category. */
  patterns: RegExp[];
}

const EMERGENCY_RULES: EmergencyRule[] = [
  {
    category: "chest_pain",
    patterns: [
      /\bchest (pain|pains|tightness|pressure|is tight|feels tight|hurts|heaviness)\b/,
      /\b(pain|pressure|tightness|crushing) (in|on|across) (my |the |his |her )?chest\b/,
      /\bheart attack\b/,
      /\bcrushing (pain|feeling)\b/,
    ],
  },
  {
    category: "breathing_difficulty",
    patterns: [
      /\b(can't|cannot|unable to|struggling to|struggle to|hard to|difficult to|trouble|difficulty|problems?) (breathe|breathing)\b/,
      /\b(not|n't) (able to )?breath(e|ing)\b/,
      /\bshort(ness)? of breath\b/,
      /\bgasping\b/,
      /\bstopped breathing\b/,
      /\bturning blue\b/,
    ],
  },
  {
    category: "heavy_bleeding",
    patterns: [
      /\b(bleeding|bleed|blood) (heavily|badly|a lot|profusely|everywhere|won't stop|will not stop|is not stopping|isn't stopping|not stopping|doesn't stop)\b/,
      /\b(heavy|severe|uncontrolled|serious|massive) (bleeding|blood loss|haemorrhage|hemorrhage)\b/,
      /\bwon't stop bleeding\b/,
      /\bcan't stop (the )?bleeding\b/,
      /\b(lost|losing) a lot of blood\b/,
      /\bsoaking through\b/,
      /\bcoughing (up )?blood\b/,
      /\bvomiting blood\b/,
    ],
  },
  {
    category: "stroke_signs",
    patterns: [
      /\bstroke\b/,
      /\b(face|mouth) (is )?(drooping|droopy|dropping|drooped|sagging)\b/,
      /\bdrooping (face|mouth)\b/,
      /\bslurred (speech|words)\b/,
      /\b(can't|cannot|unable to) (speak|talk) (properly|clearly)\b/,
      /\bsudden(ly)? (weakness|numbness|confusion|loss of vision|can't see)\b/,
      /\b(arm|leg|one side) (is )?(weak|numb|limp|paralysed|paralyzed)\b/,
    ],
  },
  {
    category: "fainting",
    patterns: [
      /\b(faint|fainted|fainting|passed out|passing out|blacked out|black out|collapsed|collapse|unconscious|unresponsive|not responding|won't wake up|can't wake)\b/,
      /\bwon't wake\b/,
      /\bseizure\b|\bconvulsing\b|\bhaving a fit\b/,
    ],
  },
  {
    category: "severe_allergic_reaction",
    patterns: [
      /\banaphyla/,
      /\bsevere allergic\b/,
      /\ballergic reaction\b.*\b(throat|swelling|swollen|breath|tongue|face|lips|hives)\b/,
      /\b(throat|tongue|lips) (is )?(closing|swelling|swollen)\b/,
      /\b(swollen|swelling) (tongue|lips|throat)\b/,
      /\bthroat (closing|closed|tight|swelling)\b/,
    ],
  },
  {
    category: "suicidal_crisis",
    patterns: [
      /\bsuicid/,
      /\bkill (myself|my self)\b/,
      /\bend (my|it all|my own) life\b/,
      /\bwant(s)? to die\b/,
      /\bwanna die\b/,
      /\bdon't want to (live|be alive|be here)\b/,
      /\b(better|rather) (off )?dead\b/,
      /\bhurt myself\b|\bharm myself\b/,
      /\bself harm\b/,
      /\boverdos(e|ed|ing)\b/,
    ],
  },
  {
    category: "airway_swelling",
    patterns: [
      // Severe facial/neck/jaw swelling that threatens the airway (dental abscess, etc.)
      /\b(swelling|swollen|swell|swells|swelled)\b.{0,40}\b(can't|cannot|unable to|trouble|difficulty|hard to|struggling to)\b.{0,20}\b(swallow|breathe|breathing|open (my )?mouth)\b/,
      /\b(can't|cannot|unable to|trouble|difficulty|hard to|struggling to)\b.{0,20}\b(swallow|breathe|breathing)\b.{0,40}\b(swelling|swollen)\b/,
      /\b(face|neck|jaw|throat|eye|cheek) (is |has )?(swelling|swollen|puffing up)\b.{0,60}\b(fast|quickly|spreading|worse|rapidly)\b/,
      /\b(swelling|swollen)\b.{0,30}\b(spreading|spread) (to|into|down) (my |the )?(neck|throat|eye|chest)\b/,
      /\bdrooling\b.{0,30}\b(can't|cannot) swallow\b/,
    ],
  },
];

const INFANT_RE =
  /\b(baby|infant|newborn|new born|toddler|(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (day|days|week|weeks|month|months) old|weeks old|months old)\b/;
const FEVER_RE =
  /\b(fever|feverish|high temperature|temperature|burning up|very hot|hot to touch|hot to the touch)\b/;

export interface EmergencyResult {
  isEmergency: boolean;
  categories: EmergencyCategory[];
}

/**
 * Detect a possible medical emergency in a caller's words.
 *
 * Deliberately over-sensitive: a false alarm costs the caller one sentence;
 * a missed emergency can cost a life. "No chest pain" will therefore still
 * trigger - the caller can simply say so again, and the referral text never
 * claims anything is wrong.
 *
 * English only in Week 1. Setswana / code-switched phrases need clinician and
 * native-speaker review before Gate B (see handover).
 */
export function detectEmergency(text: string): EmergencyResult {
  const t = normalise(text);
  const categories: EmergencyCategory[] = [];
  if (t.length === 0) return { isEmergency: false, categories };

  for (const rule of EMERGENCY_RULES) {
    if (rule.patterns.some((p) => p.test(t))) categories.push(rule.category);
  }
  if (INFANT_RE.test(t) && FEVER_RE.test(t)) categories.push("infant_high_fever");

  return { isEmergency: categories.length > 0, categories };
}

/**
 * The immediate referral. Never diagnoses, never says "you are having...",
 * never offers to book anything. Used by voice and WhatsApp.
 */
export function buildEmergencyReferralText(): string {
  return (
    "What you describe could be an emergency, and I can't help with emergencies. " +
    `Please hang up and dial ${EMERGENCY_NUMBERS.ambulance} for an ambulance, ` +
    `${EMERGENCY_NUMBERS.generalEmergency} from a cellphone, or Netcare 911 on ${EMERGENCY_NUMBERS.netcare911}, right now. ` +
    "If someone is with you, ask them to help."
  );
}

// ---------------------------------------------------------------------------
// Medication / script requests: staff only, zero promises
// ---------------------------------------------------------------------------

const MEDICATION_PATTERNS: RegExp[] = [
  /\b(prescription|prescriptions|prescribe|prescribed|script|scripts|e-?script|repeat script|repeats?)\b/,
  /\b(refill|re-?fill|top ?up)\b.{0,20}\b(medication|medicine|meds|tablets|pills|script|prescription)\b/,
  /\b(medication|medications|medicine|medicines|meds|tablets|pills|capsules|syrup|inhaler|injection|ointment|cream)\b/,
  /\b(antibiotic|antibiotics|painkiller|painkillers|pain killer|painkillers|sleeping (pill|pills|tablets)|antidepressant|antidepressants|contraceptive|the pill)\b/,
  /\b(schedule|sched) ?(5|6|five|six)\b/,
  /\b(s5|s6)\b/,
  /\b(morphine|codeine|tramadol|oxycodone|methylphenidate|ritalin|concerta|alprazolam|xanax|diazepam|valium|zolpidem|stilnox|lorazepam|temazepam|fentanyl)\b/,
  /\b(dosage|dose)\b/,
];

export interface MedicationResult {
  isMedicationRequest: boolean;
  urgencyFlag: "medication_staff_only" | null;
  requestType: "medication_enquiry" | null;
}

/**
 * Any mention of medicine, scripts or Schedule 5/6 drugs goes to staff.
 * Moka confirms nothing, promises nothing, and never says a script is ready.
 */
export function detectMedicationRequest(text: string): MedicationResult {
  const t = normalise(text);
  const hit = t.length > 0 && MEDICATION_PATTERNS.some((p) => p.test(t));
  return hit
    ? { isMedicationRequest: true, urgencyFlag: "medication_staff_only", requestType: "medication_enquiry" }
    : { isMedicationRequest: false, urgencyFlag: null, requestType: null };
}

export function buildMedicationStaffOnlyText(): string {
  return (
    "I'm not able to help with medicines or prescriptions, and I can't promise anything about them. " +
    "I'll pass your message to the practice team so a staff member can contact you. " +
    "If this is urgent, please phone the practice directly, or call 10177 or 112 in an emergency."
  );
}

// ---------------------------------------------------------------------------
// One entry point for an inbound message
// ---------------------------------------------------------------------------

export type MessageClassification =
  | { kind: "emergency"; categories: EmergencyCategory[]; reply: string }
  | { kind: "medication_staff_only"; urgencyFlag: "medication_staff_only"; requestType: "medication_enquiry"; reply: string }
  | { kind: "routine" };

/** Emergency always wins over medication, which always wins over routine booking. */
export function classifyMessage(text: string): MessageClassification {
  const emergency = detectEmergency(text);
  if (emergency.isEmergency) {
    return { kind: "emergency", categories: emergency.categories, reply: buildEmergencyReferralText() };
  }
  const med = detectMedicationRequest(text);
  if (med.isMedicationRequest) {
    return {
      kind: "medication_staff_only",
      urgencyFlag: "medication_staff_only",
      requestType: "medication_enquiry",
      reply: buildMedicationStaffOnlyText(),
    };
  }
  return { kind: "routine" };
}

// ---------------------------------------------------------------------------
// HPCSA Booklet 20: upfront AI disclosure and human opt-out
// ---------------------------------------------------------------------------

export function buildAiDisclosure(clinicName: string): string {
  return (
    `Hello, you've reached ${clinicName}. I'm Moka, an AI assistant for the practice, not a person. ` +
    "I can take your details for an appointment or a callback, but I can't give medical advice. " +
    "If you'd rather not speak to an AI, just say \"human\" and I'll arrange for a staff member to call you back instead."
  );
}

export function buildHumanOptOutText(options: { withinStaffedHours: boolean; hasDirectTransfer: boolean }): string {
  if (options.withinStaffedHours && options.hasDirectTransfer) {
    return "No problem at all. I'll put you through to a staff member now. Please hold.";
  }
  return (
    "No problem at all. You won't be disadvantaged. " +
    "I'll ask a staff member to call you back as soon as the practice can. " +
    "May I take your name and the best number to reach you?"
  );
}

const HUMAN_REQUEST_RE =
  /\b(human|real person|actual person|a person|someone real|speak (to|with) (a |some)?(person|human|someone|somebody|receptionist|staff)|talk (to|with) (a |some)?(person|human|someone|somebody|receptionist|staff)|no (ai|robot|bot)|not (an? )?(ai|robot|bot)|don't want (to (talk|speak) (to|with) )?(an? )?(ai|robot|bot|machine|computer)|receptionist|operator)\b/;

/** True when the caller declines AI and wants a person. */
export function detectHumanRequest(text: string): boolean {
  return HUMAN_REQUEST_RE.test(normalise(text));
}

// ---------------------------------------------------------------------------
// After-hours honesty + next-day booking prompt
// ---------------------------------------------------------------------------

export interface AfterHoursPromptInput {
  clinicName: string;
  specialty: Specialty;
  bookingMode: BookingMode;
  /** Live open slots (direct_booking only). Offer at most the first two. */
  nextSlots?: Date[];
  /** When the practice next opens (shown for callback_queue / no slots). */
  nextOpening?: Date | null;
}

function carerWord(specialty: Specialty): string {
  switch (specialty) {
    case "gp":
      return "doctor";
    case "dental":
      return "dentist";
    case "vet":
      return "vet";
    case "physio":
      return "physiotherapist";
  }
}

/**
 * After-hours script: (1) honesty that nobody is on call tonight, (2) the
 * emergency numbers, THEN (3) the booking offer. Emergency wording always
 * comes before any booking language.
 */
export function buildAfterHoursPrompt(input: AfterHoursPromptInput): string {
  const { clinicName, specialty, bookingMode } = input;
  const parts: string[] = [
    `${clinicName} is closed right now, and no ${carerWord(specialty)} is on call tonight.`,
    `If this is a medical emergency, please hang up and dial ${EMERGENCY_NUMBERS.ambulance}, ${EMERGENCY_NUMBERS.generalEmergency}, or Netcare 911 on ${EMERGENCY_NUMBERS.netcare911}.`,
  ];

  const slots = (input.nextSlots ?? []).slice(0, 2);
  if (bookingMode === "direct_booking" && slots.length > 0) {
    const labels = slots.map((s) => formatSastLabel(s));
    parts.push(
      labels.length === 1
        ? `For a routine visit I can book you in at ${labels[0]}. Would that suit you?`
        : `For a routine visit I can book you in at ${labels[0]} or ${labels[1]}. Which would you prefer?`,
    );
  } else {
    const opening = input.nextOpening ? ` when the practice opens (${formatSastLabel(input.nextOpening)})` : " when the practice opens";
    parts.push(
      `For a routine visit I can take your details so the team calls you back${opening}. ` +
        "This is a callback request, not a confirmed appointment.",
    );
  }
  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// Zero-PII audit metadata
// ---------------------------------------------------------------------------

export type AuditJson = string | number | boolean | null | AuditJson[] | { [key: string]: AuditJson };

export const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;

// Keys whose VALUES are never kept, whatever they contain. Other "*_name" keys
// (template_name, clinic_name, event_name ...) are labels, not people, and stay.
const PERSON_KEY_PARTS =
  /(full|first|last|sur|middle|caller|patient|guardian|display|member|contact|staff|person|parent|user|kin)_?name/;
const SENSITIVE_KEY =
  /phone|e164|mobile|msisdn|whatsapp_number|email|e_mail|address|street|id_?number|identity|sa_id|passport|medical_?aid|member_?number|(^|_)dob($|_)|birth|transcript|(^|_)notes?($|_)|free_?text|message_?(text|body)|^body$|^text$|symptom|diagnos|condition|medication|medicine|prescription|script_?text|reason_?for_?visit|complaint/;

function isSensitiveKey(rawKey: string): boolean {
  const key = rawKey
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  if (key === "name") return true;
  return PERSON_KEY_PARTS.test(key) || SENSITIVE_KEY.test(key);
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const SA_ID_RE = /(?<!\d)\d{13}(?!\d)/g;
// International: +27 82 123 4567, +27-82-123-4567, +27821234567 (also other countries)
const INTL_PHONE_RE = /\+\s?\d[\d\s().-]{6,16}\d/g;
// Local SA: 082 123 4567, 0821234567, 011-000-0001, (011) 000 0001
const LOCAL_PHONE_RE = /(?<![\d])\(?0\d{2}\)?[\s-]?\d{3}[\s-]?\d{4}(?![\d])/g;
// 27XXXXXXXXX without plus
const BARE_INTL_PHONE_RE = /(?<![\d])27\d{9}(?![\d])/g;

/** Redact personal data patterns inside a free string. UUIDs are preserved. */
export function redactString(input: string): string {
  const uuids: string[] = [];
  let s = input.replace(UUID_RE, (m) => {
    uuids.push(m);
    return `\u0000${uuids.length - 1}\u0000`;
  });
  s = s
    .replace(EMAIL_RE, REDACTED)
    .replace(SA_ID_RE, REDACTED)
    .replace(INTL_PHONE_RE, REDACTED)
    .replace(BARE_INTL_PHONE_RE, REDACTED)
    .replace(LOCAL_PHONE_RE, REDACTED);
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => uuids[Number(i)] ?? "");
}

function sanitizeValue(value: unknown, depth: number): AuditJson {
  if (value === null || value === undefined) return null;
  if (depth > MAX_DEPTH) return REDACTED;
  switch (typeof value) {
    case "string":
      return redactString(value);
    case "number":
      // A bare 13-digit integer could be a SA ID.
      return Number.isInteger(value) && String(Math.abs(value)).length === 13 ? REDACTED : Number.isFinite(value) ? value : null;
    case "boolean":
      return value;
    case "bigint":
      return REDACTED;
    case "object": {
      if (value instanceof Date) return value.toISOString();
      if (Array.isArray(value)) return value.map((v) => sanitizeValue(v, depth + 1));
      const out: { [key: string]: AuditJson } = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = isSensitiveKey(k) ? REDACTED : sanitizeValue(v, depth + 1);
      }
      return out;
    }
    default:
      return REDACTED; // functions, symbols
  }
}

/**
 * Make an object safe to store in `audit_events.metadata_no_pii`.
 * - Keys that carry names, phones, emails, addresses, ID/medical-aid numbers,
 *   transcripts, notes or clinical text have their values replaced.
 * - String values are scanned for emails, phone numbers and 13-digit SA IDs.
 * - UUIDs, enums, counts and timestamps survive, which is all an audit trail needs.
 * Always returns a plain JSON object, never throws on odd input.
 */
export function sanitizeAuditMetadata(metadata: unknown): { [key: string]: AuditJson } {
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  return sanitizeValue(metadata, 0) as { [key: string]: AuditJson };
}
