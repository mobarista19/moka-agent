/**
 * VeriClaim / Practice Management Software (PMS) Bridge.
 *
 * MediCharge (VeriClaim) does not offer a public self-service API today; partner
 * sync requires direct accreditation (technical@vericlaim.co.za).
 *
 * Until a partner API key is granted, Moka provides a zero-friction Reception Bridge:
 *   1. Quick-launch button directly to the clinic's VeriClaim portal URL.
 *   2. 1-click "Copy for VeriClaim" structured summary so reception pastes patient
 *      details straight into VeriClaim without re-typing.
 *   3. Presets for other SA systems (GoodX, Healthbridge, Elixir Live, MedEDI) or
 *      a custom PMS, plus an optional clipboard template.
 *   4. A clean `PmsAdapter` interface so a future VeriClaim / GoodX / Healthbridge
 *      API snaps in without rewriting the dashboard or booking routes.
 */

import type { PaymentType } from "../supabase/types";

export const SA_MEDICAL_AID_SCHEMES = [
  "Discovery Health",
  "GEMS",
  "Bonitas",
  "Momentum Health",
  "Bestmed",
  "Medihelp",
  "Fedhealth",
  "Polmed",
  "Bankmed",
  "Other",
] as const;

export interface VericlaimCopyInput {
  patientName: string;
  phoneE164: string;
  paymentType: PaymentType;
  medicalAidScheme?: string | null;
  visitLabel?: string | null;
  slotLabelSast?: string | null;
  source?: string | null;
}

export function formatPaymentLabel(paymentType: PaymentType, scheme?: string | null): string {
  if (paymentType === "cash") return "Cash / Private Pay";
  if (paymentType === "medical_aid") {
    return scheme?.trim() ? `Medical Aid — ${scheme.trim()}` : "Medical Aid (confirm scheme at desk)";
  }
  return "Payment method unconfirmed";
}

/** Supported South African PMS presets for the Reception Bridge. */
export type PmsPresetId = "vericlaim" | "goodx" | "healthbridge" | "elixirlive" | "mededi" | "custom" | "none";

export interface PmsPreset {
  id: PmsPresetId;
  name: string;
  portalUrl: string | null;
  description: string;
}

export const SA_PMS_PRESETS: Readonly<Record<PmsPresetId, PmsPreset>> = {
  vericlaim: {
    id: "vericlaim",
    name: "VeriClaim",
    portalUrl: "https://www.vericlaim.co.za",
    description: "MediCharge VeriClaim — Quick-Link + clipboard bridge until partner API access is granted.",
  },
  goodx: {
    id: "goodx",
    name: "GoodX",
    portalUrl: "https://www.goodx.co.za",
    description: "GoodX practice management — paste Moka summaries into the GoodX diary or patient file.",
  },
  healthbridge: {
    id: "healthbridge",
    name: "Healthbridge",
    portalUrl: "https://my.healthbridge.co.za",
    description: "Healthbridge cloud PMS — paste Moka summaries into the Healthbridge visit or claim screen.",
  },
  elixirlive: {
    id: "elixirlive",
    name: "Elixir Live",
    portalUrl: "https://www.elixirlive.co.za",
    description: "Elixir Live (Healthbridge/Medemass) — paste Moka summaries into the billing workflow.",
  },
  mededi: {
    id: "mededi",
    name: "MedEDI",
    portalUrl: "https://www.mededi.co.za",
    description: "MedEDI claims switching — paste Moka summaries into the MedEDI claim capture screen.",
  },
  custom: {
    id: "custom",
    name: "Custom PMS",
    portalUrl: null,
    description: "Any other practice system — set your own portal URL and clipboard template.",
  },
  none: {
    id: "none",
    name: "None (Moka Standalone)",
    portalUrl: null,
    description: "No external PMS — Moka is the practice's front-desk system of record.",
  },
};

const NONE_ALIASES = new Set(["none", "none (moka standalone)", "standalone"]);

/**
 * Resolves a clinic's stored `pms_name` to a preset. Blank -> VeriClaim (the
 * historical default), "none"/"standalone" -> none, unknown names -> custom.
 */
export function resolvePmsPreset(pmsName: string | null | undefined): PmsPreset {
  const key = pmsName?.trim().toLowerCase() ?? "";
  if (!key) return SA_PMS_PRESETS.vericlaim;
  if (NONE_ALIASES.has(key)) return SA_PMS_PRESETS.none;
  for (const preset of Object.values(SA_PMS_PRESETS)) {
    if (preset.id === key || preset.name.toLowerCase() === key) return preset;
  }
  return SA_PMS_PRESETS.custom;
}

/** False only when the clinic runs Moka standalone (no external PMS). */
export function isPmsEnabled(pmsName: string | null | undefined): boolean {
  return resolvePmsPreset(pmsName).id !== "none";
}

