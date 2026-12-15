/**
 * South African identity helpers: ID number parsing and phone normalisation.
 *
 * SA ID layout: YYMMDD SSSS C A Z
 *   YYMMDD  date of birth
 *   SSSS    gender sequence, 0000-4999 female, 5000-9999 male
 *   C       0 = SA citizen, 1 = permanent resident
 *   A       legacy digit (8 or 9), not interpreted
 *   Z       Luhn check digit
 *
 * Never log or audit the values handled here (POPIA).
 */

export type PatientSex = "female" | "male";

export interface SaIdResult {
  valid: boolean;
  /** ISO date (YYYY-MM-DD). Only set when the date part is a real date. */
  dateOfBirth?: string;
  sex?: PatientSex;
  /** True for citizens, false for permanent residents. */
  citizen?: boolean;
  reason?: string;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function isRealDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function iso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Validates a 13-digit SA ID. The century is inferred so the date of birth is
 * never in the future (2000s first, otherwise 1900s). `now` is injectable for tests.
 */
export function parseSaId(id: string, now: Date = new Date()): SaIdResult {
  const value = (id ?? "").replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(value)) {
    return { valid: false, reason: "An SA ID number has 13 digits." };
  }

  const yy = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const today = iso(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());

  let year = 2000 + yy;
  if (!isRealDate(year, month, day) || iso(year, month, day) > today) year = 1900 + yy;
  if (!isRealDate(year, month, day)) {
    return { valid: false, reason: "The date of birth in this ID is not a real date." };
  }
  const dateOfBirth = iso(year, month, day);
  if (dateOfBirth > today) {
    return { valid: false, reason: "The date of birth in this ID is in the future." };
  }

  const citizenDigit = value[10];
  if (citizenDigit !== "0" && citizenDigit !== "1") {
    return { valid: false, reason: "The citizenship digit must be 0 or 1." };
  }
  if (!luhnValid(value)) {
    return { valid: false, reason: "The check digit does not match. Re-check the number." };
  }

  return {
    valid: true,
    dateOfBirth,
    sex: Number(value.slice(6, 10)) < 5000 ? "female" : "male",
    citizen: citizenDigit === "0",
  };
}

/** Whole years between an ISO date of birth and `now`; null for bad input. */
export function ageFromDateOfBirth(dateOfBirth: string, now: Date = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = now.getUTCFullYear() - y;
  const beforeBirthday = now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

/**
 * Normalises a South African cellphone number typed as 082 123 4567,
 * 27821234567 or +27 82 123 4567 to E.164 (+27821234567). Other
 * international numbers already starting with + are only stripped of
 * separators. Returns null when the result is not a plausible E.164 number.
 */
export function normaliseSaPhone(input: string): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("+")) {
    digits = `+${digits.slice(1).replace(/\+/g, "")}`;
  } else if (digits.startsWith("27") && digits.length === 11) {
    digits = `+${digits}`;
  } else if (digits.startsWith("0") && digits.length === 10) {
    digits = `+27${digits.slice(1)}`;
  } else {
    return null;
  }
  if (digits.startsWith("+27") && digits.length !== 12) return null;
  return /^\+[1-9]\d{8,14}$/.test(digits) ? digits : null;
}
