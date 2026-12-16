/**
 * Moka's WhatsApp front-desk agent: one inbound message in, one reply out.
 *
 * Order of work (safety first, model last):
 *   1. Deterministic safety rules (safety.ts): emergency referral, medicine
 *      requests to staff, "I want a person". No language model is involved.
 *   2. A brain (language model, or keyword rules as fallback) works out what
 *      the patient wants.
 *   3. Our own code acts on it, following the clinic's booking mode:
 *        direct_booking -> offer up to 2 live slots, take a pick and a name,
 *                          insert the appointment, confirm only after success.
 *        callback_queue -> log a callback request with a booking-only staff
 *                          note; never promise a time.
 *   4. Booking replies are built from live data, so a time is never invented.
 *      Replies the model wrote pass through guard.ts first.
 *
 * Nothing the patient typed is stored: not in the conversation state, not in
 * the staff note, not in audit metadata.
 */

import { buildIdempotencyKey, generateAvailableSlots, isOverlapError, planBooking, type Slot } from "../booking";
import type { MokaRepository } from "../repo/types";
import {
  buildMedicationStaffOnlyText,
  classifyMessage,
  detectHumanRequest,
  EMERGENCY_NUMBERS,
  type Specialty,
} from "../safety";
import type { CallbackRequestType, ClinicRow, ServiceTypeRow, UrgencyFlag } from "../supabase/types";
import {
  type BusinessHours,
  formatSastDate,
  formatSastLabel,
  parseBusinessHours,
  type SastDate,
  sastDateOf,
  sastToUtc,
  toSast,
} from "../timezone";
import { detectTextLanguage } from "../whatsapp-client";
import { type AgentBrain, type BrainDecision, RulesBrain, type TimeOfDay } from "./brain";
import { checkModelReply } from "./guard";
import { buildPracticeFacts, type PracticeFacts, type PracticePolicy } from "./practice-info";
import { buildStaffNote, type StaffNoteKind } from "./staff-note";
import {
  AGENT_STATE_TTL_MS,
  type AgentState,
  agentStateFromRow,
  agentStateToJson,
  emptyAgentState,
  type OfferedSlot,
} from "./state";

export type AgentOutcome =
  | "emergency_referred"
  | "medication_staff_only"
  | "human_handoff"
  | "slots_offered"
  | "asked_for_name"
  | "appointment_booked"
  | "slot_taken_reoffered"
  | "callback_logged"
  | "reschedule_handoff"
  | "practice_answer"
  | "staff_question_handoff"
  | "conversation";

export interface AgentTurnInput {
  repo: MokaRepository;
  clinic: ClinicRow;
  peerPhoneE164: string;
  /** WhatsApp profile name. Used only as the callback's caller name. */
  contactName: string | null;
  text: string;
  /** Unique id of the inbound message (Meta wamid or simulator id). */
  messageId: string;
  now: Date;
  /** Primary brain. Defaults to the rules brain. */
  brain?: AgentBrain;
  /** Used when the primary brain throws or times out. Defaults to the rules brain. */
  fallbackBrain?: AgentBrain;
}

export interface AgentTurnResult {
  outcome: AgentOutcome;
  replyText: string;
  language: "en" | "tn" | "mixed";
  codeSwitching: boolean;
  /** Compatible with the earlier triage fields used by routes and audit. */
  urgencyFlag: UrgencyFlag;
  requestType: CallbackRequestType;
  callbackId?: string;
  appointmentId?: string;
  /** Which brain decided: "rules", "anthropic", or "none" for safety paths. */
  brain: string;
  /** Set when the primary brain failed and the fallback answered. */
  brainFallback?: boolean;
  /** Set when a model-written reply was replaced by the default wording. */
  modelReplyRejected?: string;
}

const DEFAULT_SERVICE = { durationMinutes: 30, bufferMinutes: 0 };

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

export function buildWhatsAppDisclosure(clinicName: string): string {
  return (
    `Hi, I'm Moka, the AI assistant for ${clinicName} (not a person). ` +
    "I can help with bookings and practice questions, but I can't give medical advice. " +
    'Reply "human" any time to reach the team.'
  );
}

function afterHoursLine(clinic: ClinicRow): string {
  return (
    `The practice is closed right now and no ${carerWord(clinic.specialty)} is on call. ` +
    `In an emergency, dial ${EMERGENCY_NUMBERS.ambulance} or ${EMERGENCY_NUMBERS.generalEmergency}.`
  );
}

