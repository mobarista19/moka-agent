/**
 * Voice provider boundary.
 *
 * Everything Moka needs from a voice vendor sits behind `VoiceProviderAdapter`,
 * so Retell can be swapped (or self-hosted later) without touching booking,
 * safety or database code. Week 1 ships the Retell implementation of the
 * CONFIG BUILDER + signature check only; the live webhook routes are Week 2.
 *
 * Non-negotiables enforced here, in code, for every agent Moka configures:
 *   - Africa/Johannesburg timezone
 *   - call recording OFF, minimal vendor data retention
 *   - AI disclosure + human opt-out as the opening line (HPCSA Booklet 20)
 *   - emergency interruption before any booking flow
 *   - after 2 failed attempts at a code-switched caller: never loop, never hang
 *     up; offer a human (staffed hours) or WhatsApp text
 *   - the staff transfer number can never equal the Twilio number (call loop)
 *
 * Sandbox: fictional clinics only. Real callers need Gate B.
 */

import { verifyRetellSignature } from "../webhook-auth";
import { buildAiDisclosure, type BookingMode, type Specialty } from "../safety";
import { CLINIC_TIMEZONE } from "../timezone";

export class VoiceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoiceConfigError";
  }
}

/** The subset of a `clinics` row the voice layer needs. */
export interface VoiceClinicInput {
  clinicId: string;
  clinicName: string;
  specialty: Specialty;
  timezone: string;
  bookingMode: BookingMode;
  twilioNumberE164: string | null;
  /** The clinic's own staffed line for live transfers. */
  directTransferNumberE164: string | null;
  /** Public https base URL of the Moka app, e.g. https://moka.example. */
  webhookBaseUrl: string;
}

export interface VoiceToolDefinition {
  name: "check_availability" | "book_appointment" | "create_callback_request";
  /** Path under `webhookBaseUrl`. */
  path: string;
  description: string;
}

export interface CodeSwitchingPolicy {
  /** Failed attempts to understand the caller before the safety net triggers. */
  maxFailedAttempts: 2;
  neverHangUpAbruptly: true;
  /** Offered in this order. */
  fallbackOrder: readonly ("human_transfer" | "whatsapp_text")[];
  /** Set `call_logs.code_switching_detected = true` when triggered. */
  logFlag: "code_switching_detected";
}

/** Provider-neutral agent definition. */
export interface VoiceAgentConfig {
  clinicId: string;
  agentName: string;
  timezone: typeof CLINIC_TIMEZONE;
  /** Hard-coded false in Phase 1. There is no option to turn it on. */
  recordingEnabled: false;
  /** Vendor-side retention of anything that is stored. */
  retentionDays: number;
  /** First thing the agent says. */
  openingMessage: string;
  /** Number to transfer to during staffed hours (never the Twilio number). */
  transferNumberE164: string | null;
  /** Rules the prompt must include verbatim. */
  promptRules: readonly string[];
  tools: readonly VoiceToolDefinition[];
  codeSwitching: CodeSwitchingPolicy;
  webhookUrl: string;
}

export const VOICE_RETENTION_DAYS = 7;

export const SAFETY_PROMPT_RULES: readonly string[] = [
  "You are Moka, an AI receptionist for a private practice. You are not a person and must say so at the start of every call.",
  "Never diagnose, never give medical advice, never reassure about symptoms, never comment on medicines or doses.",
  "If the caller mentions chest pain, difficulty breathing, heavy bleeding, fainting, stroke signs, a severe allergic reaction, thoughts of suicide, a baby with a high fever, or swelling that blocks swallowing or breathing: STOP all booking, tell them to hang up and dial 10177, 112, or Netcare 911 on 082 911, and end the topic. You cannot dial these numbers for them.",
  "Medicines, prescriptions and repeat scripts: say a staff member will contact them. Promise nothing. Create a callback request flagged medication_staff_only.",
  "Do not reveal or confirm anything about any patient, past visit or medicine. A phone number is not proof of identity.",
  "Tell a caller an appointment is confirmed ONLY after the book_appointment tool returns success. Otherwise it is a request, not a booking.",
  "If the practice is closed, first say no clinician is on call tonight and give the emergency numbers, then offer the next open slot or a callback.",
  "If the caller asks for a human at any point, arrange it immediately. Never argue, never disadvantage them.",
  "Make at most one write call per conversation step; never make the caller wait on WhatsApp or email.",
];

const CODE_SWITCHING_POLICY: CodeSwitchingPolicy = {
  maxFailedAttempts: 2,
  neverHangUpAbruptly: true,
  fallbackOrder: ["human_transfer", "whatsapp_text"],
  logFlag: "code_switching_detected",
};

const TOOLS: readonly VoiceToolDefinition[] = [
  {
    name: "check_availability",
    path: "/api/webhooks/retell/availability",
    description: "Get the next open appointment slots. Returns no patient information.",
  },
  {
    name: "book_appointment",
    path: "/api/webhooks/retell/book-appointment",
    description: "Book a confirmed slot. Only say 'confirmed' if this returns success.",
  },
  {
    name: "create_callback_request",
    path: "/api/webhooks/retell/callback-request",
    description: "Save a callback request when booking is not possible or not wanted.",
  },
];

