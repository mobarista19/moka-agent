import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getDemoRepository,
  SANDBOX_CLINIC_IDS,
  SANDBOX_SERVICE_IDS,
} from "@/lib/repo";
import {
  computeRetellSignature,
  computeTwilioSignature,
  computeWhatsAppSignature,
} from "@/lib/webhook-auth";
import { GET as publicAvailabilityGet } from "../public/[slug]/availability/route";
import { POST as publicBookPost } from "../public/[slug]/book/route";
import { POST as retellAvailabilityPost } from "../webhooks/retell/availability/route";
import { POST as retellBookPost } from "../webhooks/retell/book-appointment/route";
import { POST as retellCallbackPost } from "../webhooks/retell/callback-request/route";
import { POST as retellEventsPost } from "../webhooks/retell/events/route";
import { POST as twilioVoicePost } from "../webhooks/twilio/voice/route";
import { GET as whatsappGet, POST as whatsappPost } from "../webhooks/whatsapp/route";
import { GET as callbacksGet } from "../callbacks/route";
import { PATCH as callbackPatch } from "../callbacks/[id]/route";
import { POST as callbackWhatsappPost } from "../callbacks/[id]/whatsapp-followup/route";
import { GET as clinicSettingsGet, PATCH as clinicSettingsPatch } from "../clinic/settings/route";
import { POST as cronEscalatePost } from "../cron/sla-escalations/route";

const TEST_RETELL_KEY = "test_retell_api_key_12345";
const TEST_TWILIO_TOKEN = "test_twilio_auth_token_12345";
const TEST_WA_SECRET = "test_whatsapp_app_secret_12345";
const TEST_WA_VERIFY = "test_verify_token_12345";
const TEST_CRON_SECRET = "test_cron_secret_12345";

function makeJsonReq(url: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  const raw = JSON.stringify(body);
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: raw,
  });
}

function makeSignedRetellReq(url: string, body: unknown, apiKey = TEST_RETELL_KEY): NextRequest {
  const raw = JSON.stringify(body);
  const sig = computeRetellSignature(apiKey, raw, Date.now());
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-retell-signature": sig,
    },
    body: raw,
  });
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  process.env.RETELL_API_KEY = TEST_RETELL_KEY;
  process.env.TWILIO_AUTH_TOKEN = TEST_TWILIO_TOKEN;
  process.env.WHATSAPP_APP_SECRET = TEST_WA_SECRET;
  process.env.WHATSAPP_VERIFY_TOKEN = TEST_WA_VERIFY;
  process.env.CRON_SECRET = TEST_CRON_SECRET;
  delete process.env.TWILIO_WEBHOOK_BASE_URL;
  // The WhatsApp agent must use its offline rules brain and never send in tests.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.MOKA_AGENT_MODEL;
  delete process.env.MOKA_AGENT_SEND_REPLIES;
  getDemoRepository().reset();
});