function slotLabel(slot: OfferedSlot | Slot): string {
  const start = slot.startsAt instanceof Date ? slot.startsAt : new Date(slot.startsAt);
  return formatSastLabel(start);
}

function toOffered(slot: Slot): OfferedSlot {
  return { startsAt: slot.startsAt.toISOString(), endsAt: slot.endsAt.toISOString() };
}

function parseIsoDate(iso: string): SastDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Structured label for what the patient asked for, e.g. "Tue 16 Dec, morning". Never free text. */
export function preferenceLabel(preferredDate: string | null, timeOfDay: TimeOfDay | null): string | null {
  const parts: string[] = [];
  const date = preferredDate ? parseIsoDate(preferredDate) : null;
  if (date) {
    const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day, 12)).getUTCDay();
    parts.push(`${DAY_SHORT[weekday]} ${date.day} ${MONTH_SHORT[date.month - 1]}`);
  }
  if (timeOfDay) parts.push(timeOfDay);
  return parts.length > 0 ? parts.join(", ") : null;
}

interface SlotSearch {
  slots: Slot[];
  /** False when the patient asked for a day and nothing was open that day. */
  matchedPreferredDay: boolean;
}

export function findSlotsForPreference(options: {
  hours: BusinessHours;
  service: { durationMinutes: number; bufferMinutes: number };
  existing: Array<{ startsAt: Date; endsAt: Date; status: string }>;
  now: Date;
  preferredDate: string | null;
  timeOfDay: TimeOfDay | null;
  count?: number;
}): SlotSearch {
  const { hours, service, existing, now, preferredDate, timeOfDay, count = 2 } = options;
  const date = preferredDate ? parseIsoDate(preferredDate) : null;
  const notBefore = date ? sastToUtc(date, timeOfDay === "afternoon" ? 12 * 60 : 0) : undefined;

  const candidates = generateAvailableSlots({ hours, service, existing, now, notBefore, limit: 60 }).filter((s) => {
    if (!timeOfDay) return true;
    const hour = toSast(s.startsAt).hour;
    return timeOfDay === "morning" ? hour < 12 : hour >= 12;
  });

  if (date) {
    const wanted = formatSastDate(date);
    const sameDay = candidates.filter((s) => formatSastDate(sastDateOf(s.startsAt)) === wanted);
    if (sameDay.length > 0) return { slots: sameDay.slice(0, count), matchedPreferredDay: true };
    return { slots: candidates.slice(0, count), matchedPreferredDay: false };
  }
  return { slots: candidates.slice(0, count), matchedPreferredDay: true };
}

function offerText(slots: Slot[], prefix?: string): string {
  const labels = slots.map(slotLabel);
  const body =
    labels.length === 1
      ? `I can book you in on ${labels[0]}. Does that suit you?`
      : `I can book you in on ${labels[0]} or ${labels[1]}. Which suits you better? Just reply 1 or 2.`;
  return prefix ? `${prefix} ${body}` : body;
}

/** Ask the primary brain, falling back to the rules brain on any error. */
async function decideWithFallback(
  primary: AgentBrain,
  fallback: AgentBrain,
  input: Parameters<AgentBrain["decide"]>[0],
): Promise<{ decision: BrainDecision; brain: string; fellBack: boolean }> {
  try {
    return { decision: await primary.decide(input), brain: primary.name, fellBack: false };
  } catch {
    if (fallback === primary) throw new Error("Agent brain failed");
    return { decision: await fallback.decide(input), brain: fallback.name, fellBack: true };
  }
}

const GENERIC_SERVICE_WORDS = new Set(["consultation", "assessment", "visit", "dental", "appointment", "general"]);

/**
 * Pick the service the patient named, e.g. "toothache" -> "Toothache Assessment".
 * Returns null when nothing in the message points at one service.
 */
export function matchService(text: string, services: readonly ServiceTypeRow[]): ServiceTypeRow | null {
  const lower = text.toLowerCase();
  const hits = services.filter(
    (s) =>
      lower.includes(s.name.toLowerCase()) ||
      s.name
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 5 && !GENERIC_SERVICE_WORDS.has(w))
        .some((w) => lower.includes(w)),
  );
  return hits.length === 1 ? hits[0]! : null;
}

const GENERIC_POLICY_WORDS = new Set(["policy", "notice", "terms", "document", "agreement"]);

