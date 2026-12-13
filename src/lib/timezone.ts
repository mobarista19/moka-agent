/**
 * Africa/Johannesburg (SAST) business-hours maths.
 *
 * South Africa is UTC+2 all year and has had no daylight saving since 1944, so
 * every conversion here is plain arithmetic on epoch milliseconds. Nothing in
 * this file reads the host machine's timezone (no `getHours()`, no
 * `toLocaleString()` without a zone), so results are identical on a developer
 * laptop, a Vercel server in Frankfurt and a CI runner in Oregon.
 *
 * Storage rule: everything in the database is UTC `timestamptz`; this module
 * converts to/from Johannesburg wall-clock time at the edges.
 */

export const CLINIC_TIMEZONE = "Africa/Johannesburg" as const;
export const SAST_OFFSET_MINUTES = 120;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const SAST_OFFSET_MS = SAST_OFFSET_MINUTES * MS_PER_MINUTE;

export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type DayKey = (typeof DAY_KEYS)[number];

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** A calendar date on the Johannesburg wall clock. `month` is 1-12. */
export interface SastDate {
  year: number;
  month: number;
  day: number;
}

/** Johannesburg wall-clock breakdown of an instant. */
export interface SastParts extends SastDate {
  hour: number;
  minute: number;
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  dayKey: DayKey;
}

/** One opening window in minutes after midnight, `[openMinute, closeMinute)`. */
export interface OpenWindow {
  openMinute: number;
  closeMinute: number;
}

export type BusinessHours = Record<DayKey, OpenWindow[]>;

/** A concrete UTC time range, `[startsAt, endsAt)`. */
export interface TimeRange {
  startsAt: Date;
  endsAt: Date;
}

// ---------------------------------------------------------------------------
// Parsing business_hours_json
// ---------------------------------------------------------------------------