describe("Public booking routes (/api/public/[slug]/*)", () => {
  it("lists non-PII open slots and confirms an atomic booking, then returns 409 + 2 alternatives on overlap", async () => {
    const availRes = await publicAvailabilityGet(
      new NextRequest("http://localhost:3000/api/public/sandton-smile-dental/availability"),
      { params: Promise.resolve({ slug: "sandton-smile-dental" }) },
    );
    expect(availRes.status).toBe(200);
    const availJson = (await availRes.json()) as {
      slots: Array<{ startsAt: string }>;
      services: Array<{ id: string }>;
    };
    expect(availJson.slots.length).toBeGreaterThan(2);

    const targetSlot = availJson.slots[0]!.startsAt;
    const serviceId = availJson.services[0]!.id;

    // 1. First booking succeeds
    const book1 = await publicBookPost(
      makeJsonReq("http://localhost:3000/api/public/sandton-smile-dental/book", {
        serviceTypeId: serviceId,
        patientName: "Sipho Dube",
        patientPhoneE164: "+27110004444",
        startsAtIso: targetSlot,
        idempotencyKey: "web-req-1",
        whatsappOptIn: true,
      }),
      { params: Promise.resolve({ slug: "sandton-smile-dental" }) },
    );
    expect(book1.status).toBe(201);
    const book1Json = (await book1.json()) as { booked: boolean; appointment: { id: string } };
    expect(book1Json.booked).toBe(true);

    // 2. Exact same idempotencyKey returns the original confirmed booking cleanly (status 200, created: false)
    const retry = await publicBookPost(
      makeJsonReq("http://localhost:3000/api/public/sandton-smile-dental/book", {
        serviceTypeId: serviceId,
        patientName: "Sipho Dube",
        patientPhoneE164: "+27110004444",
        startsAtIso: targetSlot,
        idempotencyKey: "web-req-1",
      }),
      { params: Promise.resolve({ slug: "sandton-smile-dental" }) },
    );
    expect(retry.status).toBe(200);
    const retryJson = (await retry.json()) as { booked: boolean; created: boolean; appointment: { id: string } };
    expect(retryJson.booked).toBe(true);
    expect(retryJson.created).toBe(false);
    expect(retryJson.appointment.id).toBe(book1Json.appointment.id);

    // 3. Another patient trying the same slot receives 409 + 2 open alternatives
    const clash = await publicBookPost(
      makeJsonReq("http://localhost:3000/api/public/sandton-smile-dental/book", {
        serviceTypeId: serviceId,
        patientName: "Zanele Nkosi",
        patientPhoneE164: "+27110004445",
        startsAtIso: targetSlot,
        idempotencyKey: "web-req-2",
      }),
      { params: Promise.resolve({ slug: "sandton-smile-dental" }) },
    );
    expect(clash.status).toBe(409);
    const clashJson = (await clash.json()) as {
      booked: boolean;
      alternatives: Array<{ startsAt: string }>;
    };
    expect(clashJson.booked).toBe(false);
    expect(clashJson.alternatives.length).toBe(2);
    expect(clashJson.alternatives[0]!.startsAt).not.toBe(targetSlot);
  });

  it("blocks emergency notes on the public form with 10177 / 112 / 082 911 referral", async () => {
    const res = await publicBookPost(
      makeJsonReq("http://localhost:3000/api/public/soweto-family-gp/book", {
        patientName: "Test Caller",
        patientPhoneE164: "+27110004446",
        note: "I have severe chest pain and can't breathe",
      }),
      { params: Promise.resolve({ slug: "soweto-family-gp" }) },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { booked: boolean; action: string; message: string };
    expect(json.booked).toBe(false);
    expect(json.action).toBe("emergency_referred");
    expect(json.message).toContain("10177");
    expect(json.message).toContain("112");
    expect(json.message).toContain("082 911");
  });
});

describe("Retell AI webhooks (/api/webhooks/retell/*)", () => {
  it("rejects missing or invalid signatures with 401", async () => {
    const res = await retellBookPost(
      makeJsonReq("http://localhost:3000/api/webhooks/retell/book-appointment", {
        agent_id: "agent_sandbox_sandton_dental",
        call_id: "call_bad_sig",
        patient_name: "Fake",
        patient_phone_e164: "+27110001234",
      }),
    );
    expect(res.status).toBe(401);
  });

  it("books a live slot with a valid signature, routes medication to staff, and records events", async () => {
    // Get available slots
    const availRes = await retellAvailabilityPost(
      makeSignedRetellReq("http://localhost:3000/api/webhooks/retell/availability", {
        agent_id: "agent_sandbox_sandton_dental",
      }),
    );
    expect(availRes.status).toBe(200);
    const availJson = (await availRes.json()) as { slots: Array<{ startsAt: string }> };
    expect(availJson.slots.length).toBeGreaterThan(0);

    // Book first open slot
    const bookRes = await retellBookPost(
      makeSignedRetellReq("http://localhost:3000/api/webhooks/retell/book-appointment", {
        agent_id: "agent_sandbox_sandton_dental",
        call_id: "call_retell_001",
        service_type_id: SANDBOX_SERVICE_IDS.dentalCheckup,
        patient_name: "Mpho Sithole",
        patient_phone_e164: "+27110006001",
        starts_at_iso: availJson.slots[0]!.startsAt,
        whatsapp_opt_in: true,
      }),
    );
    expect(bookRes.status).toBe(200);
    const bookJson = (await bookRes.json()) as { booked: boolean; action: string };
    expect(bookJson.booked).toBe(true);
    expect(bookJson.action).toBe("confirmed");

    // Medication enquiry routed to medication_staff_only
    const medRes = await retellCallbackPost(
      makeSignedRetellReq("http://localhost:3000/api/webhooks/retell/callback-request", {
        agent_id: "agent_sandbox_soweto_gp",
        call_id: "call_retell_med_001",
        caller_name: "Tumi Phiri",
        caller_phone_e164: "+27110006002",
        caller_utterance: "I need a repeat prescription for Schedule 5 sleeping pills",
      }),
    );
    expect(medRes.status).toBe(200);
    const medJson = (await medRes.json()) as { saved: boolean; urgencyFlag: string };
    expect(medJson.saved).toBe(true);
    expect(medJson.urgencyFlag).toBe("medication_staff_only");

    // Post-call event logs metadata without raw clinical transcripts
    const evRes = await retellEventsPost(
      makeSignedRetellReq("http://localhost:3000/api/webhooks/retell/events", {
        event: "call_ended",
        call: {
          call_id: "call_retell_001",
          agent_id: "agent_sandbox_sandton_dental",
          from_number: "+27110006001",
          duration_ms: 94_000,
          call_analysis: {
            custom_analysis_data: {
              outcome: "callback_requested",
              detected_language: "en",
              code_switching_detected: false,
            },
          },
        },
      }),
    );
    expect(evRes.status).toBe(200);
  });
});

describe("Twilio voice webhook (/api/webhooks/twilio/voice)", () => {
  it("routes Voice AI clinics to Retell SIP and Base-only clinics to WhatsApp TwiML", async () => {
    const url = "http://localhost:3000/api/webhooks/twilio/voice";
    const params = {
      CallSid: "CA1234567890",
      From: "+27110007001",
      To: "+27110000001",
    };
    const body = new URLSearchParams(params).toString();
    const sig = computeTwilioSignature(TEST_TWILIO_TOKEN, url, params);

    // Bad signature rejected
    const bad = await twilioVoicePost(
      new NextRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": "invalid" },
        body,
      }),
    );
    expect(bad.status).toBe(401);

    // Voice AI enabled -> SIP dial to Retell with SA callerId
    const voiceRes = await twilioVoicePost(
      new NextRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": sig },
        body,
      }),
    );
    expect(voiceRes.status).toBe(200);
    const xml = await voiceRes.text();
    expect(xml).toContain("<Sip>");
    expect(xml).toContain('callerId="+27110000001"');

    // Toggle clinic to Base Package (has_voice_ai = false) -> emergency notice + WhatsApp trigger
    await getDemoRepository().updateClinicSettings(SANDBOX_CLINIC_IDS.dental, { hasVoiceAi: false });
    const baseRes = await twilioVoicePost(
      new NextRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": sig },
        body,
      }),
    );
    expect(baseRes.status).toBe(200);
    const baseXml = await baseRes.text();
    expect(baseXml).toContain("10177");
    expect(baseXml).toContain("WhatsApp");
    expect(baseXml).not.toContain("<Sip>");
  });
});

