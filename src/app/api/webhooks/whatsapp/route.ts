/**
 * GET & POST /api/webhooks/whatsapp
 *
 * Meta WhatsApp Cloud API direct webhook:
 *   - GET: validates `hub.verify_token` and echoes `hub.challenge`.
 *   - POST: verifies `X-Hub-Signature-256`, deduplicates on `meta_message_id`,
 *     updates delivery statuses, and hands each new text message to the
 *     WhatsApp agent (src/lib/agent). The agent runs the deterministic safety
 *     rules first (emergency -> medication -> human), then books, queues a
 *     callback or answers a practice question, and its reply is sent back.
 *     Replies stay in dry-run unless MOKA_AGENT_SEND_REPLIES=true and the
 *     clinic has a live number (see agentRepliesLive).
 */

import { NextRequest, NextResponse } from "next/server";
import { getAgentBrain, runAgentTurn } from "@/lib/agent";
import { handleBroadcastReply } from "@/lib/broadcast/handle-reply";
import { getWebhookRepository } from "@/lib/repo";
import type { DeliveryStatus } from "@/lib/supabase/types";
import {
  requireVerified,
  verifyWhatsAppChallenge,
  verifyWhatsAppSignature,
  WebhookAuthError,
} from "@/lib/webhook-auth";
import { detectTextLanguage, markReadWithTyping, sendWhatsAppSessionText } from "@/lib/whatsapp-client";

const NON_TEXT_REPLY =
  "Sorry, I can only read text messages at the moment. Please type your message, or reply \"human\" to reach the team.";

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: Array<{
          id?: string;
          from?: string;
          type?: string;
          text?: { body?: string };
        }>;
        statuses?: Array<{
          id?: string;
          status?: string;
        }>;
      };
    }>;
  }>;
}

function normalisePhoneE164(waId: string): string {
  const digits = waId.replace(/[^\d]/g, "");
  return digits.startsWith("+") ? digits : `+${digits}`;
}

function mapDeliveryStatus(raw?: string): DeliveryStatus | null {
  switch (raw) {
    case "sent":
    case "delivered":
    case "read":
    case "failed":
      return raw;
    default:
      return null;
  }
}

