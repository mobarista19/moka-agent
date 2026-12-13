/**
 * POST /api/webhooks/retell/callback-request
 *
 * Retell AI tool call: saves an idempotent callback request ticket into the
 * clinic's queue (routing medication enquiries to `medication_staff_only` and
 * interrupting emergencies immediately).
 */

import { NextRequest, NextResponse } from "next/server";
import { buildIdempotencyKey, planBooking } from "@/lib/booking";
import { getWebhookRepository } from "@/lib/repo";
import { classifyMessage } from "@/lib/safety";
import type { CallbackRequestType } from "@/lib/supabase/types";
import { formatSastLabel, parseBusinessHours } from "@/lib/timezone";
import { requireVerified, verifyRetellSignature, WebhookAuthError } from "@/lib/webhook-auth";
import { sendNeutralWhatsAppTemplate } from "@/lib/whatsapp-client";

interface RetellCallbackBody {
  agent_id?: string;
  call_id?: string;
  caller_name?: string;
  caller_phone_e164?: string;
  request_type?: CallbackRequestType;
  preferred_window?: string;
  preferred_language?: string;
  caller_utterance?: string;
  whatsapp_opt_in?: boolean;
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

    let body: RetellCallbackBody;
    try {
      body = JSON.parse(rawBody) as RetellCallbackBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (!body.agent_id || !body.call_id || !body.caller_phone_e164) {
      return NextResponse.json(
        { error: "Missing required fields (agent_id, call_id, caller_phone_e164)" },
        { status: 400 },
      );
    }

    const repo = getWebhookRepository(proof);
    const clinic = await repo.getClinicByRetellAgentId(body.agent_id);
    if (!clinic) {
      return NextResponse.json({ error: "Unknown agent" }, { status: 404 });
    }

    const safety = classifyMessage(body.caller_utterance ?? body.preferred_window ?? "");
    if (safety.kind === "emergency") {
      await repo.recordAuditEvent({
        clinicId: clinic.id,
        eventType: "safety.emergency_referred",
        entityType: "call_log",
        metadata: { categories: safety.categories },
      });
      return NextResponse.json({
        saved: false,
        action: "emergency_referred",
        spokenReply: safety.reply,
      });
    }

    const now = new Date();
    const hours = parseBusinessHours(clinic.business_hours_json);
    const plan = planBooking({
      bookingMode: "callback_queue",
      hours,
      service: { durationMinutes: 30, bufferMinutes: 0 },
      existing: [],
      now,
      callbackSlaMinutes: clinic.default_callback_sla_minutes,
    });

    const isMedication = safety.kind === "medication_staff_only" || body.request_type === "medication_enquiry";
    const requestType: CallbackRequestType = isMedication
      ? "medication_enquiry"
      : (body.request_type ?? "general_callback");
    const urgencyFlag = isMedication ? "medication_staff_only" : "routine";

    const { callback, created } = await repo.createCallback({
      clinicId: clinic.id,
      idempotencyKey: buildIdempotencyKey(body.call_id, "callback_request"),
      source: "voice_ai",
      requestType,
      callerName: body.caller_name ?? null,
      callerPhoneE164: body.caller_phone_e164,
      preferredWindow: body.preferred_window ?? null,
      preferredLanguage: body.preferred_language ?? "en",
      isAfterHours: plan.isAfterHours,
      urgencyFlag,
      responseDueAt: plan.kind === "callback_request" ? (plan.responseDueAt?.toISOString() ?? null) : null,
    });

    await repo.recordAuditEvent({
      clinicId: clinic.id,
      eventType: "callback.created",
      entityType: "callback_request",
      entityId: callback.id,
      metadata: { source: "voice_ai", urgency_flag: urgencyFlag, request_type: requestType, created },
    });

    const callerPhone = body.caller_phone_e164;
    if (body.whatsapp_opt_in && created) {
      void sendNeutralWhatsAppTemplate({
        clinic,
        toPhoneE164: callerPhone,
        templateName: "callback_queued_neutral",
        parameters: [clinic.name],
      }).then((sent) =>
        repo.recordWhatsAppMessage({
          clinicId: clinic.id,
          callbackRequestId: callback.id,
          metaMessageId: sent.metaMessageId,
          direction: "outbound",
          peerPhoneE164: callerPhone,
          templateName: "callback_queued_neutral",
          messageCategory: "utility",
          deliveryStatus: sent.status,
        }),
      );
    }

    const dueLabel =
      plan.kind === "callback_request" && plan.responseDueAt
        ? formatSastLabel(plan.responseDueAt)
        : "when the practice opens";

    return NextResponse.json({
      saved: true,
      created,
      callbackId: callback.id,
      urgencyFlag: callback.urgency_flag,
      responseDueAt: callback.response_due_at,
      spokenReply: isMedication
        ? safety.kind === "medication_staff_only"
          ? safety.reply
          : "I've passed your medication enquiry to the practice team to contact you. I can't promise anything about medicines."
        : `I've sent your request to ${clinic.name}. You're not booked yet — the team will contact you by ${dueLabel}.`,
    });
  } catch (err) {
    if (err instanceof WebhookAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Callback request failed" }, { status: 500 });
  }
}
