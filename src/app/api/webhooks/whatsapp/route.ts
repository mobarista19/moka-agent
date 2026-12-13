/**
 * GET & POST /api/webhooks/whatsapp
 *
 * Meta WhatsApp Cloud API direct webhook:
 *   - GET: validates `hub.verify_token` and echoes `hub.challenge`.
 *   - POST: verifies `X-Hub-Signature-256`, deduplicates on `meta_message_id`,
 *     updates delivery statuses, and triages inbound replies in English,
 *     Setswana, or mixed code-switching (emergency -> medication -> human ->
 *     routine callback request).
 */

import { NextRequest, NextResponse } from "next/server";
import { buildIdempotencyKey, planBooking } from "@/lib/booking";
import { getWebhookRepository } from "@/lib/repo";
import type { DeliveryStatus } from "@/lib/supabase/types";
import { parseBusinessHours } from "@/lib/timezone";
import {
  requireVerified,
  verifyWhatsAppChallenge,
  verifyWhatsAppSignature,
  WebhookAuthError,
} from "@/lib/webhook-auth";
import { triageInboundWhatsAppText } from "@/lib/whatsapp-client";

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
    }> = [];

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
        const now = new Date();
        const hours = parseBusinessHours(clinic.business_hours_json);

        for (const msg of value.messages ?? []) {
          if (!msg.id || !msg.from) continue;
          const peerPhone = normalisePhoneE164(msg.from);
          const bodyText = msg.text?.body ?? "";
          const triage = triageInboundWhatsAppText(clinic, bodyText);

          const { created } = await repo.recordWhatsAppMessage({
            clinicId: clinic.id,
            metaMessageId: msg.id,
            direction: "inbound",
            peerPhoneE164: peerPhone,
            messageCategory: "service",
            deliveryStatus: "delivered",
            detectedLanguage: triage.language,
          });

          if (!created) {
            processed.push({
              metaMessageId: msg.id,
              duplicate: true,
              kind: triage.kind,
              language: triage.language,
              replyText: triage.replyText,
            });
            continue;
          }

          let callbackId: string | undefined;
          if (triage.kind !== "emergency") {
            const cbPlan = planBooking({
              bookingMode: "callback_queue",
              hours,
              service: { durationMinutes: 30, bufferMinutes: 0 },
              existing: [],
              now,
              callbackSlaMinutes: clinic.default_callback_sla_minutes,
            });
            const { callback } = await repo.createCallback({
              clinicId: clinic.id,
              idempotencyKey: buildIdempotencyKey(msg.id, "whatsapp_inbound"),
              source: "whatsapp",
              requestType: triage.requestType,
              callerName: contactName,
              callerPhoneE164: peerPhone,
              preferredWindow: triage.kind === "medication_staff_only" ? "Staff medication follow-up" : "WhatsApp reply received",
              preferredLanguage: triage.language,
              isAfterHours: cbPlan.isAfterHours,
              urgencyFlag: triage.urgencyFlag,
              responseDueAt: cbPlan.kind === "callback_request" ? (cbPlan.responseDueAt?.toISOString() ?? null) : null,
            });
            callbackId = callback.id;
          }

          await repo.recordAuditEvent({
            clinicId: clinic.id,
            eventType: `whatsapp.inbound.${triage.kind}`,
            entityType: callbackId ? "callback_request" : "whatsapp_message",
            entityId: callbackId ?? null,
            metadata: {
              language: triage.language,
              code_switching: triage.codeSwitching,
              urgency_flag: triage.urgencyFlag,
            },
          });

          processed.push({
            metaMessageId: msg.id,
            duplicate: false,
            kind: triage.kind,
            language: triage.language,
            replyText: triage.replyText,
            callbackId,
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
