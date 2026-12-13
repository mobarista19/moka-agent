/**
 * POST /api/webhooks/retell/events
 *
 * Retell post-call lifecycle webhook: records call outcome, language,
 * code-switching and emergency flags into `call_logs` WITHOUT storing raw
 * clinical transcripts (POPIA data minimisation).
 */

import { NextRequest, NextResponse } from "next/server";
import { getWebhookRepository } from "@/lib/repo";
import type { CallOutcome } from "@/lib/supabase/types";
import { isAfterHours, parseBusinessHours } from "@/lib/timezone";
import { requireVerified, verifyRetellSignature, WebhookAuthError } from "@/lib/webhook-auth";

interface RetellEventBody {
  event?: string;
  call?: {
    call_id?: string;
    agent_id?: string;
    from_number?: string;
    duration_ms?: number;
    start_timestamp?: number;
    end_timestamp?: number;
    call_analysis?: {
      custom_analysis_data?: {
        outcome?: CallOutcome;
        detected_language?: string;
        code_switching_detected?: boolean;
        emergency_triggered?: boolean;
        ai_disclosed?: boolean;
      };
    };
  };
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const apiKey = process.env.RETELL_API_KEY ?? "";

  try {
    const ok = verifyRetellSignature({
      apiKey,
      rawBody,
      signature: request.headers.get("x-retell-signature"),
    });
    const proof = requireVerified("retell", ok);

    let body: RetellEventBody;
    try {
      body = JSON.parse(rawBody) as RetellEventBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const call = body.call;
    if (!call?.call_id || !call.agent_id) {
      return NextResponse.json({ error: "Missing call.call_id or call.agent_id" }, { status: 400 });
    }

    const repo = getWebhookRepository(proof);
    const clinic = await repo.getClinicByRetellAgentId(call.agent_id);
    if (!clinic) {
      return NextResponse.json({ error: "Unknown agent" }, { status: 404 });
    }

    const startedAt = call.start_timestamp ? new Date(call.start_timestamp) : new Date();
    const endedAt = call.end_timestamp ? new Date(call.end_timestamp) : null;
    const hours = parseBusinessHours(clinic.business_hours_json);
    const analysis = call.call_analysis?.custom_analysis_data;

    const log = await repo.upsertCallLog({
      clinicId: clinic.id,
      externalCallId: call.call_id,
      channel: "voice_ai",
      callerPhoneE164: call.from_number ?? null,
      isAfterHours: isAfterHours(hours, startedAt),
      aiDisclosed: analysis?.ai_disclosed ?? true,
      detectedLanguage: analysis?.detected_language ?? null,
      codeSwitchingDetected: Boolean(analysis?.code_switching_detected),
      emergencyTriggered: Boolean(analysis?.emergency_triggered),
      outcome: analysis?.outcome ?? null,
      durationSeconds:
        typeof call.duration_ms === "number" ? Math.max(0, Math.round(call.duration_ms / 1000)) : null,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt ? endedAt.toISOString() : null,
    });

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: `retell.${body.event ?? "event"}`,
      entityType: "call_log",
      entityId: log.id,
      metadata: {
        outcome: log.outcome,
        detected_language: log.detected_language,
        code_switching_detected: log.code_switching_detected,
        emergency_triggered: log.emergency_triggered,
      },
    });

    return NextResponse.json({ ok: true, callLogId: log.id });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Event handling failed" }, { status: 500 });
  }
}