/** Validate a clinic and produce the provider-neutral agent config. Throws on unsafe input. */
export function buildVoiceAgentConfig(clinic: VoiceClinicInput): VoiceAgentConfig {
  if (clinic.timezone !== CLINIC_TIMEZONE) {
    throw new VoiceConfigError(`Clinic timezone must be ${CLINIC_TIMEZONE}`);
  }
  if (
    clinic.directTransferNumberE164 !== null &&
    clinic.directTransferNumberE164 === clinic.twilioNumberE164
  ) {
    throw new VoiceConfigError(
      "Direct transfer number must differ from the Twilio number (it would loop the call back into Moka)",
    );
  }
  let base: URL;
  try {
    base = new URL(clinic.webhookBaseUrl);
  } catch {
    throw new VoiceConfigError("webhookBaseUrl must be a valid URL");
  }
  if (base.protocol !== "https:") {
    throw new VoiceConfigError("webhookBaseUrl must use https");
  }

  const origin = base.origin;
  return {
    clinicId: clinic.clinicId,
    agentName: `Moka - ${clinic.clinicName}`,
    timezone: CLINIC_TIMEZONE,
    recordingEnabled: false,
    retentionDays: VOICE_RETENTION_DAYS,
    openingMessage: buildAiDisclosure(clinic.clinicName),
    transferNumberE164: clinic.directTransferNumberE164,
    promptRules: SAFETY_PROMPT_RULES,
    tools: TOOLS.map((t) => ({ ...t, path: t.path })),
    codeSwitching: CODE_SWITCHING_POLICY,
    webhookUrl: `${origin}/api/webhooks/retell/events`,
  };
}

// ---------------------------------------------------------------------------
// Code-switching safety net
// ---------------------------------------------------------------------------

export type LanguageFallbackAction =
  | { action: "continue"; logCodeSwitching: false }
  | {
      action: "offer_fallback";
      /** What to offer, best first. Never empty. */
      offer: readonly ("human_transfer" | "whatsapp_text")[];
      logCodeSwitching: true;
      /** Never end the call without one of the offers being accepted or a callback logged. */
      hangUp: false;
    };

/**
 * After two failed attempts to understand a caller, apologise and offer a
 * human (only if staffed hours AND a direct transfer line exist) and/or an
 * instant WhatsApp text. Never loop, never hang up abruptly.
 */
export function decideLanguageFallback(input: {
  failedAttempts: number;
  withinStaffedHours: boolean;
  hasDirectTransfer: boolean;
  whatsappAvailable?: boolean;
}): LanguageFallbackAction {
  if (input.failedAttempts < CODE_SWITCHING_POLICY.maxFailedAttempts) {
    return { action: "continue", logCodeSwitching: false };
  }
  const offer: ("human_transfer" | "whatsapp_text")[] = [];
  if (input.withinStaffedHours && input.hasDirectTransfer) offer.push("human_transfer");
  if (input.whatsappAvailable !== false) offer.push("whatsapp_text");
  // Last resort: a human callback is always possible (callback request).
  if (offer.length === 0) offer.push("human_transfer");
  return { action: "offer_fallback", offer, logCodeSwitching: true, hangUp: false };
}

export function buildLanguageFallbackText(action: LanguageFallbackAction): string {
  if (action.action === "continue") return "";
  const wantsTransfer = action.offer.includes("human_transfer");
  const wantsWhatsApp = action.offer.includes("whatsapp_text");
  const sorry = "I'm sorry, I'm having trouble understanding you, and that's my limitation, not yours. ";
  if (wantsTransfer && wantsWhatsApp) {
    return sorry + "I can put you through to a staff member now, or send you a WhatsApp message where you can write in the language you prefer. Which would you like?";
  }
  if (wantsWhatsApp) {
    return sorry + "I can send you a WhatsApp message where you can write in the language you prefer, and the team will also call you back. Would you like that?";
  }
  return sorry + "I'll ask a staff member to call you back as soon as the practice can.";
}

// ---------------------------------------------------------------------------
// Adapter interface + Retell implementation
// ---------------------------------------------------------------------------

export interface HeaderReader {
  get(name: string): string | null;
}

export interface VoiceProviderAdapter {
  readonly provider: string;
  /** Provider-specific create/update-agent payload for a validated config. */
  toProviderPayload(config: VoiceAgentConfig): Record<string, unknown>;
  /** Verify a webhook against the exact raw body. */
  verifyWebhook(input: { rawBody: string; headers: HeaderReader; nowMs?: number }): boolean;
  /** Pull the provider agent id out of a webhook payload (to look up the clinic server-side). */
  extractAgentId(payload: unknown): string | null;
}

/**
 * Retell create/update-agent fields (names confirmed against retell-sdk types):
 * agent_name, language, timezone, data_storage_setting, data_storage_retention_days,
 * opt_in_signed_url, webhook_url.
 * `basic_attributes_only` stops Retell keeping transcripts/recordings, so the
 * "recording off by default" rule holds at the vendor as well as in Moka.
 *
 * NOTE: prompts and tools live on Retell's LLM object, not the agent. Week 2
 * attaches `promptRules`, `openingMessage` and `tools` to the LLM.
 */
export const retellAdapter: VoiceProviderAdapter = {
  provider: "retell",

  toProviderPayload(config) {
    return {
      agent_name: config.agentName,
      // Closest Retell option to South African English; confirm in the live accent test.
      language: "en-GB",
      timezone: config.timezone,
      data_storage_setting: "basic_attributes_only",
      data_storage_retention_days: config.retentionDays,
      opt_in_signed_url: false,
      webhook_url: config.webhookUrl,
    };
  },

  verifyWebhook({ rawBody, headers, nowMs }) {
    const apiKey = process.env.RETELL_API_KEY ?? "";
    return verifyRetellSignature({
      apiKey,
      rawBody,
      signature: headers.get("x-retell-signature"),
      nowMs,
    });
  },

  extractAgentId(payload) {
    if (typeof payload !== "object" || payload === null) return null;
    const p = payload as { agent_id?: unknown; call?: { agent_id?: unknown } };
    const id = p.agent_id ?? p.call?.agent_id;
    return typeof id === "string" && id.length > 0 ? id : null;
  },
};
