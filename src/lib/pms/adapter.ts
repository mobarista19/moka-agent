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
 *   3. A clean `PmsAdapter` interface so a future VeriClaim / GoodX / Healthbridge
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

/**
 * Formats a clean, structured plain-text block ready to paste into VeriClaim
 * diary notes or patient registration. Intentionally contains NO clinical notes,
 * SA ID numbers, or medical aid membership numbers.
 */
export function formatForVericlaimClipboard(input: VericlaimCopyInput): string {
  const lines = [
    `Patient: ${input.patientName}`,
    `Phone: ${input.phoneE164}`,
    `Payment: ${formatPaymentLabel(input.paymentType, input.medicalAidScheme)}`,
  ];
  if (input.visitLabel) lines.push(`Visit: ${input.visitLabel}`);
  if (input.slotLabelSast) lines.push(`Time (SAST): ${input.slotLabelSast}`);
  if (input.source) lines.push(`Source: Moka (${input.source})`);
  return lines.join("\n");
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
