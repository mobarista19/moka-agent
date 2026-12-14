/**
 * The agent's "brain" reads one inbound WhatsApp message and decides what the
 * patient wants. It never books, never sends and never sees the safety paths:
 * emergencies, medicine requests and "I want a person" are handled by the
 * deterministic rules in safety.ts BEFORE any brain is asked.
 *
 * Two brains share this interface:
 *   - RulesBrain: deterministic keywords. Used in the sandbox, in tests, and
 *     whenever the language model is not configured, slow or failing.
 *   - AnthropicBrain (anthropic-brain.ts): a language model that understands
 *     free-form English, Setswana and code-switching, and writes warm replies.
 */

import type { BookingMode } from "../safety";
import type { PracticeFacts } from "./practice-info";
import type { AgentState } from "./state";

export type AgentIntent =
  | "book"
  | "choose_slot"
  | "give_name"
  | "reschedule_or_cancel"
  | "practice_question"
  | "greeting"
  | "thanks"
  | "other";

export type TimeOfDay = "morning" | "afternoon";

export interface BrainDecision {
  intent: AgentIntent;
  /** 1-based number of an offered slot, when the patient picked one. */
  slotNumber: number | null;
  /** Name to book under, only when the patient clearly gave one. */
  patientName: string | null;
  /** Day the patient asked for, YYYY-MM-DD in South African time. */
  preferredDate: string | null;
  timeOfDay: TimeOfDay | null;
  /** True when the patient asked something the practice facts cannot answer. */
  needsStaff: boolean;
  /**
   * A short conversational reply for greetings, thanks, practice questions and
   * anything else. Ignored for booking steps, whose wording is built from live
   * availability so a time is never invented. Null means "use the default".
   */
  reply: string | null;
}

export interface BrainInput {
  text: string;
  language: "en" | "tn" | "mixed";
  state: AgentState;
  /** Labels of the slots offered last turn, e.g. "Tue 16 Dec, 09:00". */
  offeredLabels: string[];
  facts: PracticeFacts;
  bookingMode: BookingMode;
  /** Today in South African time, e.g. "Mon 15 Dec 2026". */
  todayLabel: string;
  /** Today in South African time as YYYY-MM-DD. */
  todayIso: string;
}

export interface AgentBrain {
  readonly name: string;
  decide(input: BrainInput): Promise<BrainDecision>;
}

export function emptyDecision(intent: AgentIntent): BrainDecision {
  return {
    intent,
    slotNumber: null,
    patientName: null,
    preferredDate: null,
    timeOfDay: null,
    needsStaff: false,
    reply: null,
  };
}

// ---------------------------------------------------------------------------
// Helpers shared by both brains
// ---------------------------------------------------------------------------

const NAME_RE = /^[\p{L}][\p{L}'’.\- ]{1,58}[\p{L}.]$/u;
const NOT_A_NAME =
  /\b(yes|no|ok|okay|sure|please|thanks|thank|book|appointment|tomorrow|today|morning|afternoon|first|second|time|slot|hello|hi|dumela|ee|nnyaa|human|cancel|reschedule)\b/i;

/** A plausible person's name: letters only, 2-60 characters, at most 5 words. */
export function cleanPatientName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (!NAME_RE.test(name)) return null;
  if (name.split(" ").length > 5) return null;
  if (NOT_A_NAME.test(name)) return null;
  return name;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanIsoDate(raw: string | null | undefined): string | null {
  if (!raw || !ISO_DATE_RE.test(raw)) return null;
  const t = Date.parse(`${raw}T12:00:00Z`);
  return Number.isNaN(t) ? null : raw;
}

// ---------------------------------------------------------------------------
// RulesBrain: deterministic fallback
// ---------------------------------------------------------------------------

const WEEKDAYS: Array<{ re: RegExp; weekday: number }> = [
  { re: /\b(sun|sunday|latshipi)\b/i, weekday: 0 },
  { re: /\b(mon|monday|mosupologo)\b/i, weekday: 1 },
  { re: /\b(tue|tues|tuesday|labobedi)\b/i, weekday: 2 },
  { re: /\b(wed|wednesday|laboraro)\b/i, weekday: 3 },
  { re: /\b(thu|thur|thurs|thursday|labone)\b/i, weekday: 4 },
  { re: /\b(fri|friday|labotlhano)\b/i, weekday: 5 },
  { re: /\b(sat|saturday|lamatlhatso)\b/i, weekday: 6 },
];

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekdayOfIso(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}

export function parsePreferredDate(text: string, todayIso: string): string | null {
  if (/\b(today|gompieno)\b/i.test(text)) return todayIso;
  if (/\b(tomorrow|tmrw|tmr|ka moso)\b/i.test(text)) return addDaysIso(todayIso, 1);
  for (const { re, weekday } of WEEKDAYS) {
    if (re.test(text)) {
      const diff = (weekday - weekdayOfIso(todayIso) + 7) % 7 || 7;
      return addDaysIso(todayIso, diff);
    }
  }
  return null;
}

export function parseTimeOfDay(text: string): TimeOfDay | null {
  if (/\b(morning|mosong|early|before lunch|\d{1,2}\s?am)\b/i.test(text)) return "morning";
  if (/\b(afternoon|motshegare|after lunch|\d{1,2}\s?pm|later in the day)\b/i.test(text)) return "afternoon";
  return null;
}

const FIRST_RE = /^(?:.*\b)?(1|one|first|1st|nngwe|the first one|first one|option 1)\b/i;
const SECOND_RE = /^(?:.*\b)?(2|two|second|2nd|pedi|bobedi|the second one|second one|option 2|later one)\b/i;
const YES_RE = /^\s*(yes|yebo|ee|ok|okay|sure|please|that works|perfect|great|fine)\b/i;

/** Which offered slot did the patient pick? 1-based, or null. */
export function parseSlotChoice(text: string, offeredLabels: readonly string[]): number | null {
  if (offeredLabels.length === 0) return null;
  const t = text.trim();
  // An exact time such as "9:30", "09:30" or "the 14:00".
  const time = /\b([01]?\d|2[0-3])[:h.]([0-5]\d)\b/.exec(t);
  if (time) {
    const hhmm = `${time[1]!.padStart(2, "0")}:${time[2]}`;
    const idx = offeredLabels.findIndex((l) => l.endsWith(hhmm));
    if (idx >= 0) return idx + 1;
  }
  if (SECOND_RE.test(t) && offeredLabels.length >= 2) return 2;
  if (FIRST_RE.test(t)) return 1;
  // A weekday that matches exactly one offered slot.
  for (const { re } of WEEKDAYS) {
    if (re.test(t)) {
      const hits = offeredLabels
        .map((l, i) => ({ l, i }))
        .filter(({ l }) => re.test(l.split(" ")[0] ?? ""));
      if (hits.length === 1) return hits[0]!.i + 1;
    }
  }
  if (YES_RE.test(t) && offeredLabels.length === 1) return 1;
  return null;
}

const NAME_INTRO_RE =
  /\b(?:my name is|my name's|name is|i am|i'm|im|it's|its|this is|leina la me ke|ke nna)\s+([\p{L}][\p{L}'’.\- ]{1,58})/iu;

