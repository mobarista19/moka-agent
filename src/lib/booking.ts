/**
 * Pure booking logic: slot generation, conflict checks and fallback offers.
 *
 * No database, no clock, no network: every function takes `now` and the list of
 * existing appointments as arguments, so it is fully testable and Week 2 routes
 * can call it with rows read from Supabase.
 *
 * IMPORTANT: this module only DECIDES. The authoritative double-booking guard is
 * the Postgres exclusion constraint on `appointments` (error 23P01). Routes must
 * (1) use `planBooking` to pick a slot, (2) insert, and (3) on `23P01` call
 * `recommendAlternatives` again with a fresh read. Never confirm to a caller
 * before the insert has succeeded.
 */

import {
  type BusinessHours,
  type TimeRange,
  generateSlotRange,
  isRangeWithinBusinessHours,
  isWithinBusinessHours,
  nextOpeningTime,
  sastDateOf,
} from "./timezone";
import type { BookingMode } from "./safety";

const MS_PER_MINUTE = 60_000;

export interface ServiceSpec {
  durationMinutes: number;
  /** Cleaning-up time kept free after the visit. */
  bufferMinutes: number;
}

export interface ExistingAppointment {
  startsAt: Date;
  endsAt: Date;
  /** Only `confirmed` appointments block time (mirrors the DB constraint). */
  status: string;
}

export type Slot = TimeRange;

export const DEFAULT_LOOKAHEAD_DAYS = 14;
export const DEFAULT_MIN_LEAD_MINUTES = 30;

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * MS_PER_MINUTE);
}

/** Half-open overlap: [a.start, a.end) vs [b.start, b.end). Touching ranges do not overlap. */
export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

/**
 * Would `candidate` (plus its trailing buffer) collide with a confirmed appointment?
 */
export function hasConflict(
  candidate: TimeRange,
  existing: readonly ExistingAppointment[],
  bufferMinutes = 0,
): boolean {
  const occupied: TimeRange = {
    startsAt: candidate.startsAt,
    endsAt: addMinutes(candidate.endsAt, bufferMinutes),
  };
  return existing.some((appt) => appt.status === "confirmed" && rangesOverlap(occupied, appt));
}

export interface SlotSearchOptions {
  hours: BusinessHours;
  service: ServiceSpec;
  existing: readonly ExistingAppointment[];
  now: Date;
  /** Never offer a slot starting sooner than now + this. */
  minLeadMinutes?: number;
  /** Do not offer anything before this instant (e.g. the caller's requested time). */
  notBefore?: Date;
  /** How many Johannesburg days to scan. */
  days?: number;
  /** Distance between slot starts. Defaults to the service duration. */
  stepMinutes?: number;
  /** Stop after this many slots. */
  limit?: number;
}

/**
 * Open slots in chronological order. An overnight caller (e.g. 23:10) simply
 * gets tomorrow morning's slots because today's are already in the past; if
 * tomorrow is closed (Sunday) the first open day is used.
 */
export function generateAvailableSlots(options: SlotSearchOptions): Slot[] {
  const {
    hours,
    service,
    existing,
    now,
    minLeadMinutes = DEFAULT_MIN_LEAD_MINUTES,
    days = DEFAULT_LOOKAHEAD_DAYS,
    limit,
  } = options;

  const earliestMs = Math.max(
    addMinutes(now, minLeadMinutes).getTime(),
    options.notBefore?.getTime() ?? Number.NEGATIVE_INFINITY,
  );
  const startDate = sastDateOf(new Date(earliestMs));

  const grid = generateSlotRange(hours, startDate, days, {
    durationMinutes: service.durationMinutes,
    stepMinutes: options.stepMinutes ?? service.durationMinutes,
  });

  const result: Slot[] = [];
  for (const slot of grid) {
    if (slot.startsAt.getTime() < earliestMs) continue;
    if (hasConflict(slot, existing, service.bufferMinutes)) continue;
    result.push(slot);
    if (limit !== undefined && result.length >= limit) break;
  }
  return result;
}

export type UnavailableReason = "too_soon" | "outside_hours" | "conflict";

export type AvailabilityCheck =
  | { available: true; slot: Slot }
  | { available: false; reason: UnavailableReason };

export interface CheckSlotOptions {
  hours: BusinessHours;
  service: ServiceSpec;
  existing: readonly ExistingAppointment[];
  now: Date;
  startsAt: Date;
  minLeadMinutes?: number;
}

/** Is exactly this start time bookable right now? */
export function checkSlotAvailability(options: CheckSlotOptions): AvailabilityCheck {
  const { hours, service, existing, now, startsAt, minLeadMinutes = DEFAULT_MIN_LEAD_MINUTES } = options;
  const slot: Slot = { startsAt, endsAt: addMinutes(startsAt, service.durationMinutes) };

  if (startsAt.getTime() < addMinutes(now, minLeadMinutes).getTime()) {
    return { available: false, reason: "too_soon" };
  }
  if (!isRangeWithinBusinessHours(hours, slot)) {
    return { available: false, reason: "outside_hours" };
  }
  if (hasConflict(slot, existing, service.bufferMinutes)) {
    return { available: false, reason: "conflict" };
  }
  return { available: true, slot };
}

