/**
 * Meta WhatsApp Cloud API helper (direct, zero middleman markup) plus simple
 * multilingual (English / Setswana / code-switching) inbound text triage.
 *
 * Rules:
 *   - Outbound templates are strictly NEUTRAL (no clinical details, no diagnoses).
 *   - Outbound sends are fire-and-forget / async so voice callers never wait.
 *   - When WHATSAPP_ACCESS_TOKEN is unset (sandbox), records a clean dry-run send.
 */

import { randomUUID } from "node:crypto";
import { classifyMessage, detectHumanRequest } from "./safety";
import type { ClinicRow } from "./supabase/types";

/**
 * Templates Moka sends. Their wording lives in scripts/whatsapp-templates.mjs,
 * which `npm run whatsapp:connect -- --create-templates` submits to Meta.
 */
export const APPROVED_TEMPLATE_NAMES = [
  "missed_call_followup_neutral",
  "appointment_confirmed_neutral",
  "appointment_reminder_neutral",
  "callback_queued_neutral",
  "staff_followup_neutral",
  "invoice_statement_neutral",
] as const;

export type ApprovedTemplateName = (typeof APPROVED_TEMPLATE_NAMES)[number];

export interface SendTemplateInput {
  clinic: ClinicRow;
  toPhoneE164: string;
  templateName: ApprovedTemplateName;
  parameters: string[];
}

export interface SendTemplateResult {
  metaMessageId: string;
  status: "sent" | "queued" | "failed";
  dryRun: boolean;
}

/** Graph API version; override with WHATSAPP_GRAPH_VERSION (e.g. "v24.0"). */
export function graphVersion(): string {
  const v = process.env.WHATSAPP_GRAPH_VERSION?.trim();
  return v && /^v\d+\.\d+$/.test(v) ? v : "v23.0";
}

/**
 * Sends a neutral Meta Cloud API utility template (or performs a sandbox dry-run
 * if WHATSAPP_ACCESS_TOKEN is not set). Never throws on network errors so a
 * Meta outage can never stall a phone call.
 */
export async function sendNeutralWhatsAppTemplate(
  input: SendTemplateInput,
): Promise<SendTemplateResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = input.clinic.whatsapp_phone_number_id;

  if (!token || !phoneNumberId || input.clinic.is_sandbox) {
    return {
      metaMessageId: `sandbox_wamid_${randomUUID()}`,
      status: "sent",
      dryRun: true,
    };
  }

  const toDigits = input.toPhoneE164.replace(/[^\d]/g, "");
  try {
    const res = await fetch(`https://graph.facebook.com/${graphVersion()}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: toDigits,
        type: "template",
        template: {
          name: input.templateName,
          language: { code: "en" },
          components:
            input.parameters.length > 0
              ? [
                  {
                    type: "body",
                    parameters: input.parameters.map((text) => ({ type: "text", text })),
                  },
                ]
              : [],
        },
      }),
    });

    if (!res.ok) {
      return { metaMessageId: `failed_wamid_${randomUUID()}`, status: "failed", dryRun: false };
    }

    const json = (await res.json()) as { messages?: Array<{ id?: string }> };
    const id = json.messages?.[0]?.id ?? `wamid_${randomUUID()}`;
    return { metaMessageId: id, status: "sent", dryRun: false };
  } catch {
    return { metaMessageId: `failed_wamid_${randomUUID()}`, status: "failed", dryRun: false };
  }
}

// ---------------------------------------------------------------------------
// Free-form session replies (the WhatsApp agent)
// ---------------------------------------------------------------------------

/**
 * Real sends need all three: a Meta token, a live (non-sandbox) clinic number,
 * and MOKA_AGENT_SEND_REPLIES=true. The flag keeps replies in dry-run until the
 * practice decides to switch the agent on, even where a token is configured
 * for the neutral templates.
 */
export function agentRepliesLive(clinic: ClinicRow): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
      clinic.whatsapp_phone_number_id &&
      !clinic.is_sandbox &&
      process.env.MOKA_AGENT_SEND_REPLIES === "true",
  );
}

export interface SendSessionTextInput {
  clinic: ClinicRow;
  toPhoneE164: string;
  body: string;
  /** The inbound message being answered; shown as a quoted reply in WhatsApp. */
  replyToMessageId?: string;
}

/**
 * Sends a free-form text reply inside the 24-hour customer-service window that
 * the patient's own message opened. Never throws.
 */
export async function sendWhatsAppSessionText(input: SendSessionTextInput): Promise<SendTemplateResult> {
  if (!agentRepliesLive(input.clinic)) {
    return { metaMessageId: `sandbox_wamid_${randomUUID()}`, status: "sent", dryRun: true };
  }
  const token = process.env.WHATSAPP_ACCESS_TOKEN!;
  const phoneNumberId = input.clinic.whatsapp_phone_number_id!;
  try {
    const res = await fetch(`https://graph.facebook.com/${graphVersion()}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: input.toPhoneE164.replace(/[^\d]/g, ""),
        ...(input.replyToMessageId ? { context: { message_id: input.replyToMessageId } } : {}),
        type: "text",
        text: { preview_url: false, body: input.body.slice(0, 4096) },
      }),
    });
    if (!res.ok) return { metaMessageId: `failed_wamid_${randomUUID()}`, status: "failed", dryRun: false };
    const json = (await res.json()) as { messages?: Array<{ id?: string }> };
    return { metaMessageId: json.messages?.[0]?.id ?? `wamid_${randomUUID()}`, status: "sent", dryRun: false };
  } catch {
    return { metaMessageId: `failed_wamid_${randomUUID()}`, status: "failed", dryRun: false };
  }
}