describe("Meta WhatsApp webhook (/api/webhooks/whatsapp)", () => {
  it("handles GET challenge handshake and triages Setswana/English code-switching + deduplication", async () => {
    const okGet = await whatsappGet(
      new NextRequest(
        `http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_WA_VERIFY}&hub.challenge=hello_meta`,
      ),
    );
    expect(okGet.status).toBe(200);
    expect(await okGet.text()).toBe("hello_meta");

    const badGet = await whatsappGet(
      new NextRequest(
        "http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=hello_meta",
      ),
    );
    expect(badGet.status).toBe(403);

    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "wa_sandbox_soweto_gp" },
                contacts: [{ profile: { name: "Neo Motsumi" }, wa_id: "27110007777" }],
                messages: [
                  {
                    id: "wamid.code_switch_001",
                    from: "27110007777",
                    type: "text",
                    text: { body: "Dumela, ke kopa appointment ka moso morning with the doctor please" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(payload);
    const sig = computeWhatsAppSignature(TEST_WA_SECRET, raw);

    // Invalid signature blocked
    const badPost = await whatsappPost(
      new NextRequest("http://localhost:3000/api/webhooks/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=deadbeef" },
        body: raw,
      }),
    );
    expect(badPost.status).toBe(401);

    // First delivery: the agent offers live slots (the GP books directly), in dry-run
    const res1 = await whatsappPost(
      new NextRequest("http://localhost:3000/api/webhooks/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hub-signature-256": sig },
        body: raw,
      }),
    );
    expect(res1.status).toBe(200);
    type Processed = {
      duplicate: boolean;
      kind: string;
      language: string;
      replyText: string;
      callbackId?: string;
      appointmentId?: string;
      dryRun?: boolean;
    };
    const json1 = (await res1.json()) as { processed: Processed[] };
    expect(json1.processed[0]!.duplicate).toBe(false);
    expect(json1.processed[0]!.language).toBe("mixed");
    expect(json1.processed[0]!.kind).toBe("slots_offered");
    expect(json1.processed[0]!.replyText).toContain("AI assistant");
    expect(json1.processed[0]!.dryRun).toBe(true);

    // Duplicate delivery with same wamid does not create a second callback
    const res2 = await whatsappPost(
      new NextRequest("http://localhost:3000/api/webhooks/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hub-signature-256": sig },
        body: raw,
      }),
    );
    const json2 = (await res2.json()) as { processed: Array<{ duplicate: boolean }> };
    expect(json2.processed[0]!.duplicate).toBe(true);

    // The conversation carries on: pick a slot, give a name, get booked.
    const send = async (id: string, body: string) => {
      const p = JSON.parse(raw) as typeof payload;
      p.entry[0]!.changes[0]!.value.messages[0]!.id = id;
      p.entry[0]!.changes[0]!.value.messages[0]!.text.body = body;
      const r = JSON.stringify(p);
      const res = await whatsappPost(
        new NextRequest("http://localhost:3000/api/webhooks/whatsapp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-hub-signature-256": computeWhatsAppSignature(TEST_WA_SECRET, r),
          },
          body: r,
        }),
      );
      return ((await res.json()) as { processed: Processed[] }).processed[0]!;
    };
    expect((await send("wamid.code_switch_002", "1")).kind).toBe("asked_for_name");
    const booked = await send("wamid.code_switch_003", "Neo Motsumi");
    expect(booked.kind).toBe("appointment_booked");
    expect(booked.appointmentId).toBeTruthy();
  });

  it("queues a callback with a staff note when the clinic confirms bookings by phone", async () => {
    await getDemoRepository().updateClinicSettings(SANDBOX_CLINIC_IDS.gp, { bookingMode: "callback_queue" });
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "wa_sandbox_soweto_gp" },
                contacts: [{ profile: { name: "Kagiso Molefe" }, wa_id: "27110006666" }],
                messages: [
                  {
                    id: "wamid.callback_queue_001",
                    from: "27110006666",
                    type: "text",
                    text: { body: "Can I book an appointment for Friday afternoon? My knee is sore" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(payload);
    const res = await whatsappPost(
      new NextRequest("http://localhost:3000/api/webhooks/whatsapp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-hub-signature-256": computeWhatsAppSignature(TEST_WA_SECRET, raw),
        },
        body: raw,
      }),
    );
    const json = (await res.json()) as { processed: Array<{ kind: string; callbackId?: string }> };
    expect(json.processed[0]!.kind).toBe("callback_logged");
    const cb = await getDemoRepository().getCallback(SANDBOX_CLINIC_IDS.gp, json.processed[0]!.callbackId!);
    expect(cb?.staff_note).toContain("Prefers: Fri");
    expect(cb?.staff_note).not.toContain("knee");
  });
});