export interface AlternativesOptions {
  hours: BusinessHours;
  service: ServiceSpec;
  existing: readonly ExistingAppointment[];
  now: Date;
  /** The time the caller wanted. Alternatives are the next open slots after it. */
  requestedStart: Date;
  /** Defaults to 2. */
  count?: number;
  minLeadMinutes?: number;
  days?: number;
}

/**
 * The next `count` (default 2) open slots at or after the requested time.
 * Used when a requested slot is taken, outside hours, or when the database
 * rejects an insert with 23P01 because someone else booked it a moment earlier.
 */
export function recommendAlternatives(options: AlternativesOptions): Slot[] {
  const { requestedStart, count = 2, ...rest } = options;
  return generateAvailableSlots({ ...rest, notBefore: requestedStart, limit: count });
}

// ---------------------------------------------------------------------------
// Full plan for one caller
// ---------------------------------------------------------------------------

export interface CallbackPlan {
  kind: "callback_request";
  /** Why a callback instead of a booking. */
  because: "callback_queue_mode" | "no_availability";
  isAfterHours: boolean;
  /** When the practice next opens (null if it never does in the lookahead). */
  nextOpening: Date | null;
  /** When reception must have responded by. Null if it cannot be computed. */
  responseDueAt: Date | null;
}

export type BookingPlan =
  | { kind: "book"; slot: Slot; isAfterHours: boolean }
  | { kind: "offer_slots"; slots: Slot[]; isAfterHours: boolean }
  | { kind: "alternatives"; reason: UnavailableReason; alternatives: Slot[]; isAfterHours: boolean }
  | CallbackPlan;

export interface PlanBookingOptions {
  bookingMode: BookingMode;
  hours: BusinessHours;
  service: ServiceSpec;
  existing: readonly ExistingAppointment[];
  now: Date;
  /** A specific start the caller asked for, if any. */
  requestedStart?: Date;
  /** Callback SLA in minutes (clinic `default_callback_sla_minutes`). */
  callbackSlaMinutes?: number;
  /** How many slots to offer. Defaults to 2. */
  offerCount?: number;
  minLeadMinutes?: number;
}

function callbackPlan(
  options: PlanBookingOptions,
  because: CallbackPlan["because"],
  isAfterHours: boolean,
): CallbackPlan {
  const { hours, now, callbackSlaMinutes = 60 } = options;
  const nextOpening = nextOpeningTime(hours, now);
  // After hours, the response clock starts when the practice opens.
  const base = isAfterHours ? nextOpening : now;
  return {
    kind: "callback_request",
    because,
    isAfterHours,
    nextOpening,
    responseDueAt: base ? addMinutes(base, callbackSlaMinutes) : null,
  };
}

/**
 * Decide what Moka should do for a caller who wants an appointment.
 *
 * - `callback_queue`: never guess availability; log a callback request.
 * - `direct_booking` + specific time: book it if free, otherwise offer the next 2.
 * - `direct_booking` + no time: offer the next 2 open slots (tomorrow morning
 *   for overnight callers). If nothing is open, fall back to a callback.
 */
export function planBooking(options: PlanBookingOptions): BookingPlan {
  const { bookingMode, hours, now, requestedStart, offerCount = 2 } = options;
  const isAfterHours = !isWithinBusinessHours(hours, now);

  if (bookingMode === "callback_queue") {
    return callbackPlan(options, "callback_queue_mode", isAfterHours);
  }

  const search = {
    hours,
    service: options.service,
    existing: options.existing,
    now,
    minLeadMinutes: options.minLeadMinutes,
  };

  if (requestedStart) {
    const check = checkSlotAvailability({ ...search, startsAt: requestedStart });
    if (check.available) return { kind: "book", slot: check.slot, isAfterHours };

    const alternatives = recommendAlternatives({ ...search, requestedStart, count: offerCount });
    if (alternatives.length === 0) return callbackPlan(options, "no_availability", isAfterHours);
    return { kind: "alternatives", reason: check.reason, alternatives, isAfterHours };
  }

  const slots = generateAvailableSlots({ ...search, limit: offerCount });
  if (slots.length === 0) return callbackPlan(options, "no_availability", isAfterHours);
  return { kind: "offer_slots", slots, isAfterHours };
}

// ---------------------------------------------------------------------------
// Idempotency + database error helpers (used by Week 2 routes)
// ---------------------------------------------------------------------------

/** "<provider call id>:<action>" - retries of the same call/action collide on purpose. */
export function buildIdempotencyKey(externalId: string, action: string): string {
  const id = externalId.trim();
  const act = action.trim();
  if (!id || !act) throw new RangeError("externalId and action are required");
  return `${id}:${act}`;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/** Postgres exclusion_violation: someone else holds that slot. */
export function isOverlapError(error: unknown): boolean {
  return errorCode(error) === "23P01";
}

/** Postgres unique_violation: this idempotency key was already used (a retry). */
export function isDuplicateError(error: unknown): boolean {
  return errorCode(error) === "23505";
}
