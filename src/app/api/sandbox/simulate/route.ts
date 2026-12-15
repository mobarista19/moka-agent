/** The original WhatsApp harness. Voice uses /api/sandbox/voice and explicit session consent. */
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSystemRepository, isSupabaseConfigured } from "@/lib/repo";
import { sastDateOf, sastToUtc } from "@/lib/timezone";
import { getAgentBrain, runAgentTurn } from "@/lib/agent";

interface SimulateBody {
  clinicSlug?: string;
  channel?: "voice_ai" | "whatsapp";
  callerName?: string;
  callerPhoneE164?: string;
  message?: string;
  simulateAfterHours?: boolean;
  /** WhatsApp only: forget the agent's booking steps for this number first. */
  resetConversation?: boolean;
}

export async function POST(request: NextRequest) {
  if (isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Simulator is disabled in live mode" },
      { status: 403 },
    );
  }

  let body: SimulateBody;
  try {
    body = (await request.json()) as SimulateBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const slug = body.clinicSlug || "sandton-smile-dental";
  const channel = body.channel || "voice_ai";
  const callerName = body.callerName?.trim() || "Sandbox Caller";
  const callerPhone = body.callerPhoneE164?.trim() || "+27110009999";
  const message = body.message?.trim() || "";

  const repo = getSystemRepository("public_booking");
  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic || !clinic.is_sandbox) {
    return NextResponse.json(
      { error: "Sandbox clinic not found" },
      { status: 404 },
    );
  }

  // Allow simulating an 23:15 SAST night call deterministically
  const now = body.simulateAfterHours
    ? sastToUtc(sastDateOf(new Date()), 23 * 60 + 15)
    : new Date();

  if (channel !== "whatsapp") {
    return NextResponse.json(
      { error: "Start a voice session in the simulator." },
      { status: 400 },
    );
  }
  // The same agent the live webhook uses, so the simulator shows exactly
  // what a patient would get. Replies are never sent anywhere from here.
  if (body.resetConversation)
    await repo.clearAgentConversation(clinic.id, callerPhone);
  if (!message) {
    return NextResponse.json({
      channel: "whatsapp",
      clinicName: clinic.name,
      outcome: "reset",
      reply: "Conversation cleared. The next message starts a fresh chat.",
    });
  }
  const metaId = `sim_wa_${randomUUID()}`;
  const turn = await runAgentTurn({
    repo,
    clinic,
    peerPhoneE164: callerPhone,
    contactName: callerName,
    text: message,
    messageId: metaId,
    now,
    brain: getAgentBrain(),
  });

  await repo.recordWhatsAppMessage({
    clinicId: clinic.id,
    metaMessageId: metaId,
    direction: "inbound",
    peerPhoneE164: callerPhone,
    messageCategory: "service",
    deliveryStatus: "delivered",
    detectedLanguage: turn.language,
  });

  await repo.recordAuditEvent({
    clinicId: clinic.id,
    eventType: `simulator.whatsapp.${turn.outcome}`,
    entityType: turn.callbackId
      ? "callback_request"
      : turn.appointmentId
        ? "appointment"
        : "whatsapp_message",
    entityId: turn.callbackId ?? turn.appointmentId ?? null,
    metadata: {
      language: turn.language,
      code_switching: turn.codeSwitching,
      brain: turn.brain,
    },
  });

  return NextResponse.json({
    channel: "whatsapp",
    clinicName: clinic.name,
    outcome: turn.outcome,
    detectedLanguage: turn.language,
    codeSwitching: turn.codeSwitching,
    reply: turn.replyText,
    createdCallbackId: turn.callbackId ?? null,
    createdAppointmentId: turn.appointmentId ?? null,
    brain: turn.brain,
    brainFallback: turn.brainFallback ?? false,
  });
}
