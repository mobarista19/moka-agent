/**
 * One caller, one server-owned state. The transport must serialize final turns,
 * validate its call binding and supply isActive() for disconnects/interruptions.
 * Neither the model nor the browser can submit a booking payload here.
 */
import { parseSlotChoice } from "../agent/brain";
import { buildPracticeFacts } from "../agent/practice-info";
import type { MokaRepository } from "../repo/types";
import { classifyMessage, detectHumanRequest, EMERGENCY_NUMBERS } from "../safety";
import type { CallbackRequestType, ClinicRow, ServiceTypeRow } from "../supabase/types";
import { formatSastLabel, sastDateOf, isAfterHours } from "../timezone";
import { voiceCalendar } from "./conversation-hours";
import { detectTextLanguage } from "../whatsapp-client";
import { approvalKey, book, offer, saveCallback, type Choice } from "./conversation-diary";
import {
  extractName, extractPhone, labelPreference, NO, preference, question, readPhone, requestService,
  SENSITIVE, YES, type Preference,
} from "./conversation-language";

export interface Conversation {
  stage: "start" | "service" | "preference" | "choose" | "noMatch" | "name" | "phone" | "confirm"
    | "callbackConsent" | "callbackPhone" | "callbackConfirm" | "done" | "emergency" | "uncertain";
  language: "en" | "tn" | "mixed";
  greeted: boolean;
  misses: number;
  serviceId?: string;
  preference: Preference;
  laterThan?: string;
  offered: Choice[];
  selected?: Choice;
  name?: string;
  phone?: string;
  request?: CallbackRequestType;
  callbackConsent?: boolean;
  approval?: string;
}

export interface VoiceContext {
  repo: MokaRepository;
  clinic: ClinicRow;
  callId: string;
  now: Date;
  state: Conversation;
  text: string;
  canWrite: boolean;
  isActive: () => boolean;
}

export interface VoiceReply {
  reply: string;
  outcome?: "booked" | "callback" | "emergency" | "answered" | "declined" | "unknown";
  appointmentId?: string;
  callbackId?: string;
  dueAt?: string | null;
  slots?: { startsAt: string; labelSast: string }[];
  serviceId?: string;
}

export function createConversation(): Conversation {
  return { stage: "start", language: "en", greeted: false, misses: 0, offered: [], preference: {} };
}