/** Clipboard input plus optional (non-clinical-note) checkout handoff fields. */
export interface PmsCopyInput extends VericlaimCopyInput {
  tariffCode?: string | null;
  icd10Code?: string | null;
  sickNoteStatus?: string | null;
  scriptStatus?: string | null;
  followUpNote?: string | null;
}

export const DEFAULT_PMS_CLIPBOARD_TEMPLATE = [
  "Patient: {{patientName}}",
  "Phone: {{phone}}",
  "Payment: {{payment}}",
  "Visit: {{visit}}",
  "Time (SAST): {{time}}",
  "Source: Moka ({{source}})",
  "Tariff: {{tariff}}",
  "ICD-10: {{icd10}}",
  "Sick Note: {{sickNote}}",
  "Script: {{script}}",
  "Follow-up: {{followUp}}",
].join("\n");

const TOKEN_RE = /\{\{\s*([a-zA-Z0-9]+)\s*\}\}/g;

function clean(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Formats a structured plain-text block ready to paste into the clinic's PMS
 * (VeriClaim, GoodX, Healthbridge, ...). Intentionally contains NO clinical
 * notes, SA ID numbers, or medical aid membership numbers: the input type has
 * no such fields, and unknown template tokens are substituted with "".
 */
export function formatForPmsClipboard(
  input: PmsCopyInput,
  config?: { pmsName?: string | null; customTemplate?: string | null },
): string {
  const template = config?.customTemplate?.trim();
  if (template) {
    const values: Record<string, string> = {
      patientName: clean(input.patientName),
      phone: clean(input.phoneE164),
      payment: formatPaymentLabel(input.paymentType, input.medicalAidScheme),
      visit: clean(input.visitLabel),
      time: clean(input.slotLabelSast),
      source: clean(input.source),
      tariff: clean(input.tariffCode),
      icd10: clean(input.icd10Code),
      sickNote: clean(input.sickNoteStatus),
      script: clean(input.scriptStatus),
      followUp: clean(input.followUpNote),
      pmsName: config?.pmsName?.trim() ? resolvePmsPresetName(config.pmsName) : "",
    };
    const out: string[] = [];
    for (const line of template.split(/\r?\n/)) {
      const tokens = [...line.matchAll(TOKEN_RE)].map((m) => m[1] ?? "");
      if (tokens.length > 0 && tokens.every((t) => !values[t])) continue;
      out.push(line.replace(TOKEN_RE, (_m, t: string) => values[t] ?? "").trimEnd());
    }
    return out.join("\n").trim();
  }

  const lines = [
    `Patient: ${input.patientName}`,
    `Phone: ${input.phoneE164}`,
    `Payment: ${formatPaymentLabel(input.paymentType, input.medicalAidScheme)}`,
  ];
  if (input.visitLabel) lines.push(`Visit: ${input.visitLabel}`);
  if (input.slotLabelSast) lines.push(`Time (SAST): ${input.slotLabelSast}`);
  if (input.source) lines.push(`Source: Moka (${input.source})`);
  if (clean(input.tariffCode)) lines.push(`Tariff: ${clean(input.tariffCode)}`);
  if (clean(input.icd10Code)) lines.push(`ICD-10: ${clean(input.icd10Code)}`);
  if (clean(input.sickNoteStatus)) lines.push(`Sick Note: ${clean(input.sickNoteStatus)}`);
  if (clean(input.scriptStatus)) lines.push(`Script: ${clean(input.scriptStatus)}`);
  if (clean(input.followUpNote)) lines.push(`Follow-up: ${clean(input.followUpNote)}`);
  return lines.join("\n");
}

function resolvePmsPresetName(pmsName: string): string {
  const preset = resolvePmsPreset(pmsName);
  return preset.id === "custom" ? pmsName.trim() : preset.name;
}

/**
 * Formats a clean, structured plain-text block ready to paste into VeriClaim
 * diary notes or patient registration. Intentionally contains NO clinical notes,
 * SA ID numbers, or medical aid membership numbers.
 */
export function formatForVericlaimClipboard(input: VericlaimCopyInput): string {
  return formatForPmsClipboard(input);
}

/** Validates that a clinic's configured PMS portal URL is strictly http(s). */
export function sanitisePmsPortalUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface PmsSyncResult {
  mode: "link_bridge" | "partner_api";
  synced: boolean;
  message: string;
}

export interface PmsAdapter {
  readonly providerName: string;
  pushBookingNotice(payload: VericlaimCopyInput): Promise<PmsSyncResult>;
}

/** Default Phase 1 bridge until MediCharge/VeriClaim partner API access is granted. */
export class VericlaimLinkBridgeAdapter implements PmsAdapter {
  readonly providerName = "VeriClaim (Quick-Link Bridge)";

  async pushBookingNotice(): Promise<PmsSyncResult> {
    return {
      mode: "link_bridge",
      synced: false,
      message:
        "VeriClaim partner API not connected yet — use Quick-Link + Copy for VeriClaim in the dashboard (contact technical@vericlaim.co.za for partner API access).",
    };
  }
}
