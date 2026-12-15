/** Shared sandbox diary for typed and verified voice turns. No transcript is persisted. */
import { createHash } from "node:crypto";
import { buildIdempotencyKey, checkSlotAvailability, DEFAULT_LOOKAHEAD_DAYS, isOverlapError, planBooking } from "../booking";
import { classifyMessage } from "../safety";
import type { AppointmentRow, CallbackRequestRow, ServiceTypeRow } from "../supabase/types";
import {
  addDaysSast, formatSastDate, formatSastLabel, generateDaySlots, isRangeWithinBusinessHours, sastDateOf, toSast,
} from "../timezone";
import type { VoiceContext, VoiceReply } from "./conversation";
import { voiceCalendar } from "./conversation-hours";
import { labelPreference } from "./conversation-language";

export interface Choice {
  startsAt: string;
  endsAt: string;
  labelSast: string;
}

export async function available(ctx: VoiceContext, service: ServiceTypeRow, services: ServiceTypeRow[]) {
  const { repo, clinic, now, state: s } = ctx;
  const calendar = voiceCalendar(clinic);
  if (!calendar) return [];
  const rows = await repo.listAppointments(clinic.id);
  const buffers = new Map(services.map(item => [item.id, item.buffer_minutes]));
  const existing = rows.map(row => ({
    startsAt: new Date(row.starts_at),
    endsAt: new Date(Date.parse(row.ends_at) + (buffers.get(row.service_type_id ?? "") ?? 0) * 60_000),
    status: row.status,
  }));
  const spec = { durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes };
  const { period, day, time } = s.preference;
  const choices: Choice[] = [];
  // Generate one date at a time so exceptions never replace a whole weekday.
  for (let d = 0; d < DEFAULT_LOOKAHEAD_DAYS; d++) {
    const date = addDaysSast(sastDateOf(now), d);
    if (day && formatSastDate(date) !== day) continue;
    const hours = calendar.on(date);
    for (const slot of generateDaySlots(hours, date, spec)) {
      const { startsAt, endsAt } = slot;
      if (s.laterThan && startsAt.getTime() <= Date.parse(s.laterThan)) continue;
      const local = toSast(startsAt);
      const minute = local.hour * 60 + local.minute;
      if (period === "morning" && local.hour >= 12 || period === "afternoon" && local.hour < 12) continue;
      if (time?.kind === "after" && minute <= time.minute) continue;
      if (time?.kind === "before" && minute >= time.minute) continue;
      if (time?.kind === "at" && minute !== time.minute) continue;
      const bufferedEnd = new Date(endsAt.getTime() + service.buffer_minutes * 60_000);
      if (!isRangeWithinBusinessHours(hours, { startsAt, endsAt: bufferedEnd })) continue;
      if (!checkSlotAvailability({ hours, now, existing, service: spec, startsAt }).available) continue;
      choices.push({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), labelSast: formatSastLabel(startsAt) });
    }
  }
  return choices;
}

export async function offer(ctx: VoiceContext, service: ServiceTypeRow, services: ServiceTypeRow[], prefix = ""): Promise<VoiceReply> {
  const s = ctx.state;
  s.selected = undefined;
  s.approval = undefined;
  const options = await available(ctx, service, services);
  if (!ctx.isActive()) return { reply: "Call interrupted." };
  s.offered = options.slice(0, 2);
  if (!s.offered.length) {
    s.stage = "noMatch";
    return { reply: prefix + "I couldn’t find a matching time. Would you like me to check the next available day or request a callback?" };
  }
  s.stage = "choose";
  const slots = s.offered.map(({ startsAt, labelSast }) => ({ startsAt, labelSast }));
  const question = slots.length === 1 ? "Would that suit you?" : "Which suits you better?";
  return { reply: prefix + `I have ${slots.map(slot => slot.labelSast).join(" or ")}. ${question}`, slots, serviceId: service.id };
}

// The read-back is bound to the exact service, slot and details. A later change cannot consume it.
export function approvalKey(ctx: VoiceContext) {
  const { clinic, state: s } = ctx;
  const details = [ctx.callId, clinic.id, clinic.booking_mode, s.serviceId, s.selected, s.name, s.phone, s.request, s.preference];
  return createHash("sha256").update(JSON.stringify(details)).digest("hex");
}

function mayWrite(ctx: VoiceContext) {
  return ctx.canWrite && ctx.repo.mode === "demo" && ctx.clinic.is_sandbox && ctx.clinic.has_voice_ai
    && ctx.isActive() && classifyMessage(ctx.text).kind === "routine" && ctx.state.approval === approvalKey(ctx);
}

function blocked(ctx: VoiceContext): VoiceReply {
  ctx.state.approval = undefined;
  return { reply: "I can’t save that safely in this call. Please use the typed demo or speak with reception." };
}

function uncertain(ctx: VoiceContext): VoiceReply {
  ctx.state.stage = "uncertain";
  ctx.state.approval = undefined;
  return { outcome: "unknown", reply: "I can’t verify whether that went through. Please ask reception to check before trying again." };
}