export class BusinessHoursError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BusinessHoursError";
  }
}

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "08:30" -> 510. "24:00" is accepted as an end-of-day close. */
export function parseHHMM(value: string): number {
  if (value === "24:00") return 24 * 60;
  const m = HHMM.exec(value);
  if (!m) throw new BusinessHoursError(`Invalid time "${value}" (expected HH:MM)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Parse the clinic `business_hours_json` shape:
 *   { "mon": [{"open":"08:00","close":"17:00"}], ..., "sun": [] }
 * Missing days are treated as closed. Throws on malformed or overlapping data,
 * so a typo in settings can never silently open the clinic 24/7.
 */
export function parseBusinessHours(input: unknown): BusinessHours {
  const result = {} as BusinessHours;
  for (const key of DAY_KEYS) result[key] = [];

  if (input === null || input === undefined) return result;
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new BusinessHoursError("business_hours_json must be an object keyed by day");
  }

  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(DAY_KEYS as readonly string[]).includes(key)) {
      throw new BusinessHoursError(`Unknown day key "${key}"`);
    }
  }

  for (const key of DAY_KEYS) {
    const raw = record[key];
    if (raw === undefined || raw === null) continue;
    if (!Array.isArray(raw)) {
      throw new BusinessHoursError(`Hours for "${key}" must be an array`);
    }
    const windows: OpenWindow[] = raw.map((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) {
        throw new BusinessHoursError(`Invalid window for "${key}"`);
      }
      const { open, close } = entry as { open?: unknown; close?: unknown };
      if (typeof open !== "string" || typeof close !== "string") {
        throw new BusinessHoursError(`Window for "${key}" needs "open" and "close" strings`);
      }
      const openMinute = parseHHMM(open);
      const closeMinute = parseHHMM(close);
      if (closeMinute <= openMinute) {
        throw new BusinessHoursError(`"${key}" closes (${close}) at or before it opens (${open})`);
      }
      return { openMinute, closeMinute };
    });
    windows.sort((a, b) => a.openMinute - b.openMinute);
    for (let i = 1; i < windows.length; i++) {
      if (windows[i]!.openMinute < windows[i - 1]!.closeMinute) {
        throw new BusinessHoursError(`Overlapping windows on "${key}"`);
      }
    }
    result[key] = windows;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Instant <-> Johannesburg wall clock
// ---------------------------------------------------------------------------

/** Break an instant into Johannesburg calendar/clock parts. */
export function toSast(instant: Date): SastParts {
  const ms = instant.getTime();
  if (Number.isNaN(ms)) throw new RangeError("Invalid Date");
  // Shift the instant by +2h and then read it with the UTC getters.
  const shifted = new Date(ms + SAST_OFFSET_MS);
  const weekday = shifted.getUTCDay();
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday,
    dayKey: DAY_KEYS[weekday]!,
  };
}

/** The UTC instant of a Johannesburg wall-clock time. Day/hour overflow rolls over. */
export function sastToUtc(date: SastDate, minutesAfterMidnight = 0): Date {
  const utcMs =
    Date.UTC(date.year, date.month - 1, date.day) +
    minutesAfterMidnight * MS_PER_MINUTE -
    SAST_OFFSET_MS;
  return new Date(utcMs);
}

/** Johannesburg calendar date + n days (n may be negative). */
export function addDaysSast(date: SastDate, days: number): SastDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day) + days * MS_PER_DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function sastDateOf(instant: Date): SastDate {
  const { year, month, day } = toSast(instant);
  return { year, month, day };
}

export function weekdayOf(date: SastDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

export function dayKeyOf(date: SastDate): DayKey {
  return DAY_KEYS[weekdayOf(date)]!;
}

export function isSameSastDate(a: SastDate, b: SastDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/** "2031-03-04" (Johannesburg date). */
export function formatSastDate(date: SastDate): string {
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

/** Deterministic label such as "Tue 4 Mar, 09:30" in Johannesburg time. */
export function formatSastLabel(instant: Date): string {
  const p = toSast(instant);
  return `${DAY_LABELS[p.weekday]} ${p.day} ${MONTH_LABELS[p.month - 1]}, ${formatMinutes(p.hour * 60 + p.minute)}`;
}

// ---------------------------------------------------------------------------
// Business-hours evaluation
// ---------------------------------------------------------------------------

/** Opening windows of one Johannesburg day as concrete UTC ranges. */
export function openRangesForDay(hours: BusinessHours, date: SastDate): TimeRange[] {
  return hours[dayKeyOf(date)].map((w) => ({
    startsAt: sastToUtc(date, w.openMinute),
    endsAt: sastToUtc(date, w.closeMinute),
  }));
}

/** True when `instant` falls inside an opening window. Open is inclusive, close exclusive. */
export function isWithinBusinessHours(hours: BusinessHours, instant: Date): boolean {
  const p = toSast(instant);
  const minute = p.hour * 60 + p.minute;
  // Seconds/ms past the minute still count as that minute, so 16:59:59 is open
  // and 17:00:00 is closed.
  return hours[p.dayKey].some((w) => minute >= w.openMinute && minute < w.closeMinute);
}

export function isAfterHours(hours: BusinessHours, instant: Date): boolean {
  return !isWithinBusinessHours(hours, instant);
}

/**
 * The next instant at which the practice is open, at or after `from`.
 * Returns `from` itself when already open. Null if never open in `lookaheadDays`.
 */
export function nextOpeningTime(
  hours: BusinessHours,
  from: Date,
  lookaheadDays = 14,
): Date | null {
  if (isWithinBusinessHours(hours, from)) return from;
  const today = sastDateOf(from);
  for (let i = 0; i <= lookaheadDays; i++) {
    const date = addDaysSast(today, i);
    for (const range of openRangesForDay(hours, date)) {
      if (range.startsAt.getTime() >= from.getTime()) return range.startsAt;
    }
  }
  return null;
}

export interface SlotRangeOptions {
  /** Appointment length. */
  durationMinutes: number;
  /** Distance between slot starts. Defaults to `durationMinutes`. */
  stepMinutes?: number;
}

/**
 * Deterministic slot grid for ONE Johannesburg day. Slots start at the opening
 * time of each window, advance by `stepMinutes`, and must end by the closing
 * time (a 30-minute slot cannot start at 16:45 if the practice closes at 17:00).
 */
export function generateDaySlots(
  hours: BusinessHours,
  date: SastDate,
  options: SlotRangeOptions,
): TimeRange[] {
  const { durationMinutes } = options;
  const step = options.stepMinutes ?? durationMinutes;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new RangeError("durationMinutes must be a positive integer");
  }
  if (!Number.isInteger(step) || step <= 0) {
    throw new RangeError("stepMinutes must be a positive integer");
  }

  const slots: TimeRange[] = [];
  for (const w of hours[dayKeyOf(date)]) {
    for (let start = w.openMinute; start + durationMinutes <= w.closeMinute; start += step) {
      slots.push({
        startsAt: sastToUtc(date, start),
        endsAt: sastToUtc(date, start + durationMinutes),
      });
    }
  }
  return slots;
}

/** Slot grids for `days` consecutive Johannesburg days starting at `startDate`. */
export function generateSlotRange(
  hours: BusinessHours,
  startDate: SastDate,
  days: number,
  options: SlotRangeOptions,
): TimeRange[] {
  const all: TimeRange[] = [];
  for (let i = 0; i < days; i++) {
    all.push(...generateDaySlots(hours, addDaysSast(startDate, i), options));
  }
  return all;
}

/** Does `[startsAt, endsAt)` sit entirely inside one opening window? */
export function isRangeWithinBusinessHours(hours: BusinessHours, range: TimeRange): boolean {
  const date = sastDateOf(range.startsAt);
  return openRangesForDay(hours, date).some(
    (open) =>
      range.startsAt.getTime() >= open.startsAt.getTime() &&
      range.endsAt.getTime() <= open.endsAt.getTime(),
  );
}