const { generalEmergency, ambulance, netcare911 } = EMERGENCY_NUMBERS;
const emergencyNumbers = `${generalEmergency} from a cellphone, ${ambulance} for an ambulance, or Netcare 911 on ${netcare911}`;
const EMERGENCY = `This could be an emergency. Please hang up now and call ${emergencyNumbers}. I can’t call for you.`;
const BOOK = /\b(book(?:ing)?|appointment|visit|slot|availability|available|come in|see (?:the|a|my) (?:doctor|dentist)|nako|ngaka|consultation|check[- ]?up|follow[- ]?up)\b/i;
const THIRD_PARTY = /\b(?:my|our|her|his|their|a) (?:wife|husband|partner|child|baby|son|daughter|spouse|mum|mom|dad|mother|father|sister|brother|friend|minor|parent|kid)\b|\b(?:someone else|on behalf|years? old|under 18|minor|children)\b/i;
const EXISTING = /\b(reschedule|re-schedule|postpone|cancel|move my|existing appointment|already booked|my appointment|my booking|appointment details|appointment time|when am i booked)\b/i;
const CLINICAL = /\b(?:results?|certificates?|sick notes?|records?|files?|vericlaim|diagnos\w*|medical advice|advice|treatment|symptoms?|what should i|can i take|is it safe)\b/i;
const HANDOFF = /\b(reception|staff|call me|call back|callback|speak to someone|talk to someone|put me through|no ai|no more ai)\b/i;
const NO_WHATSAPP = /\b(no whats\s?app|phone only|do not message|don['’]?t message|no messages?)\b/i;

function greeting(ctx: VoiceContext, calendar: NonNullable<ReturnType<typeof voiceCalendar>>): VoiceReply {
  const { clinic, now, state: s } = ctx;
  if (s.greeted) return { reply: "I didn’t hear anything. What would you like help with?" };
  s.greeted = true;
  const hours = calendar.on(sastDateOf(now));
  const name = clinic.name.replace(/\s*\(sandbox\)$/i, "");
  const intro = `Hi, you’ve reached ${name}. I’m Moka, the AI receptionist. This is a demo, so please use made-up details.`;
  let notice = "";
  if (isAfterHours(hours, now)) {
    const opening = calendar.nextOpening(now);
    const offDuty = /no (?:doctor|dentist|clinician) is on call/i.test(clinic.after_hours_script_text ?? "");
    notice = ` We’re closed${offDuty ? " and no clinician is on call" : ""}. For emergencies, call ${emergencyNumbers}.`;
    if (opening) notice += ` We reopen ${formatSastLabel(opening)}.`;
  }
  return { reply: intro + notice + " I can help with appointments and practice questions. I can’t give medical advice. You can ask for a person at any time. How can I help?" };
}

function handoff(s: Conversation, request: CallbackRequestType, reason: string): VoiceReply {
  s.stage = "callbackConsent";
  s.approval = undefined;
  s.request = request;
  s.selected = undefined;
  s.name = undefined;
  s.offered = [];
  s.callbackConsent = false;
  s.misses = 0;
  return { reply: reason + " Would you like me to log a demo callback request?" };
}

function decline(s: Conversation): VoiceReply {
  s.stage = "done";
  s.approval = undefined;
  return { reply: "Of course. I haven’t submitted anything. You can end the call.", outcome: "declined" };
}

function miss(s: Conversation, retry: string): VoiceReply {
  s.approval = undefined;
  if (++s.misses < 2) return { reply: retry };
  if (s.request) return decline(s);
  return handoff(s, "general_callback", "I’m having trouble understanding. A live transfer isn’t available here.");
}

function readBack(ctx: VoiceContext, service?: ServiceTypeRow): VoiceReply {
  const s = ctx.state;
  s.misses = 0;
  if (!s.request && !s.name) {
    s.stage = "name";
    return { reply: "What fictional name should I use for the booking?" };
  }
  if (!s.phone) {
    s.stage = s.request ? "callbackPhone" : "phone";
    return { reply: "What made-up South African number is safe to use? You can say “use the demo number”." };
  }
  s.approval = approvalKey(ctx);
  if (s.request) {
    s.stage = "callbackConfirm";
    const window = s.request === "new_appointment" ? ` for ${labelPreference(s.preference)}` : "";
    return { reply: `I have ${readPhone(s.phone)}. Shall I save the demo callback request${window}?` };
  }
  s.stage = "confirm";
  return { reply: `That’s a ${service!.name} for ${s.name} on ${s.selected!.labelSast}, using ${readPhone(s.phone)}. Shall I book it?` };
}

function updatePreference(s: Conversation, change: Preference, later: boolean, widen: boolean) {
  if (later) s.laterThan = s.selected?.startsAt ?? s.offered.at(-1)?.startsAt;
  else s.laterThan = undefined;
  const old = s.preference;
  s.preference = widen ? {} : {
    day: change.day ?? old.day,
    period: change.period ?? (change.day ? undefined : old.period),
    time: change.time ?? (change.day || change.period || later ? undefined : old.time),
  };
  s.selected = undefined;
  s.offered = [];
  s.approval = undefined;
}

export function isVoiceEmergency(text: string): boolean {
  const normal = text.replace(/[’]/g, "'").replace(/\s+/g, " ");
  return classifyMessage(normal).kind === "emergency"
    || /\b(?:medical emergency|need an ambulance|ke palelwa ke go hema|ga ke kgone go hema)\b/i.test(normal);
}

export async function voiceTurn(ctx: VoiceContext): Promise<VoiceReply> {
  const { state: s, clinic, now, repo } = ctx;
  const text = ctx.text.trim().replace(/[’]/g, "'");
  if (s.stage === "emergency" || isVoiceEmergency(text)) {
    s.stage = "emergency";
    s.approval = undefined;
    s.offered = [];
    s.selected = undefined;
    return { reply: EMERGENCY, outcome: "emergency" };
  }
  if (!clinic.is_sandbox || !clinic.has_voice_ai || repo.mode !== "demo" || !ctx.isActive()) {
    return { reply: "The sandbox call is unavailable. No action was taken." };
  }
  const calendar = voiceCalendar(clinic);
  if (!calendar) {
    s.approval = undefined;
    return { reply: "I’m Moka, the demo AI receptionist. Practice hours could not be verified. Please contact reception directly." };
  }
  if (!text) {
    s.approval = undefined;
    return greeting(ctx, calendar);
  }
  const { language } = detectTextLanguage(text);
  if (language !== "en" && s.language !== "mixed") s.language = language;
  const words = text.toLowerCase().replace(/[.,!]/g, "").replace(/\s+/g, " ").trim();
  const yes = YES.test(words.replace(/ (?:phone only|no whatsapp|no messages)$/, ""));
  const agreesToCallback = !!s.request && /^(?:yes |please )?(?:call me(?: back)?|save the callback|log the request|callback please|a callback please)$/.test(words);
  const human = !agreesToCallback && (detectHumanRequest(text) || HANDOFF.test(text));
  const medication = classifyMessage(text).kind === "medication_staff_only";
  if (s.stage === "uncertain") return { reply: "Please ask reception to check the previous request before retrying.", outcome: "unknown" };
  if (s.stage === "done") return {
    reply: NO_WHATSAPP.test(text) ? "Of course. No WhatsApp message will be sent."
      : "This demo request has ended. Start a new call for another request.",
  };
  if (NO.test(words)) return decline(s);
  if (human || medication) {
    const restricted = medication || s.request === "medication_enquiry";
    const reason = [
      human && "There’s no live staff line in this demo.",
      restricted && "Only the practice team can handle a script or medication enquiry.",
      NO_WHATSAPP.test(text) && "No WhatsApp will be sent.",
    ].filter(Boolean).join(" ");
    const awaitingAppointment = s.stage === "noMatch" && !detectHumanRequest(text);
    return handoff(s, restricted ? "medication_enquiry" : awaitingAppointment ? "new_appointment" : "general_callback", reason);
  }
  if (THIRD_PARTY.test(text) || CLINICAL.test(text) || EXISTING.test(text)) {
    const reason = "I can’t discuss private information, give advice or change existing visits. Reception needs to verify requests.";
    return handoff(s, s.request === "medication_enquiry" ? s.request : EXISTING.test(text) ? "reschedule" : "general_callback", reason);
  }
  if (SENSITIVE.test(text)) {
    s.approval = undefined;
    return { reply: "Please leave out private details. Only use fictional booking details in this demo." };
  }

  const services = (await repo.listServiceTypes(clinic.id, true)).filter(v => v.is_active && v.is_bookable_online && v.clinic_id === clinic.id);
  if (!ctx.isActive()) return { reply: "Call interrupted." };
  const facts = buildPracticeFacts(clinic, services, await repo.listClinicDocuments(clinic.id));
  const change = preference(text, now);
  const answer = change.day && /\b(open|hours|close|closed|closing)\b/i.test(text)
    ? `For ${labelPreference({ day: change.day })}, the practice is ${calendar.hoursLabel(change.day)}.`
    : question(text, facts);
  const prefix = answer ? answer + " " : /^dumela\b/i.test(text) ? "Dumela. " : "";
  const receivedPhone = /\buse the demo number\b/i.test(text) ? "+27820000000" : extractPhone(text, s.phone);
  const service = services.find(v => v.id === s.serviceId);
  if (s.request) {
    if (s.request === "new_appointment" && (change.day || change.time || change.period) && !answer) {
      updatePreference(s, change, false, false);
      if (s.stage === "callbackConsent") return { reply: `I can pass on ${labelPreference(s.preference)}. Shall I log a demo callback request?` };
      return readBack(ctx, service);
    }
    if (s.stage === "callbackConsent") {
      if (!yes && !agreesToCallback) return miss(s, prefix + "Shall I log a simulated callback request? You can say no.");
      s.callbackConsent = true;
      return readBack(ctx);
    }
    if (receivedPhone) {
      s.phone = receivedPhone;
      return readBack(ctx);
    }
    if (s.stage === "callbackConfirm") {
      if ((yes || agreesToCallback) && s.approval) return saveCallback(ctx, service);
      if (/\b(number|digit|incorrect|wrong|mistake|correction)\b|\d{4}/i.test(text)) s.phone = undefined;
      return { reply: prefix + readBack(ctx).reply };
    }
    return miss(s, prefix + "Please give a fictional ten-digit number, or say “use the demo number”.");
  }

  const serviceNumber = s.stage === "service" && /^(?:the )?(?:first|second|1|2)(?: one| option)?(?: please)?$/i.test(words)
    ? parseSlotChoice(words, services.map(item => item.name)) : null;
  const newService = serviceNumber ? services[serviceNumber - 1] : requestService(text, services);
  const later = /\b(later|next two|other times|next options)\b/i.test(text) && !/\blater one\b/i.test(text);
  const widen = /\b(anytime|any time|next available|next open|another day|any day|widen)\b/i.test(text);
  const changed = change.day || change.period || change.time || later || widen || (newService && service?.id !== newService.id);
  const selection = s.stage === "choose" && !change.day && !later && !widen && (!change.time || change.time.kind === "at")
    ? parseSlotChoice(text, s.offered.map(slot => slot.labelSast)) : null;

  if (selection && service && clinic.booking_mode === "direct_booking" && !answer && (!newService || service.id === newService.id)) {
    s.selected = s.offered[selection - 1];
    s.name = extractName(text, false) ?? s.name;
    s.phone = receivedPhone ?? s.phone;
    return readBack(ctx, service);
  }

  if (s.stage === "start" && answer && !/\b(book me|can i come in|can i see|(?:book|need|want|like) (?:a |an |the )?(?:gp |dental )?(?:appointment|consultation|slot|check-up))\b/i.test(text)) {
    s.misses = 0;
    return { reply: answer, outcome: "answered" };
  }
  if (s.stage === "start" && !BOOK.test(text) && !changed) {
    if (/^(hello|hi|dumela|good morning|hey|good afternoon|thanks|thank you)$/i.test(words)) {
      return { reply: prefix + "Can I help with an appointment or a practice question?" };
    }
    if (/\b(directions|where|parking|address|location|which doctor|who is on)\b/i.test(text)) {
      return handoff(s, "general_callback", "I can’t verify that from the practice settings.");
    }
    return miss(s, "I didn’t catch that. Do you need an appointment or information about the practice?");
  }

  if (s.stage === "preference" && !changed) {
    return answer ? { reply: prefix + "Which day or time would you prefer?" } : miss(s, "Which day or time would you prefer?");
  }
  if (s.stage === "start" || changed || !service || clinic.booking_mode !== "direct_booking") {
    if (changed) updatePreference(s, change, later, widen);
    const chosen = newService ?? service ?? (services.length === 1 ? services[0] : undefined);
    if (!chosen) {
      if (!services.length) return handoff(s, "new_appointment", "I can’t verify any bookable services here.");
      if (s.stage === "service" && !changed) return miss(s, prefix + `Which service do you need, ${facts.services.join(" or ")}?`);
      s.stage = "service";
      return { reply: prefix + `Which visit would you like, ${facts.services.join(" or ")}?` };
    }
    s.serviceId = chosen.id;
    s.misses = 0;
    if (receivedPhone) s.phone = receivedPhone;
    s.name = extractName(text, false) ?? s.name;
    if (!s.preference.day && !s.preference.period && !s.preference.time && !widen && !later) {
      s.stage = "preference";
      return { reply: prefix + "Which day or time of day would you prefer?" };
    }
    if (clinic.booking_mode === "callback_queue") {
      return handoff(s, "new_appointment", prefix + `Reception confirms appointments here. I can pass on your preference for ${labelPreference(s.preference)}.`);
    }
    return offer(ctx, chosen, services, prefix);
  }
  if (s.stage === "choose" || s.stage === "noMatch") {
    const retry = s.offered.length
      ? `I have ${s.offered.map(slot => slot.labelSast).join(" or ")}. Which time suits you?`
      : "Should I check the next available day or request a callback?";
    return answer ? { reply: prefix + retry } : miss(s, retry);
  }
  if (s.stage === "confirm" && yes && s.approval) return book(ctx, service, services);
  if (!answer) {
    const receivedName = extractName(text, s.stage === "name");
    if (receivedName) s.name = receivedName;
    if (receivedPhone) s.phone = receivedPhone;
    if (!receivedName && !receivedPhone && !yes) {
      if (s.stage === "name") return miss(s, "Please give just a fictional name for the booking.");
      if (s.stage === "phone") return miss(s, "Please give a fictional ten-digit number or say “use the demo number”.");
      if (/\b(number|digit|incorrect|wrong|mistake|correction)\b|\d{4}/i.test(text)) s.phone = undefined;
    }
  }
  const next = readBack(ctx, service);
  return { reply: prefix + next.reply };
}