export async function book(ctx: VoiceContext, service: ServiceTypeRow, services: ServiceTypeRow[]): Promise<VoiceReply> {
  const { clinic, repo, callId, state: s } = ctx;
  const { name, phone, selected } = s;
  if (!name || !phone || !selected || s.stage !== "confirm" || !mayWrite(ctx) || clinic.booking_mode !== "direct_booking") return blocked(ctx);
  const key = buildIdempotencyKey(callId, "book_appointment");
  const conflict = () => offer(ctx, service, services, "That time is no longer available. ");
  let row: AppointmentRow | null;
  try {
    row = await repo.getAppointmentByIdempotencyKey(clinic.id, key);
    if (!row) {
      const current = await available(ctx, service, services);
      if (!current.some(slot => slot.startsAt === selected.startsAt && slot.endsAt === selected.endsAt)) return conflict();
      if (!mayWrite(ctx)) return blocked(ctx);
      row = (await repo.createAppointment({
        clinicId: clinic.id, serviceTypeId: service.id, idempotencyKey: key, source: "voice_ai",
        patientName: name, patientPhoneE164: phone, startsAt: selected.startsAt, endsAt: selected.endsAt,
      })).appointment;
    }
  } catch (error) {
    if (isOverlapError(error)) return conflict();
    // The transaction may have committed before the response timed out.
    row = await repo.getAppointmentByIdempotencyKey(clinic.id, key).catch(() => null);
  }
  if (!row?.id || row.clinic_id !== clinic.id || row.service_type_id !== service.id || row.idempotency_key !== key
      || row.starts_at !== selected.startsAt || row.ends_at !== selected.endsAt || row.status !== "confirmed"
      || row.patient_name !== name || row.patient_phone_e164 !== phone || row.source !== "voice_ai") return uncertain(ctx);
  s.stage = "done";
  s.approval = undefined;
  return {
    outcome: "booked", appointmentId: row.id, serviceId: service.id,
    reply: `Your demo booking is confirmed for ${selected.labelSast}. It’s in the practice’s demo schedule. No real visit or message was arranged.`,
  };
}

export async function saveCallback(ctx: VoiceContext, service?: ServiceTypeRow): Promise<VoiceReply> {
  const { state: s, clinic, callId, now, repo } = ctx;
  if (!s.request || !s.phone || !s.callbackConsent || s.stage !== "callbackConfirm" || !mayWrite(ctx)) return blocked(ctx);
  const calendar = voiceCalendar(clinic);
  const opening = calendar?.nextOpening(now);
  const roster = await repo.listStaffProfiles(clinic.id).catch(() => []);
  const staffed = roster.some(person => person.clinicId === clinic.id && person.isActive && ["reception", "owner", "admin"].includes(person.role));
  if (!calendar || !opening || !staffed) {
    s.approval = undefined;
    return { reply: "I can’t verify staff coverage for a callback, so I haven’t saved one. Please contact the practice directly." };
  }
  const plan = planBooking({
    bookingMode: "callback_queue", hours: calendar.on(sastDateOf(opening)),
    service: { durationMinutes: 20, bufferMinutes: 0 }, existing: [], now: opening,
    callbackSlaMinutes: clinic.default_callback_sla_minutes,
  });
  if (plan.kind !== "callback_request" || !plan.responseDueAt) return blocked(ctx);
  const purpose = {
    new_appointment: "New appointment", general_callback: "Reception callback",
    medication_enquiry: "Medication enquiry · staff only", reschedule: "Existing visit · verify authority",
  }[s.request];
  const window = s.request === "new_appointment" ? labelPreference(s.preference) : null;
  const language = { en: "English", tn: "Setswana", mixed: "English and Setswana" }[s.language];
  const note = [purpose, window && service?.name, window, language, "Phone only", "Reception to review"].filter(Boolean).join(" · ");
  const key = buildIdempotencyKey(callId, "callback_request");
  const urgencyFlag = s.request === "medication_enquiry" ? "medication_staff_only" : "routine";
  let row: CallbackRequestRow | undefined;
  if (!mayWrite(ctx)) return blocked(ctx);
  try {
    row = (await repo.createCallback({
      clinicId: clinic.id, idempotencyKey: key, source: "voice_ai", requestType: s.request,
      callerName: null, callerPhoneE164: s.phone, preferredLanguage: s.language,
      preferredWindow: window, isAfterHours: opening.getTime() > now.getTime(), urgencyFlag,
      responseDueAt: plan.responseDueAt.toISOString(), staffNote: note,
    })).callback;
  } catch {
    row = await repo.listCallbacks(clinic.id).then(rows => rows.find(c => c.idempotency_key === key)).catch(() => undefined);
  }
  if (!row?.id || row.clinic_id !== clinic.id || row.request_type !== s.request || row.idempotency_key !== key
      || row.caller_phone_e164 !== s.phone || row.urgency_flag !== urgencyFlag || row.source !== "voice_ai"
      || row.preferred_window !== window) return uncertain(ctx);
  s.stage = "done";
  s.approval = undefined;
  const saved = window ? `I’ve logged a demo request for ${window}. You don’t have an appointment yet.` : "I’ve logged a demo callback request for reception.";
  const target = row.response_due_at ? ` The team’s demo response target is ${formatSastLabel(new Date(row.response_due_at))}.` : "";
  return { outcome: "callback", callbackId: row.id, dueAt: row.response_due_at, reply: saved + target + " Nobody will call in real life." };
}