/** A shared policy whose title the patient's question names (e.g. "cancel" for "Cancellation policy"). */
function matchingPolicy(text: string, facts: PracticeFacts): PracticePolicy | undefined {
  const lower = text.toLowerCase();
  return facts.policies.find((p) =>
    p.title
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 5 && !GENERIC_POLICY_WORDS.has(w))
      .some((w) => lower.includes(w.slice(0, 6))),
  );
}

function defaultPracticeAnswer(text: string, facts: PracticeFacts): string {
  const policy = matchingPolicy(text, facts);
  if (policy) return `Here is our ${policy.title.toLowerCase()}: ${policy.text}`;
  if (/\b(price|cost|fee|fees|how much|pay|payment|medical aid|card|cash)\b/i.test(text)) {
    return facts.consultFeeZar !== null
      ? `The standard consultation fee is R${facts.consultFeeZar}. The final amount depends on the visit, and reception can confirm medical aid cover.`
      : "Reception can confirm fees and medical aid cover for you.";
  }
  if (/\b(services|do you (do|offer|treat|see))\b/i.test(text) && facts.services.length > 0) {
    return `You can book a ${facts.services.join(", a ")} with us. Would you like me to find you a time?`;
  }
  if (/\b(book online|website|link)\b/i.test(text)) {
    return `You can book online at ${facts.bookingPath}, or I can find you a time right here.`;
  }
  return `We're open ${facts.hoursSummary}. Would you like me to find you a time?`;
}

function defaultConversationReply(decision: BrainDecision, state: AgentState): string {
  if (decision.intent === "thanks") return "You're welcome. Message me here any time you need us.";
  if (state.stage === "awaiting_slot_choice" && state.offeredSlots.length > 0) {
    return `Would one of these times suit you: ${state.offeredSlots.map(slotLabel).join(" or ")}? Reply 1 or 2, or tell me a day that works better.`;
  }
  if (state.stage === "awaiting_name") return "What name should I book the appointment under?";
  return "I can book an appointment for you or answer questions about the practice. What would you like to do?";
}

