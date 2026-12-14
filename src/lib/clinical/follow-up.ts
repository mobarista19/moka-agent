/**
 * Follow-up planning: the clinician picks "follow-up in N weeks", and either
 * the clinician (with the patient in the room) or reception at checkout books
 * a slot in that week.
 *
 * Pure functions only — no clock, no database — so routes and tests pass in
 * `now`, business hours and the existing appointments.
 */

import { hasConflict, type ExistingAppointment, type ServiceSpec } from "../booking";
import {
  type BusinessHours,
  type SastDate,
  addDaysSast,
  formatMinutes,
  formatSastDate,
  generateDaySlots,
  sastDateOf,
  toSast,
  weekdayOf,
} from "../timezone";

/** Follow-up intervals the clinician can tap. */
export const FOLLOW_UP_WEEK_OPTIONS = [1, 2, 3, 4, 6] as const;
export const MAX_FOLLOW_UP_WEEKS = 12;

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidFollowUpWeeks(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_FOLLOW_UP_WEEKS;
}

/** "1 week" / "3 weeks". */
export function formatFollowUpWeeks(weeks: number): string {
  return `${weeks} week${weeks === 1 ? "" : "s"}`;
}

/** Parses "YYYY-MM-DD" into a Johannesburg calendar date, or null. */
export function parseIsoDate(value: string | null | undefined): SastDate | null {
  if (!value) return null;
  const m = ISO_DATE_RE.exec(value.trim());
  if (!m) return null;
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  // Round-trip to reject 2031-02-31 and friends.
  return formatSastDate(addDaysSast(date, 0)) === value.trim() ? date : null;
}

/** The SAST calendar date `weeks` weeks after `from`. */
export function followUpDueDate(from: Date, weeks: number): string {
  return formatSastDate(addDaysSast(sastDateOf(from), weeks * 7));
}

/** Monday of the week containing `date`. */
export function mondayOf(date: SastDate): SastDate {
  const weekday = weekdayOf(date); // 0 = Sunday
  return addDaysSast(date, weekday === 0 ? -6 : 1 - weekday);
}

/** "Tue 22 Dec" for a "YYYY-MM-DD" string (falls back to the input). */
export function formatIsoDateShort(value: string): string {
  const d = parseIsoDate(value);
  if (!d) return value;
  return `${DAY_SHORT[weekdayOf(d)]} ${d.day} ${MONTH_SHORT[d.month - 1]}`;
}

export type LoadTone = "green" | "yellow" | "red";

/** Traffic-light tone for how full a day is (booked / capacity). */
export function loadTone(load: number): LoadTone {
  if (load >= 0.85) return "red";
  if (load >= 0.5) return "yellow";
  return "green";
}

export interface FreeSlot {
  startsAt: string;
  endsAt: string;
  /** "09:30" in Johannesburg time. */
  timeLabel: string;
}

export interface DayAvailability {
  /** "YYYY-MM-DD" (SAST). */
  date: string;
  /** "Tue 22 Dec". */
  label: string;
  isOpen: boolean;
  /** Bookable slots on the grid for the day (0 when closed). */
  capacity: number;
  /** Confirmed appointments starting that day. */
  booked: number;
  /** booked / capacity, clamped to 0..1. */
  load: number;
  tone: LoadTone;
  freeSlots: FreeSlot[];
}

export interface WeekAvailabilityOptions {
  hours: BusinessHours;
  service: ServiceSpec;
  existing: readonly ExistingAppointment[];
  now: Date;
  /** Any day in the wanted week; the week runs Monday → Sunday. */
  anchor: SastDate;
  minLeadMinutes?: number;
  days?: number;
}

/**
 * Per-day load and free slots for one Monday-to-Sunday week, so staff can see
 * how busy the practice is on each day before choosing a time.
 */
export function buildWeekAvailability(options: WeekAvailabilityOptions): DayAvailability[] {
  const { hours, service, existing, now, minLeadMinutes = 30, days = 7 } = options;
  const start = mondayOf(options.anchor);
  const earliestMs = now.getTime() + minLeadMinutes * 60_000;

  const confirmed = existing.filter((a) => a.status === "confirmed");
  const result: DayAvailability[] = [];

  for (let i = 0; i < days; i++) {
    const date = addDaysSast(start, i);
    const key = formatSastDate(date);
    const grid = generateDaySlots(hours, date, {
      durationMinutes: service.durationMinutes,
    });
    const booked = confirmed.filter((a) => formatSastDate(sastDateOf(a.startsAt)) === key).length;
    const freeSlots: FreeSlot[] = grid
      .filter((slot) => slot.startsAt.getTime() >= earliestMs && !hasConflict(slot, existing, service.bufferMinutes))
      .map((slot) => {
        const p = toSast(slot.startsAt);
        return {
          startsAt: slot.startsAt.toISOString(),
          endsAt: slot.endsAt.toISOString(),
          timeLabel: formatMinutes(p.hour * 60 + p.minute),
        };
      });
    const capacity = grid.length;
    const load = capacity === 0 ? 0 : Math.min(1, booked / capacity);
    result.push({
      date: key,
      label: `${DAY_SHORT[weekdayOf(date)]} ${date.day} ${MONTH_SHORT[date.month - 1]}`,
      isOpen: capacity > 0,
      capacity,
      booked,
      load,
      tone: loadTone(load),
      freeSlots,
    });
  }
  return result;
}
