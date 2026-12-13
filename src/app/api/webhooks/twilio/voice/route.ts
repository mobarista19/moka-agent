/**
 * POST /api/webhooks/twilio/voice
 *
 * Inbound SA local number webhook from Twilio.
 * - Verifies `X-Twilio-Signature` before any database access.
 * - Resolves clinic strictly from `To` (Twilio number).
 * - Checks Africa/Johannesburg business hours.
 * - If clinic has Voice AI enabled (`has_voice_ai = true`), returns TwiML to
 *   route via SIP to Retell AI (preserving SA caller ID).
 * - If clinic is on Base Reception (`has_voice_ai = false`), plays the clinic's
 *   honest emergency + missed-call/closed message, logs the call, and triggers
 *   an async neutral WhatsApp follow-up.
 */

import { NextRequest, NextResponse } from "next/server";
import { getWebhookRepository } from "@/lib/repo";
import { EMERGENCY_NUMBERS } from "@/lib/safety";
import { isAfterHours, parseBusinessHours } from "@/lib/timezone";
import {
  requireVerified,
  type TwilioParams,
  verifyTwilioSignature,
  WebhookAuthError,
} from "@/lib/webhook-auth";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseFormBody(rawBody: string): TwilioParams {
  const params: TwilioParams = {};
  const search = new URLSearchParams(rawBody);
  for (const [key, value] of search.entries()) {
    const existing = params[key];
    if (existing === undefined) {
      params[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      params[key] = [existing, value];
    }
  }
  return params;
}

function firstParam(params: TwilioParams, key: string): string {
  const v = params[key];
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[0] ?? "";
  return "";
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const params = parseFormBody(rawBody);
  const authToken = process.env.TWILIO_AUTH_TOKEN ?? "";
  const publicUrl = process.env.TWILIO_WEBHOOK_BASE_URL
    ? `${process.env.TWILIO_WEBHOOK_BASE_URL.replace(/\/$/, "")}${request.nextUrl.pathname}${request.nextUrl.search}`
    : request.url;

  try {
    const ok = verifyTwilioSignature({
      authToken,
      url: publicUrl,
      params,
      signature: request.headers.get("x-twilio-signature"),
    });
    const proof = requireVerified("twilio", ok);
    const repo = getWebhookRepository(proof);

    const toNumber = firstParam(params, "To");
    const fromNumber = firstParam(params, "From");
    const callSid = firstParam(params, "CallSid") || `twilio_${Date.now()}`;

    const clinic = await repo.getClinicByTwilioNumber(toNumber);
    if (!clinic) {
      return new NextResponse(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Say>This number is not configured.</Say><Hangup/></Response>`,
        { status: 404, headers: { "Content-Type": "text/xml; charset=utf-8" } },
      );
    }

    const hours = parseBusinessHours(clinic.business_hours_json);
    const afterHours = isAfterHours(hours, new Date());

    const callLog = await repo.upsertCallLog({
      clinicId: clinic.id,
      externalCallId: callSid,
      channel: clinic.has_voice_ai ? "voice_ai" : "missed_call_whatsapp",
      callerPhoneE164: fromNumber || null,
      isAfterHours: afterHours,
      aiDisclosed: clinic.has_voice_ai,
      outcome: clinic.has_voice_ai ? null : "whatsapp_sent",
    });

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "twilio.voice.received",
      entityType: "call_log",
      entityId: callLog.id,
      metadata: {
        has_voice_ai: clinic.has_voice_ai,
        is_after_hours: afterHours,
        channel: callLog.channel,
      },
    });

    if (clinic.has_voice_ai && clinic.retell_agent_id) {
      const sipDomain = process.env.RETELL_SIP_DOMAIN || "sip.retellai.com";
      const sipUri = `sip:${encodeURIComponent(clinic.retell_agent_id)}@${sipDomain}`;
      const callerIdAttr = clinic.twilio_number_e164
        ? ` callerId="${escapeXml(clinic.twilio_number_e164)}"`
        : "";
      const twiml =
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<Response><Dial${callerIdAttr}><Sip>${escapeXml(sipUri)}</Sip></Dial></Response>`;
      return new NextResponse(twiml, {
        status: 200,
        headers: { "Content-Type": "text/xml; charset=utf-8" },
      });
    }

    // Package 1 (Base Reception): play honest emergency + closed/missed-call notice,
    // trigger neutral WhatsApp follow-up asynchronously so caller never waits.
    if (fromNumber) {
      void sendNeutralWhatsAppTemplate({
        clinic,
        toPhoneE164: fromNumber,
        templateName: "missed_call_followup_neutral",
        parameters: [clinic.name],
      }).then((sent) =>
        repo.recordWhatsAppMessage({
          clinicId: clinic.id,
          metaMessageId: sent.metaMessageId,
          direction: "outbound",
          peerPhoneE164: fromNumber,
          templateName: "missed_call_followup_neutral",
          messageCategory: "utility",
          deliveryStatus: sent.status,
        }),
      );
    }

    const spokenMessage = afterHours
      ? `${clinic.name} is closed right now. If this is a medical emergency, please hang up and dial ${EMERGENCY_NUMBERS.ambulance}, ${EMERGENCY_NUMBERS.generalEmergency}, or Netcare 911 on ${EMERGENCY_NUMBERS.netcare911}. We are sending you a WhatsApp message now so you can reply in English or Setswana to request a visit.`
      : `Thank you for calling ${clinic.name}. Our reception team could not answer right now. If this is a medical emergency, please hang up and dial ${EMERGENCY_NUMBERS.ambulance}, ${EMERGENCY_NUMBERS.generalEmergency}, or Netcare 911 on ${EMERGENCY_NUMBERS.netcare911}. We have sent you a WhatsApp message so you can reply with your preferred time.`;

    const twiml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Response><Say voice="Polly.Ayanda">${escapeXml(spokenMessage)}</Say><Hangup/></Response>`;

    return new NextResponse(twiml, {
      status: 200,
      headers: { "Content-Type": "text/xml; charset=utf-8" },
    });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