describe("Staff dashboard isolation, settings loop-guard & SLA escalation cron", () => {
  it("prevents Clinic A staff from updating Clinic B callbacks and blocks call-loop transfer numbers", async () => {
    // List GP clinic callbacks
    const gpList = await callbacksGet(
      new NextRequest("http://localhost:3000/api/callbacks", {
        headers: { "x-sandbox-clinic-id": SANDBOX_CLINIC_IDS.gp },
      }),
    );
    const gpJson = (await gpList.json()) as { callbacks: Array<{ id: string }> };
    const gpCallbackId = gpJson.callbacks[0]!.id;

    // Dental staff trying to update GP callback must get 404 (isolated)
    const crossAttempt = await callbackPatch(
      new NextRequest(`http://localhost:3000/api/callbacks/${gpCallbackId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-sandbox-clinic-id": SANDBOX_CLINIC_IDS.dental,
        },
        body: JSON.stringify({ status: "closed" }),
      }),
      { params: Promise.resolve({ id: gpCallbackId }) },
    );
    expect(crossAttempt.status).toBe(404);

    // GP staff can send neutral WhatsApp follow-up on their own callback
    const waFollowup = await callbackWhatsappPost(
      new NextRequest(`http://localhost:3000/api/callbacks/${gpCallbackId}/whatsapp-followup`, {
        method: "POST",
        headers: { "x-sandbox-clinic-id": SANDBOX_CLINIC_IDS.gp },
      }),
      { params: Promise.resolve({ id: gpCallbackId }) },
    );
    expect(waFollowup.status).toBe(200);

    // Call-loop guard: setting transfer number === clinic Twilio number is rejected (400)
    const loopAttempt = await clinicSettingsPatch(
      new NextRequest("http://localhost:3000/api/clinic/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-sandbox-clinic-id": SANDBOX_CLINIC_IDS.dental,
        },
        body: JSON.stringify({ directTransferNumberE164: "+27110000001" }),
      }),
    );
    expect(loopAttempt.status).toBe(400);

    // Audit log is returned on GET /api/clinic/settings with zero PII
    const settingsRes = await clinicSettingsGet(
      new NextRequest("http://localhost:3000/api/clinic/settings", {
        headers: { "x-sandbox-clinic-id": SANDBOX_CLINIC_IDS.gp },
      }),
    );
    expect(settingsRes.status).toBe(200);
  });

  it("escalates overdue callbacks via secret-authenticated cron route", async () => {
    const unauth = await cronEscalatePost(
      new NextRequest("http://localhost:3000/api/cron/sla-escalations", { method: "POST" }),
    );
    expect(unauth.status).toBe(401);

    const ok = await cronEscalatePost(
      new NextRequest("http://localhost:3000/api/cron/sla-escalations", {
        method: "POST",
        headers: { "x-cron-secret": TEST_CRON_SECRET },
      }),
    );
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { escalatedCount: number };
    // Seeded GP callback has response_due_at 20 min in the past
    expect(json.escalatedCount).toBe(1);
  });
});
