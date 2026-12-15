/**
 * South African pharmacy presets + Phase 1 pharmacy dispatch (email/fax bridge).
 *
 * Phase 1 only builds a `mailto:` handoff for S0–S4 scripts: staff print the
 * script, physically wet-sign it, scan it and attach it to the email. S5/S6
 * (controlled) scripts are never dispatched electronically — the original
 * wet-signed paper script goes with the patient (SAPC / Reg 33).
 *
 * The dispatch payload deliberately carries NO clinical visit notes, NO SA ID
 * numbers and NO medical aid membership numbers.
 */

import { isControlledSchedule, type SaSchedule } from "./sa-medicines";

export type PharmacyChain = "clicks" | "dischem" | "courier" | "medirite" | "custom";

export interface SaPharmacy {
  id: string;
  name: string;
  chain: PharmacyChain;
  city: string;
  /** Dispensary email; "" when the chain publishes none, so staff type it in before sending. */
  email: string;
  phone: string;
  isCourier?: boolean;
}

export interface PreferredPharmacy {
  id?: string | null;
  name: string;
  email: string;
  phone?: string | null;
}

export const CUSTOM_PHARMACY_OPTION_ID = "custom";

export const SA_PHARMACIES: readonly SaPharmacy[] = [
  {
    id: "clicks-maponya",
    name: "Clicks Maponya Mall",
    chain: "clicks",
    city: "Soweto",
    email: "pharmacy.maponya@clicks.co.za",
    phone: "+27119384010",
  },
  {
    id: "clicks-sandton-city",
    name: "Clicks Sandton City",
    chain: "clicks",
    city: "Sandton",
    email: "pharmacy.sandtoncity@clicks.co.za",
    phone: "+27117842100",
  },
  {
    id: "clicks-rosebank",
    name: "Clicks Rosebank Mall",
    chain: "clicks",
    city: "Rosebank",
    email: "pharmacy.rosebank@clicks.co.za",
    phone: "+27114472200",
  },
  {
    id: "clicks-jabulani",
    name: "Clicks Jabulani Mall",
    chain: "clicks",
    city: "Soweto",
    email: "pharmacy.jabulani@clicks.co.za",
    phone: "+27119321500",
  },
  {
    id: "dischem-soweto",
    name: "Dis-Chem Soweto (Maponya)",
    chain: "dischem",
    city: "Soweto",
    email: "dispensary.soweto@dischem.co.za",
    phone: "+27119388200",
  },
  {
    id: "dischem-sandton-city",
    name: "Dis-Chem Sandton City",
    chain: "dischem",
    city: "Sandton",
    email: "dispensary.sandton@dischem.co.za",
    phone: "+27117841900",
  },
  {
    id: "dischem-rosebank",
    name: "Dis-Chem Rosebank",
    chain: "dischem",
    city: "Rosebank",
    email: "dispensary.rosebank@dischem.co.za",
    phone: "+27118804400",
  },
  {
    id: "courier-clicks-direct",
    name: "Clicks Direct Medicines",
    chain: "courier",
    city: "National Courier",
    email: "directmedicines@dirmed.co.za",
    phone: "+27861444555",
    isCourier: true,
  },
  {
    id: "courier-dischem-direct",
    name: "Dis-Chem Direct",
    chain: "courier",
    city: "National Courier",
    email: "documents@dischem.co.za",
    phone: "+27115892200",
    isCourier: true,
  },
  {
    id: "medirite-dobsonville",
    name: "Medirite Dobsonville",
    chain: "medirite",
    city: "Soweto",
    email: "dispensary.dobsonville@medirite.co.za",
    phone: "+27119882100",
  },
  {
    id: "medirite-benmore",
    name: "Medirite Benmore",
    chain: "medirite",
    city: "Sandton",
    email: "dispensary.benmore@medirite.co.za",
    phone: "+27117835500",
  },
  // Rustenburg (North West), checked 14 Dec 2026. Dis-Chem dispensary emails and
  // phones are as published on each store's own dischem.co.za page. Clicks
  // publishes pharmacy phones on clicks.co.za/store pages but no store email,
  // so the Clicks entries have an empty email for staff to fill in.
  {
    id: "dischem-rustenburg-waterfall-park",
    name: "Dis-Chem Rustenburg Waterfall Park",
    chain: "dischem",
    city: "Rustenburg",
    email: "rustenburgdispensary@dischem.co.za",
    phone: "+27145376480",
  },
  {
    id: "dischem-rustenburg-greystone-crossing",
    name: "Dis-Chem Greystone Crossing",
    chain: "dischem",
    city: "Rustenburg",
    email: "greystonedispensary@dischem.co.za",
    phone: "+27145410046",
  },
  {
    id: "dischem-rustenburg-north-mall",
    name: "Dis-Chem Rustenburg North Mall",
    chain: "dischem",
    city: "Rustenburg",
    email: "rustenburgnorthdispensary@dischem.co.za",
    phone: "+27145410100",
  },
  {
    id: "dischem-rustenburg-president-boulevard",
    name: "Dis-Chem President Boulevard",
    chain: "dischem",
    city: "Rustenburg",
    email: "presidentboulevarddispensary@dischem.co.za",
    phone: "+27145410150",
  },
  {
    id: "clicks-rustenburg",
    name: "Clicks Rustenburg",
    chain: "clicks",
    city: "Rustenburg",
    email: "",
    phone: "+27145929239",
  },
  {
    id: "clicks-rustenburg-waterfall-mall",
    name: "Clicks Waterfall Mall",
    chain: "clicks",
    city: "Rustenburg",
    email: "",
    phone: "+27145373586",
  },
  {
    id: "clicks-rustenburg-thabo-mbeki-road",
    name: "Clicks Thabo Mbeki Road",
    chain: "clicks",
    city: "Rustenburg",
    email: "",
    phone: "+27145235168",
  },
  {
    id: "clicks-rustenburg-boitekong",
    name: "Clicks Boitekong",
    chain: "clicks",
    city: "Rustenburg",
    email: "",
    phone: "+27145939249",
  },
  {
    id: "clicks-rustenburg-magaliesview",
    name: "Clicks Magaliesview",
    chain: "clicks",
    city: "Rustenburg",
    email: "",
    phone: "+27145940308",
  },
];