export function parseNameFromText(text: string, awaitingName: boolean): string | null {
  const intro = NAME_INTRO_RE.exec(text);
  if (intro) {
    // Stop at the first punctuation that ends the name.
    const candidate = intro[1]!.split(/[,.!?;]| and | please/i)[0] ?? "";
    const cleaned = cleanPatientName(candidate);
    if (cleaned) return cleaned;
  }
  if (awaitingName) return cleanPatientName(text.replace(/[.!]+$/, ""));
  return null;
}

const BOOK_RE =
  /\b(book|booking|appointment|appt|slot|see (the|a) (doctor|dentist|vet|physio)|come in|available|availability|opening|nako|ke kopa go bona)\b/i;
const RESCHEDULE_RE = /\b(reschedule|re-schedule|move my|change my|postpone|cancel|can't make|cannot make|won't make)\b/i;
const QUESTION_RE =
  /\b(open|close|closing|hours|time do you|when are you|where|address|located|location|directions|parking|price|cost|fee|fees|how much|medical aid|pay|payment|card|cash|services|do you (do|offer|treat|see))\b/i;
const GREETING_RE = /^\s*(hi|hello|hey|good (morning|afternoon|evening)|dumela|dumelang|howzit|sawubona|molo)\b/i;
const THANKS_RE = /\b(thanks|thank you|thank u|cheers|ke a leboga|re a leboga|ngiyabonga)\b/i;
const ANSWERABLE_RE = /\b(open|close|closing|hours|time do you|when are you|services|do you (do|offer)|price|cost|fee|fees|how much|book online|website|link)\b/i;

export class RulesBrain implements AgentBrain {
  readonly name = "rules";

  async decide(input: BrainInput): Promise<BrainDecision> {
    const { text, state, offeredLabels, todayIso } = input;

    if (RESCHEDULE_RE.test(text)) return emptyDecision("reschedule_or_cancel");

    if (state.stage === "awaiting_slot_choice") {
      const slotNumber = parseSlotChoice(text, offeredLabels);
      if (slotNumber !== null) {
        return {
          ...emptyDecision("choose_slot"),
          slotNumber,
          patientName: parseNameFromText(text, false),
        };
      }
    }

    if (state.stage === "awaiting_name") {
      const name = parseNameFromText(text, true);
      if (name) return { ...emptyDecision("give_name"), patientName: name };
    }

    const preferredDate = parsePreferredDate(text, todayIso);
    const timeOfDay = parseTimeOfDay(text);

    if (BOOK_RE.test(text) || (state.stage === "awaiting_slot_choice" && (preferredDate || timeOfDay))) {
      return {
        ...emptyDecision("book"),
        preferredDate,
        timeOfDay,
        patientName: parseNameFromText(text, false),
      };
    }

    if (QUESTION_RE.test(text)) {
      return { ...emptyDecision("practice_question"), needsStaff: !ANSWERABLE_RE.test(text) };
    }
    if (THANKS_RE.test(text)) return emptyDecision("thanks");
    if (GREETING_RE.test(text)) return emptyDecision("greeting");
    return emptyDecision("other");
  }
}