export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnResult> {
  const { repo, clinic, peerPhoneE164, contactName, text, messageId, now } = input;
  const rules = new RulesBrain();
  const primary = input.brain ?? rules;
  const fallback = input.fallbackBrain ?? rules;

  const lang = detectTextLanguage(text);
  const hours = parseBusinessHours(clinic.business_hours_json);
  const stored = await repo.getAgentConversation(clinic.id, peerPhoneE164);
  const state = agentStateFromRow(stored);
  const firstContact = !state.disclosed;

  const base = {
    language: lang.language,
    codeSwitching: lang.codeSwitching,
  } as const;

  const callbackTiming = () =>
    planBooking({
      bookingMode: "callback_queue",
      hours,
      service: DEFAULT_SERVICE,
      existing: [],
      now,
      callbackSlaMinutes: clinic.default_callback_sla_minutes,
    });

  async function logCallback(args: {
    action: string;
    requestType: CallbackRequestType;
    urgencyFlag: UrgencyFlag;
    kind: StaffNoteKind;
    preferredWindow: string | null;
    serviceName?: string | null;
    chosenSlotLabel?: string | null;
  }) {
    const plan = callbackTiming();
    const { callback } = await repo.createCallback({
      clinicId: clinic.id,
      idempotencyKey: buildIdempotencyKey(messageId, args.action),
      source: "whatsapp",
      requestType: args.requestType,
      callerName: state.patientName ?? contactName,
      callerPhoneE164: peerPhoneE164,
      preferredWindow: args.preferredWindow,
      preferredLanguage: lang.language,
      isAfterHours: plan.isAfterHours,
      urgencyFlag: args.urgencyFlag,
      responseDueAt: plan.kind === "callback_request" ? (plan.responseDueAt?.toISOString() ?? null) : null,
      staffNote: buildStaffNote({
        kind: args.kind,
        serviceName: args.serviceName ?? null,
        preferredWindow: args.preferredWindow,
        language: lang.language,
        isAfterHours: plan.isAfterHours,
        chosenSlotLabel: args.chosenSlotLabel ?? null,
      }),
    });
    return { callbackId: callback.id, plan };
  }

  async function save(next: AgentState): Promise<void> {
    await repo.saveAgentConversation({
      clinicId: clinic.id,
      peerPhoneE164,
      stage: next.stage,
      stateJson: agentStateToJson(next),
      expiresAt: new Date(now.getTime() + AGENT_STATE_TTL_MS).toISOString(),
    });
  }

  /** Reset the booking steps but remember that the disclosure was sent. */
  const idleState = (): AgentState => ({ ...emptyAgentState(), disclosed: true });

  function withDisclosure(reply: string): string {
    return firstContact ? `${buildWhatsAppDisclosure(clinic.name)}\n\n${reply}` : reply;
  }

  // ---- 1. Deterministic safety rules -------------------------------------
  const safety = classifyMessage(text);
  if (safety.kind === "emergency") {
    await save(idleState());
    return {
      ...base,
      outcome: "emergency_referred",
      // Same referral as every channel; "hang up" only makes sense on a call.
      replyText: safety.reply.replace("Please hang up and dial", "Please dial"),
      urgencyFlag: "urgent_review",
      requestType: "general_callback",
      brain: "none",
    };
  }

  if (safety.kind === "medication_staff_only") {
    const { callbackId } = await logCallback({
      action: "wa_agent_medication",
      requestType: "medication_enquiry",
      urgencyFlag: "medication_staff_only",
      kind: "medicine_request",
      preferredWindow: "Staff medication follow-up",
    });
    await save(idleState());
    return {
      ...base,
      outcome: "medication_staff_only",
      replyText: withDisclosure(buildMedicationStaffOnlyText()),
      urgencyFlag: "medication_staff_only",
      requestType: "medication_enquiry",
      callbackId,
      brain: "none",
    };
  }

  if (detectHumanRequest(text)) {
    const { callbackId, plan } = await logCallback({
      action: "wa_agent_human",
      requestType: "general_callback",
      urgencyFlag: "routine",
      kind: "asked_for_person",
      preferredWindow: "Asked for a person",
    });
    await save(idleState());
    const when = plan.isAfterHours ? " when the practice opens" : " as soon as they can";
    return {
      ...base,
      outcome: "human_handoff",
      replyText: `No problem at all. I've asked the ${clinic.name} team to contact you${when}. This is a callback request, not a confirmed appointment.`,
      urgencyFlag: "routine",
      requestType: "general_callback",
      callbackId,
      brain: "none",
    };
  }

  // ---- 2. Work out what the patient wants ---------------------------------
  const services = await repo.listServiceTypes(clinic.id, true);
  const named = matchService(text, services);
  if (named) state.serviceTypeId = named.id;
  /** The service the patient asked for, if any. Only this goes in a staff note. */
  const namedService: ServiceTypeRow | undefined = services.find((s) => s.id === state.serviceTypeId);
  /** What a direct booking uses: the named service, else the practice's first online service. */
  const service: ServiceTypeRow | undefined = namedService ?? services[0];
  const serviceSpec = service
    ? { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes }
    : DEFAULT_SERVICE;
  const facts = buildPracticeFacts(clinic, services, await repo.listClinicDocuments(clinic.id));
  const offeredLabels = state.offeredSlots.map(slotLabel);
  const today = sastDateOf(now);

  const { decision, brain, fellBack } = await decideWithFallback(primary, fallback, {
    text,
    language: lang.language,
    state,
    offeredLabels,
    facts,
    bookingMode: clinic.booking_mode,
    todayLabel: formatSastLabel(now),
    todayIso: formatSastDate(today),
  });
  const meta = { brain, ...(fellBack ? { brainFallback: true } : {}) };

  if (decision.patientName) state.patientName = decision.patientName;

  async function existingAppointments() {
    const rows = await repo.listAppointments(clinic.id, new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
    return rows.map((a) => ({ startsAt: new Date(a.starts_at), endsAt: new Date(a.ends_at), status: a.status }));
  }

  // ---- 3a. Booking: a slot was picked and we have a name -------------------
  async function book(slot: OfferedSlot, name: string): Promise<AgentTurnResult> {
    const label = slotLabel(slot);
    try {
      const { appointment } = await repo.createAppointment({
        clinicId: clinic.id,
        serviceTypeId: service?.id ?? null,
        idempotencyKey: buildIdempotencyKey(messageId, "wa_agent_book"),
        patientName: name,
        patientPhoneE164: peerPhoneE164,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        source: "whatsapp",
      });
      await save(idleState());
      const what = service ? ` for a ${service.name}` : "";
      return {
        ...base,
        ...meta,
        outcome: "appointment_booked",
        replyText: withDisclosure(
          `All set, ${name.split(" ")[0]}. You're booked${what} on ${label} at ${clinic.name}. If you need to change it, just message me here.`,
        ),
        urgencyFlag: "routine",
        requestType: "new_appointment",
        appointmentId: appointment.id,
      };
    } catch (err) {
      if (!isOverlapError(err)) throw err;
      // Someone else took the slot between the offer and the pick: re-offer.
      const search = findSlotsForPreference({
        hours,
        service: serviceSpec,
        existing: await existingAppointments(),
        now,
        preferredDate: null,
        timeOfDay: null,
      });
      if (search.slots.length === 0) {
        const { callbackId } = await logCallback({
          action: "wa_agent_slot_taken",
          requestType: "new_appointment",
          urgencyFlag: "routine",
          kind: "no_availability",
          preferredWindow: label,
          serviceName: namedService?.name,
          chosenSlotLabel: label,
        });
        await save(idleState());
        return {
          ...base,
          ...meta,
          outcome: "callback_logged",
          replyText: withDisclosure(
            `Sorry, ${label} has just been taken and I can't see another open time. I've asked the team to contact you to find one. This is a callback request, not a confirmed appointment.`,
          ),
          urgencyFlag: "routine",
          requestType: "new_appointment",
          callbackId,
        };
      }
      await save({
        ...state,
        disclosed: true,
        stage: "awaiting_slot_choice",
        offeredSlots: search.slots.map(toOffered),
        chosenSlot: null,
        serviceTypeId: service?.id ?? null,
      });
      return {
        ...base,
        ...meta,
        outcome: "slot_taken_reoffered",
        replyText: withDisclosure(offerText(search.slots, `Sorry, ${label} has just been taken.`)),
        urgencyFlag: "routine",
        requestType: "new_appointment",
      };
    }
  }

  // ---- 3b. Finding a time -------------------------------------------------
  async function offerOrQueue(preferredDate: string | null, timeOfDay: TimeOfDay | null): Promise<AgentTurnResult> {
    const window = preferenceLabel(preferredDate, timeOfDay);
    const isAfterHours = callbackTiming().isAfterHours;

    if (clinic.booking_mode === "callback_queue") {
      const { callbackId, plan } = await logCallback({
        action: "wa_agent_booking_request",
        requestType: "new_appointment",
        urgencyFlag: "routine",
        kind: "booking_request",
        preferredWindow: window ?? "Any time",
        serviceName: namedService?.name,
      });
      await save(idleState());
      const when =
        plan.kind === "callback_request" && plan.isAfterHours && plan.nextOpening
          ? ` when the practice opens (${formatSastLabel(plan.nextOpening)})`
          : "";
      const prefix = isAfterHours ? `${afterHoursLine(clinic)} ` : "";
      return {
        ...base,
        ...meta,
        outcome: "callback_logged",
        replyText: withDisclosure(
          `${prefix}I've passed your booking request to the ${clinic.name} team, and they'll contact you to confirm a time${when}. This is a request, not a confirmed appointment yet.`,
        ),
        urgencyFlag: "routine",
        requestType: "new_appointment",
        callbackId,
      };
    }

    const search = findSlotsForPreference({
      hours,
      service: serviceSpec,
      existing: await existingAppointments(),
      now,
      preferredDate,
      timeOfDay,
    });

    if (search.slots.length === 0) {
      const { callbackId } = await logCallback({
        action: "wa_agent_no_slots",
        requestType: "new_appointment",
        urgencyFlag: "routine",
        kind: "no_availability",
        preferredWindow: window ?? "Any time",
        serviceName: namedService?.name,
      });
      await save(idleState());
      return {
        ...base,
        ...meta,
        outcome: "callback_logged",
        replyText: withDisclosure(
          "I can't see an open time that fits, so I've asked the team to contact you to find one. This is a callback request, not a confirmed appointment.",
        ),
        urgencyFlag: "routine",
        requestType: "new_appointment",
        callbackId,
      };
    }

    await save({
      ...state,
      disclosed: true,
      stage: "awaiting_slot_choice",
      offeredSlots: search.slots.map(toOffered),
      chosenSlot: null,
      serviceTypeId: service?.id ?? null,
    });
    const parts: string[] = [];
    if (isAfterHours) parts.push(afterHoursLine(clinic));
    if (!search.matchedPreferredDay && window) parts.push(`I don't have anything open for ${window}.`);
    return {
      ...base,
      ...meta,
      outcome: "slots_offered",
      replyText: withDisclosure(offerText(search.slots, parts.join(" ") || undefined)),
      urgencyFlag: "routine",
      requestType: "new_appointment",
    };
  }

  // ---- 3c. Act on the decision --------------------------------------------
  const pickedSlot =
    decision.intent === "choose_slot" &&
    decision.slotNumber !== null &&
    decision.slotNumber >= 1 &&
    decision.slotNumber <= state.offeredSlots.length
      ? state.offeredSlots[decision.slotNumber - 1]!
      : null;

  if (pickedSlot) {
    const minStart = now.getTime() + 15 * 60 * 1000;
    if (Date.parse(pickedSlot.startsAt) < minStart) return offerOrQueue(null, null);
    if (state.patientName) return book(pickedSlot, state.patientName);
    await save({ ...state, disclosed: true, stage: "awaiting_name", chosenSlot: pickedSlot });
    return {
      ...base,
      ...meta,
      outcome: "asked_for_name",
      replyText: withDisclosure(`Great, ${slotLabel(pickedSlot)} it is. What name should I book it under?`),
      urgencyFlag: "routine",
      requestType: "new_appointment",
    };
  }

  if (state.stage === "awaiting_name" && state.chosenSlot && state.patientName) {
    if (decision.intent === "give_name" || decision.patientName) return book(state.chosenSlot, state.patientName);
  }

  if (decision.intent === "book" || decision.intent === "choose_slot" || decision.intent === "give_name") {
    return offerOrQueue(decision.preferredDate, decision.timeOfDay);
  }

  if (decision.intent === "reschedule_or_cancel") {
    const { callbackId } = await logCallback({
      action: "wa_agent_reschedule",
      requestType: "reschedule",
      urgencyFlag: "routine",
      kind: "reschedule_or_cancel",
      preferredWindow: preferenceLabel(decision.preferredDate, decision.timeOfDay) ?? "Change or cancel",
      serviceName: namedService?.name,
    });
    await save(idleState());
    return {
      ...base,
      ...meta,
      outcome: "reschedule_handoff",
      replyText: withDisclosure(
        `I've asked the ${clinic.name} team to contact you about changing your appointment. Your current booking stays as it is until they do.`,
      ),
      urgencyFlag: "routine",
      requestType: "reschedule",
      callbackId,
    };
  }

  // Conversational replies: the model may write these, behind the guard.
  let modelReplyRejected: string | undefined;
  function guarded(fallbackText: string): string {
    if (!decision.reply || brain === "rules") return fallbackText;
    const check = checkModelReply(decision.reply, facts);
    if (check.ok) return check.reply;
    modelReplyRejected = check.reason;
    if (check.reason === "medical_advice") {
      return `I can't give medical advice here, but I can book you in with the ${carerWord(clinic.specialty)}, or reply "human" and the team will contact you.`;
    }
    return fallbackText;
  }

  if (decision.intent === "practice_question") {
    if (decision.needsStaff) {
      const { callbackId } = await logCallback({
        action: "wa_agent_question",
        requestType: "general_callback",
        urgencyFlag: "routine",
        kind: "unanswered_question",
        preferredWindow: "Practice question",
      });
      await save({ ...state, disclosed: true });
      const reply = guarded("Good question. I've asked the team to get back to you on that.");
      return {
        ...base,
        ...meta,
        outcome: "staff_question_handoff",
        replyText: withDisclosure(reply),
        urgencyFlag: "routine",
        requestType: "general_callback",
        callbackId,
        ...(modelReplyRejected ? { modelReplyRejected } : {}),
      };
    }
    await save({ ...state, disclosed: true });
    const reply = guarded(defaultPracticeAnswer(text, facts));
    return {
      ...base,
      ...meta,
      outcome: "practice_answer",
      replyText: withDisclosure(reply),
      urgencyFlag: "routine",
      requestType: "general_callback",
      ...(modelReplyRejected ? { modelReplyRejected } : {}),
    };
  }

  await save({ ...state, disclosed: true });
  const conversational =
    firstContact && decision.intent === "greeting"
      ? `${buildWhatsAppDisclosure(clinic.name)} How can I help today?`
      : withDisclosure(guarded(defaultConversationReply(decision, state)));
  return {
    ...base,
    ...meta,
    outcome: "conversation",
    replyText: conversational,
    urgencyFlag: "routine",
    requestType: "general_callback",
    ...(modelReplyRejected ? { modelReplyRejected } : {}),
  };
}
