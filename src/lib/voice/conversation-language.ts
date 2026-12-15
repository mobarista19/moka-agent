/** Parse only the administrative facts needed by a voice turn. Never save free text. */
import { matchService, preferenceLabel } from "../agent/agent";
import { cleanPatientName, parsePreferredDate, parseTimeOfDay, type TimeOfDay } from "../agent/brain";
import type { PracticeFacts } from "../agent/practice-info";
import type { ServiceTypeRow } from "../supabase/types";
import { formatMinutes, formatSastDate, sastDateOf } from "../timezone";

export interface Preference {
  day?: string;
  period?: TimeOfDay;
  time?: { kind: "after" | "before" | "at"; minute: number };
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBERS = new RegExp(`\\b(${WORDS.join("|")})\\b`, "gi");

function numbers(text: string) {
  return text.replace(NUMBERS, word => String(WORDS.indexOf(word.toLowerCase())));
}

export function preference(text: string, now: Date): Preference {
  const body = text.toLowerCase().replace(/good (morning|afternoon)/, "");
  const today = formatSastDate(sastDateOf(now));
  const day = parsePreferredDate(body, today) ?? undefined;
  const period = parseTimeOfDay(body) ?? undefined;
  const clock = numbers(body).match(/\b(?:(after|before|at|from)\s+)?(half past )?([01]?\d|2[0-3])(?::([0-5]\d))?\s*(am|pm|o'clock)?\b/);
  if (!clock || (!clock[1] && !clock[2] && !clock[4] && !clock[5])) return { day, period };
  const hour = Number(clock[3]);
  const pm = clock[5] === "pm" || (!clock[5] && hour >= 1 && hour <= 5);
  const adjusted = pm && hour < 12 ? hour + 12 : clock[5] === "am" && hour === 12 ? 0 : hour;
  const minute = adjusted * 60 + (clock[2] ? 30 : Number(clock[4] ?? 0));
  const kind = clock[1] === "after" || clock[1] === "before" ? clock[1] : "at";
  return { day, period, time: { kind, minute } };
}

export function labelPreference(p: Preference) {
  const when = preferenceLabel(p.day ?? null, p.period ?? null);
  return [when, p.time && `${p.time.kind} ${formatMinutes(p.time.minute)}`].filter(Boolean).join(" ") || "Next available";
}

export function requestService(text: string, services: ServiceTypeRow[]) {
  const find = (re: RegExp) => services.find(s => re.test(s.name));
  if (/\bfollow[- ]?up\b/i.test(text)) return find(/follow[- ]?up/i);
  if (/\b(gp|doctor|consultation|ngaka)\b/i.test(text)) return find(/gp consultation/i);
  if (/\b(check[- ]?up|clean|cleaning)\b/i.test(text)) return find(/check[- ]?up|clean/i);
  if (/\b(toothache|tooth ache|tooth pain)\b/i.test(text)) return find(/toothache/i);
  return matchService(text, services) ?? undefined;
}

export function question(text: string, facts: PracticeFacts): string | undefined {
  if (/\b(fee|fees|how much|cash|pay|price|costs?|medical aid|discovery|cover(?:age)?)\b/i.test(text)) {
    return facts.consultFeeZar
      ? `The standard consultation is R${facts.consultFeeZar}. The final cost depends on the visit. Reception can check medical aid cover.`
      : "Reception can check the fee and medical aid cover. I can’t confirm either here.";
  }
  if (/\b(open|opening hours|hours|close|closed|closing)\b/i.test(text)) {
    const day = facts.hoursLines.find(line => text.toLowerCase().includes(line.split(":")[0]!.toLowerCase()));
    return `Our usual hours are ${day ?? facts.hoursSummary.replaceAll("; ", ". ")}.`;
  }
  if (/\b(services|do you offer|what can i book)\b/i.test(text) && facts.services.length) {
    return `Our bookable services are ${facts.services.join(" and ")}.`;
  }
  if (/\b(whats\s?app|message me)\b/i.test(text)) return "No WhatsApp message will be sent in this demo.";
}

export function extractPhone(text: string, current?: string) {
  const digits = numbers(text.toLowerCase().replace(/\boh\b/g, "zero"));
  const correction = digits.match(/\b(?:last|final) (?:digit|number)\s*(?:is|to|should be|must be)?\s*(\d)\b/);
  if (correction && current) return current.slice(0, -1) + correction[1];
  // Extract exactly one SA number, never a suffix of an ID or account number.
  const candidates = digits.match(/(?:\+?\d[\d ()-]{8,}\d)/g);
  if (candidates?.length !== 1) return;
  const value = candidates[0]!.replace(/\D/g, "");
  if (/^0[1-9]\d{8}$/.test(value)) return "+27" + value.slice(1);
  if (/^27[1-9]\d{8}$/.test(value)) return "+" + value;
}

export function readPhone(e164: string) {
  return "0" + e164.slice(3, 5) + " " + e164.slice(5, 8) + " " + e164.slice(8);
}

export function extractName(text: string, waiting: boolean) {
  // Restrict the answer to the dedicated name step or an explicit introduction.
  const intro = text.match(/\b(?:my name is|my name's|the name is|name is|i['’]m|i am|this is|under|ke nna|leina la me ke)\s+(.+)/i);
  if (!intro && !waiting) return;
  const value = (intro?.[1] ?? text).split(/[,.!?:;\d+]|\b(?:and|phone|number|contact|please|my|on|at|for|because|with)\b/i)[0]!
    .replace(/^(?:it's |its )/i, "").trim();
  if (/\b(i|she|he|have|sick|feeling|feel|cough|dizzy|pain|fever|hurt|hurts|headache|nausea|swelling|rash|bleeding|pregnant|diabetes|allergy|asthma|address|id|card|code|otp|actually|sorry|help|need|can|call|want|tell|give|paying|later|not|don't|instead|options?)\b/i.test(value)) return;
  return cleanPatientName(value) ?? undefined;
}

export const YES = /^(?:yes(?: please)?|yes (?:book it|please book it|go ahead|confirm|that's right|that's correct|please do|do it)|confirm|i confirm|book it|go ahead|ee|yebo|yes save it)$/i;
export const NO = /^(?:no|nnyaa|no thanks|no thank you|stop|never mind|do not|don't|decline|no callback|don't call me)$/i;
export const SENSITIVE = /\b(?:id number|sa id|identity number|passport|member(?:ship)? number|medical aid number|otp|one.time pin|pin code|password|bank|credit card|card number|my address)\b|\d{12,}/i;