/**
 * Marks the patient's message as read and shows "typing…" while the agent
 * works, so the reply feels attended to. Best effort; never throws.
 */
export async function markReadWithTyping(clinic: ClinicRow, inboundMessageId: string): Promise<void> {
  if (!agentRepliesLive(clinic)) return;
  try {
    await fetch(`https://graph.facebook.com/${graphVersion()}/${clinic.whatsapp_phone_number_id}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        status: "read",
        message_id: inboundMessageId,
        typing_indicator: { type: "text" },
      }),
    });
  } catch {
    // Typing indicator is cosmetic.
  }
}

// ---------------------------------------------------------------------------
// Inbound text language & intent helper (English, Setswana, code-switching)
// ---------------------------------------------------------------------------

const SETSWANA_HINTS =
  /\b(dumela|dumelang|ke kopa|tsweetswee|ka kopo|nako|ka moso|gompieno|ngaka|bohloko|thusa|thusang|leboga|ke a leboga|re a leboga|motshegare|mosong|maitseboa|rra|mma|ee|nnyaa)\b/i;

const ENGLISH_HINTS =
  /\b(hello|hi|please|book|appointment|tomorrow|morning|afternoon|doctor|dentist|call|back|reschedule|script|medicine|help|thanks|thank you|yes|no)\b/i;

export interface DetectedLanguageResult {
  language: "en" | "tn" | "mixed";
  codeSwitching: boolean;
}

export function detectTextLanguage(text: string): DetectedLanguageResult {
  const hasTn = SETSWANA_HINTS.test(text);
  const hasEn = ENGLISH_HINTS.test(text);
  if (hasTn && hasEn) return { language: "mixed", codeSwitching: true };
  if (hasTn) return { language: "tn", codeSwitching: false };
  return { language: "en", codeSwitching: false };
}

export interface InboundWhatsAppTriage {
  kind: "emergency" | "medication_staff_only" | "human_opt_out" | "routine_callback";
  language: "en" | "tn" | "mixed";
  codeSwitching: boolean;
  urgencyFlag: "routine" | "urgent_review" | "medication_staff_only";
  requestType: "new_appointment" | "reschedule" | "medication_enquiry" | "general_callback";
  replyText: string;
}

/**
 * Deterministic safety-first triage for an inbound WhatsApp message.
 * Emergency -> Medication -> Human opt-out -> Routine appointment/callback.
 */
export function triageInboundWhatsAppText(clinic: ClinicRow, text: string): InboundWhatsAppTriage {
  const lang = detectTextLanguage(text);
  const classification = classifyMessage(text);

  if (classification.kind === "emergency") {
    return {
      kind: "emergency",
      language: lang.language,
      codeSwitching: lang.codeSwitching,
      urgencyFlag: "urgent_review",
      requestType: "general_callback",
      replyText: classification.reply,
    };
  }

  if (classification.kind === "medication_staff_only") {
    return {
      kind: "medication_staff_only",
      language: lang.language,
      codeSwitching: lang.codeSwitching,
      urgencyFlag: "medication_staff_only",
      requestType: "medication_enquiry",
      replyText: classification.reply,
    };
  }

  if (detectHumanRequest(text)) {
    return {
      kind: "human_opt_out",
      language: lang.language,
      codeSwitching: lang.codeSwitching,
      urgencyFlag: "routine",
      requestType: "general_callback",
      replyText:
        `No problem at all — ${clinic.name}'s reception team has been notified to call you back directly. ` +
        "This is a callback request, not a confirmed appointment.",
    };
  }

  const isReschedule = /\b(reschedule|move|change|postpone|cancel)\b/i.test(text);
  const greetingPrefix =
    lang.language === "tn" || lang.language === "mixed"
      ? `Dumela! Re amogetse molaetsa wa gago kwa ${clinic.name}. `
      : `Thanks for messaging ${clinic.name}. `;

  return {
    kind: "routine_callback",
    language: lang.language,
    codeSwitching: lang.codeSwitching,
    urgencyFlag: "routine",
    requestType: isReschedule ? "reschedule" : "new_appointment",
    replyText:
      greetingPrefix +
      "We've logged your request for our reception team (you are not booked yet until confirmed). " +
      `You can also pick an open slot online at /book/${clinic.slug}.`,
  };
}
