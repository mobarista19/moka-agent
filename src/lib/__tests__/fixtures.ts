/** Shared FICTIONAL test fixtures. No real clinics, people or numbers. */
import { parseBusinessHours } from "../timezone";

export const SANDBOX_HOURS_JSON = {
  mon: [{ open: "08:00", close: "17:00" }],
  tue: [{ open: "08:00", close: "17:00" }],
  wed: [{ open: "08:00", close: "17:00" }],
  thu: [{ open: "08:00", close: "17:00" }],
  fri: [{ open: "08:00", close: "16:00" }],
  sat: [{ open: "08:00", close: "12:00" }],
  sun: [],
};

export const hours = parseBusinessHours(SANDBOX_HOURS_JSON);

/** An instant from a Johannesburg wall-clock ISO string, e.g. at("2031-03-04T09:00"). */
export function at(localIso: string): Date {
  return new Date(`${localIso}:00+02:00`);
}