/** True when the preset carries a dispensary email that a script can be sent to. */
export function hasDispensaryEmail(pharmacy: Pick<SaPharmacy, "email">): boolean {
  return pharmacy.email.trim().length > 0;
}

/** Presets for Rustenburg, North West. */
export const RUSTENBURG_PHARMACIES: readonly SaPharmacy[] = SA_PHARMACIES.filter(
  (pharmacy) => pharmacy.city === "Rustenburg",
);

/** Case-insensitive search; name-prefix matches rank first. Blank query returns the first `limit`. */
export function searchSaPharmacies(query: string, limit = 10): SaPharmacy[] {
  const q = query.trim().toLowerCase();
  if (!q) return SA_PHARMACIES.slice(0, limit);
  const scored: { pharmacy: SaPharmacy; score: number; index: number }[] = [];
  SA_PHARMACIES.forEach((pharmacy, index) => {
    const name = pharmacy.name.toLowerCase();
    let score: number | null = null;
    if (name.startsWith(q)) score = 0;
    else if (name.includes(q)) score = 1;
    else if (pharmacy.chain.includes(q) || pharmacy.city.toLowerCase().includes(q)) score = 2;
    else if (pharmacy.email.toLowerCase().includes(q) || pharmacy.phone.includes(q)) score = 3;
    if (score !== null) scored.push({ pharmacy, score, index });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((s) => s.pharmacy);
}

export const S5_S6_DISPATCH_BLOCK_NOTICE =
  "Schedule 5/6 requires the original wet-signed paper script handed to the patient (SAPC / Reg 33). Direct paperless e-scripts require accredited AES (Phase 2).";

const PHASE1_DISPATCH_NOTICE =
  "Phase 1 pharmacy bridge: print the script, physically wet-sign it, then attach the scanned wet-signed script to this email before sending.";

export function evaluatePharmacyDispatch(schedule: SaSchedule): {
  allowed: boolean;
  schedule: SaSchedule;
  complianceNotice: string;
} {
  if (isControlledSchedule(schedule)) {
    return { allowed: false, schedule, complianceNotice: S5_S6_DISPATCH_BLOCK_NOTICE };
  }
  return { allowed: true, schedule, complianceNotice: PHASE1_DISPATCH_NOTICE };
}

export interface PharmacyDispatchInput {
  pharmacy: PreferredPharmacy;
  clinicName: string;
  practicePhone?: string | null;
  clinicianName: string;
  clinicianHpcsa?: string | null;
  clinicianBhf?: string | null;
  patientName: string;
  highestSchedule: SaSchedule;
  itemCount?: number;
  scriptDateSast: string;
}

export type PharmacyDispatchPayload =
  | { blocked: true; schedule: SaSchedule; complianceNotice: string }
  | {
      blocked: false;
      schedule: SaSchedule;
      to: string;
      subject: string;
      body: string;
      mailtoUrl: string;
      copyHeaderText: string;
    };

const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();

export function buildPharmacyDispatchPayload(input: PharmacyDispatchInput): PharmacyDispatchPayload {
  const schedule = input.highestSchedule;
  if (isControlledSchedule(schedule)) {
    return { blocked: true, schedule, complianceNotice: S5_S6_DISPATCH_BLOCK_NOTICE };
  }

  const to = clean(input.pharmacy.email);
  const pharmacyName = clean(input.pharmacy.name);
  const clinicName = clean(input.clinicName);
  const clinicianName = clean(input.clinicianName);
  const patientName = clean(input.patientName);
  const scriptDate = clean(input.scriptDateSast);
  const hpcsa = clean(input.clinicianHpcsa);
  const bhf = clean(input.clinicianBhf);
  const practicePhone = clean(input.practicePhone);
  const itemCount = input.itemCount && input.itemCount > 0 ? Math.floor(input.itemCount) : 0;

  const clinicianLine = [
    `Prescriber: ${clinicianName}`,
    hpcsa ? `HPCSA ${hpcsa}` : null,
    bhf ? `BHF ${bhf}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const headerLines = [
    `Practice: ${clinicName}`,
    clinicianLine,
    practicePhone ? `Practice verification phone: ${practicePhone}` : null,
    `To: ${pharmacyName} <${to}>`,
    `Patient: ${patientName}`,
    `Script date (SAST): ${scriptDate}`,
    `Highest schedule: ${schedule}`,
    itemCount > 0 ? `Items: ${itemCount}` : null,
    "Attached: scanned wet-signed script (Phase 1 fax/email bridge).",
  ].filter((line): line is string => Boolean(line));

  const copyHeaderText = headerLines.join("\n");
  const subject = `Prescription for ${patientName} — ${clinicName} (${scriptDate})`;
  const body = [
    `Dear ${pharmacyName} dispensary team,`,
    "",
    "Please find attached the scanned wet-signed prescription for the patient below.",
    "",
    copyHeaderText,
    "",
    `Please call ${practicePhone || "the practice"} to verify this prescription if needed.`,
    "",
    "Reminder: attach the scanned wet-signed script before sending.",
    "",
    "Kind regards,",
    clinicName,
  ].join("\n");

  const mailtoUrl = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return { blocked: false, schedule, to, subject, body, mailtoUrl, copyHeaderText };
}