export async function GET(request: NextRequest) {
  const expected = process.env.WHATSAPP_VERIFY_TOKEN ?? "";
  const challenge = verifyWhatsAppChallenge(
    {
      mode: request.nextUrl.searchParams.get("hub.mode"),
      token: request.nextUrl.searchParams.get("hub.verify_token"),
      challenge: request.nextUrl.searchParams.get("hub.challenge"),
    },
    expected,
  );
  if (!challenge) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const appSecret = process.env.WHATSAPP_APP_SECRET ?? "";

  try {
    const ok = verifyWhatsAppSignature({
      appSecret,
      rawBody,
      signature: request.headers.get("x-hub-signature-256"),
    });
    const proof = requireVerified("whatsapp", ok);

    let payload: MetaWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as MetaWebhookPayload;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const repo = getWebhookRepository(proof);
    const processed: Array<{
      metaMessageId: string;
      duplicate: boolean;
      kind: string;
      language: string;
      replyText: string;
      callbackId?: string;
      appointmentId?: string;
      replySent?: boolean;
      dryRun?: boolean;
    }> = [];
    const brain = getAgentBrain();

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value) continue;

        for (const st of value.statuses ?? []) {
          const mapped = mapDeliveryStatus(st.status);
          if (st.id && mapped) {
            await repo.updateWhatsAppDeliveryStatus(st.id, mapped);
          }
        }

        const phoneNumberId = value.metadata?.phone_number_id;
        if (!phoneNumberId) continue;

        const clinic = await repo.getClinicByWhatsAppPhoneId(phoneNumberId);
        if (!clinic) continue;

        const contactName = value.contacts?.[0]?.profile?.name ?? null;

        for (const msg of value.messages ?? []) {
          if (!msg.id) continue;
          if (!msg.from) {
            // No phone number visible (e.g. a user known to the business only
            // by a business-scoped user ID). We cannot reply or call back yet,
            // so leave a trace for staff instead of dropping it silently.
            await repo.recordAuditEvent({
              clinicId: clinic.id,
              eventType: "whatsapp.inbound.no_phone_number",
              entityType: "whatsapp_message",
              entityId: null,
              metadata: { message_type: msg.type ?? "unknown" },
            });
            processed.push({
              metaMessageId: msg.id,
              duplicate: false,
              kind: "no_phone_number",
              language: "en",
              replyText: "",
            });
            continue;
          }
          const peerPhone = normalisePhoneE164(msg.from);
          const bodyText = (msg.type === undefined || msg.type === "text" ? msg.text?.body : "") ?? "";
          const lang = detectTextLanguage(bodyText);

          const { created } = await repo.recordWhatsAppMessage({
            clinicId: clinic.id,
            metaMessageId: msg.id,
            direction: "inbound",
            peerPhoneE164: peerPhone,
            messageCategory: "service",
            deliveryStatus: "delivered",
            detectedLanguage: lang.language,
          });

          if (!created) {
            processed.push({
              metaMessageId: msg.id,
              duplicate: true,
              kind: "duplicate",
              language: lang.language,
              replyText: "",
            });
            continue;
          }

          void markReadWithTyping(clinic, msg.id);

          // A bare "1" / "2" after a "Message patients" broadcast is answered here.
          const broadcast = bodyText.trim()
            ? await handleBroadcastReply({
                repo,
                clinic,
                peerPhoneE164: peerPhone,
                text: bodyText,
                messageId: msg.id,
                now: new Date(),
              })
            : null;
          const turn = broadcast
            ? null
            : bodyText.trim()
            ? await runAgentTurn({
                repo,
                clinic,
                peerPhoneE164: peerPhone,
                contactName,
                text: bodyText,
                messageId: msg.id,
                now: new Date(),
                brain,
              })
            : null;
          const replyText = broadcast?.replyText ?? turn?.replyText ?? NON_TEXT_REPLY;

          const sent = await sendWhatsAppSessionText({
            clinic,
            toPhoneE164: peerPhone,
            body: replyText,
            replyToMessageId: msg.id,
          });
          await repo.recordWhatsAppMessage({
            clinicId: clinic.id,
            callbackRequestId: broadcast?.callbackId ?? turn?.callbackId ?? null,
            metaMessageId: sent.metaMessageId,
            direction: "outbound",
            peerPhoneE164: peerPhone,
            messageCategory: "service",
            deliveryStatus: sent.status === "failed" ? "failed" : "sent",
            detectedLanguage: turn?.language ?? lang.language,
          });

          const kind = broadcast?.outcome ?? turn?.outcome ?? "non_text";
          await repo.recordAuditEvent({
            clinicId: clinic.id,
            eventType: `whatsapp.agent.${kind}`,
            entityType: broadcast?.callbackId || turn?.callbackId ? "callback_request" : turn?.appointmentId ? "appointment" : "whatsapp_message",
            entityId: broadcast?.callbackId ?? turn?.callbackId ?? turn?.appointmentId ?? null,
            metadata: {
              language: turn?.language ?? lang.language,
              code_switching: turn?.codeSwitching ?? lang.codeSwitching,
              urgency_flag: turn?.urgencyFlag ?? "routine",
              brain: turn?.brain ?? "none",
              brain_fallback: turn?.brainFallback ?? false,
              model_reply_rejected: turn?.modelReplyRejected ?? null,
              reply_status: sent.status,
              reply_dry_run: sent.dryRun,
            },
          });

          processed.push({
            metaMessageId: msg.id,
            duplicate: false,
            kind,
            language: turn?.language ?? lang.language,
            replyText,
            callbackId: broadcast?.callbackId ?? turn?.callbackId,
            appointmentId: turn?.appointmentId,
            replySent: sent.status !== "failed",
            dryRun: sent.dryRun,
          });
        }
      }
    }

    return NextResponse.json({ ok: true, processed });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "WhatsApp webhook failed" }, { status: 500 });
  }
}
