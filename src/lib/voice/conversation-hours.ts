/** Optional date overrides for a voice sandbox. Dates are always Johannesburg dates.
 * The shared weekly hours parser validates every replacement, including split windows.
 * Invalid JSON or windows disable writes instead of silently opening a practice.
 */
import { DEFAULT_LOOKAHEAD_DAYS } from "../booking";
import type { ClinicRow } from "../supabase/types";
import {
  addDaysSast, dayKeyOf, formatMinutes, formatSastDate, isWithinBusinessHours,
  openRangesForDay, parseBusinessHours, sastDateOf, type BusinessHours, type SastDate,
} from "../timezone";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function voiceCalendar(clinic: ClinicRow) {
  try {
    const normal = parseBusinessHours(clinic.business_hours_json);
    const overrides = new Map<string, BusinessHours>();
    const raw = process.env.MOKA_VOICE_HOURS_EXCEPTIONS;
    if (raw?.trim()) {
      const all: unknown = JSON.parse(raw);
      if (!object(all)) return;
      const dates = all[clinic.slug];
      if (dates !== undefined) {
        if (!object(dates)) return;
        for (const [iso, windows] of Object.entries(dates)) {
          if (!/^\d{4}-\d\d-\d\d$/.test(iso) || !Array.isArray(windows)) return;
          const date = sastDateOf(new Date(iso + "T10:00:00Z"));
          if (formatSastDate(date) !== iso) return;
          overrides.set(iso, parseBusinessHours({ [dayKeyOf(date)]: windows }));
        }
      }
    }
    const on = (date: SastDate) => overrides.get(formatSastDate(date)) ?? normal;
    function nextOpening(now: Date) {
      const today = sastDateOf(now);
      if (isWithinBusinessHours(on(today), now)) return now;
      for (let i = 0; i <= DEFAULT_LOOKAHEAD_DAYS; i++) {
        const date = addDaysSast(today, i);
        const opening = openRangesForDay(on(date), date).find(window => window.startsAt >= now);
        if (opening) return opening.startsAt;
      }
      return null;
    }
    function hoursLabel(iso: string) {
      const date = sastDateOf(new Date(iso + "T10:00:00Z"));
      const ranges = on(date)[dayKeyOf(date)];
      return ranges.length ? ranges.map(w => `${formatMinutes(w.openMinute)} to ${formatMinutes(w.closeMinute)}`).join(" and ") : "closed";
    }
    return { on, nextOpening, hoursLabel };
  } catch {
    return undefined;
  }
}

export function isVoiceAfterHours(clinic: ClinicRow, now: Date): boolean {
  const calendar = voiceCalendar(clinic);
  return !calendar || !isWithinBusinessHours(calendar.on(sastDateOf(now)), now);
}
