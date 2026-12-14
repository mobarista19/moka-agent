/**
 * The practice facts the agent may state. Everything comes from the clinic's own
 * settings, so the agent never has to guess opening hours, services or links.
 * Anything not listed here is handed to the reception team.
 */

import type { ClinicRow, ServiceTypeRow } from "../supabase/types";
import { type BusinessHours, DAY_KEYS, formatMinutes, parseBusinessHours } from "../timezone";

const DAY_NAMES: Record<(typeof DAY_KEYS)[number], string> = {
  sun: "Sunday",
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
};

const WEEK_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export interface PracticeFacts {
  clinicName: string;
  city: string | null;
  /** One line per day, e.g. "Monday: 08:00-17:00". */
  hoursLines: string[];
  /** Short summary such as "Mon-Thu 08:00-17:00, Fri 08:00-16:00, Sat 08:30-12:30, closed Sun". */
  hoursSummary: string;
  services: string[];
  bookingPath: string;
  consultFeeZar: number | null;
}

function dayWindows(hours: BusinessHours, day: (typeof WEEK_ORDER)[number]): string {
  const windows = hours[day];
  if (windows.length === 0) return "closed";
  return windows.map((w) => `${formatMinutes(w.openMinute)}-${formatMinutes(w.closeMinute)}`).join(", ");
}

const SHORT: Record<(typeof WEEK_ORDER)[number], string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

/** Group consecutive days with identical hours: "Mon-Thu 08:00-17:00, ..." */
export function summariseHours(hours: BusinessHours): string {
  const groups: Array<{ from: string; to: string; text: string }> = [];
  for (const day of WEEK_ORDER) {
    const text = dayWindows(hours, day);
    const last = groups[groups.length - 1];
    if (last && last.text === text) {
      last.to = SHORT[day];
    } else {
      groups.push({ from: SHORT[day], to: SHORT[day], text });
    }
  }
  return groups
    .map((g) => {
      const days = g.from === g.to ? g.from : `${g.from}-${g.to}`;
      return g.text === "closed" ? `closed ${days}` : `${days} ${g.text}`;
    })
    .join(", ");
}

export function buildPracticeFacts(clinic: ClinicRow, services: readonly ServiceTypeRow[]): PracticeFacts {
  const hours = parseBusinessHours(clinic.business_hours_json);
  return {
    clinicName: clinic.name,
    city: clinic.city,
    hoursLines: WEEK_ORDER.map((d) => `${DAY_NAMES[d]}: ${dayWindows(hours, d)}`),
    hoursSummary: summariseHours(hours),
    services: services.filter((s) => s.is_active && s.is_bookable_online).map((s) => s.name),
    bookingPath: `/book/${clinic.slug}`,
    consultFeeZar: clinic.default_consult_fee_zar > 0 ? clinic.default_consult_fee_zar : null,
  };
}

/** The facts block given to the language model. */
export function practiceFactsText(facts: PracticeFacts): string {
  const lines = [
    `Practice name: ${facts.clinicName}`,
    facts.city ? `City: ${facts.city}` : null,
    `Opening hours (South African time): ${facts.hoursLines.join("; ")}`,
    facts.services.length > 0 ? `Services patients can book: ${facts.services.join(", ")}` : null,
    `Online booking page: ${facts.bookingPath}`,
    facts.consultFeeZar !== null
      ? `Standard consultation fee: R${facts.consultFeeZar} (final amount depends on the visit; medical aid cover is confirmed by reception)`
      : null,
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}
