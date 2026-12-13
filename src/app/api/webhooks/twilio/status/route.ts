/**
 * POST /api/webhooks/twilio/status
 *
 * Twilio call-status callback: updates call duration and outcome cleanly.
 */

import { NextRequest, NextResponse } from "next/server";
import { getWebhookRepository } from "@/lib/repo";
import type { CallOutcome } from "@/lib/supabase/types";
import {
  requireVerified,
  type TwilioParams,
  verifyTwilioSignature,
  WebhookAuthError,
} from "@/lib/webhook-auth";

function parseFormBody(rawBody: string): TwilioParams {
  const params: TwilioParams = {};
  const search = new URLSearchParams(rawBody);
  for (const [key, value] of search.entries()) {
    params[key] = value;
  }
  return params;
}

function mapTwilioStatus(status: string): CallOutcome | null {
  switch (status.toLowerCase()) {
    case "no-answer":
    case "canceled":
    case "busy":
      return "dropped";
    case "failed":
      return "failed";
    default:
      return null;
  }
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

    const toNumber = typeof params.To === "string" ? params.To : "";
    const callSid = typeof params.CallSid === "string" ? params.CallSid : "";
    const callStatus = typeof params.CallStatus === "string" ? params.CallStatus : "";
    const durationRaw = typeof params.CallDuration === "string" ? Number(params.CallDuration) : undefined;

    if (!callSid) {
      return NextResponse.json({ error: "Missing CallSid" }, { status: 400 });
    }

    const clinic = await repo.getClinicByTwilioNumber(toNumber);
    if (!clinic) {
      return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
    }

    const log = await repo.upsertCallLog({
      clinicId: clinic.id,
      externalCallId: callSid,
      channel: clinic.has_voice_ai ? "voice_ai" : "missed_call_whatsapp",
      durationSeconds: Number.isFinite(durationRaw) ? Math.max(0, Math.round(durationRaw!)) : null,
      outcome: mapTwilioStatus(callStatus),
      endedAt: new Date().toISOString(),
    });

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "twilio.status.updated",
      entityType: "call_log",
      entityId: log.id,
      metadata: { status: callStatus, duration_seconds: log.duration_seconds },
    });

    return NextResponse.json({ ok: true, callLogId: log.id });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Status update failed" }, { status: 500 });
  }
}
