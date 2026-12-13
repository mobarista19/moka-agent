import { describe, expect, it } from "vitest";
import {
  VoiceConfigError,
  buildLanguageFallbackText,
  buildVoiceAgentConfig,
  decideLanguageFallback,
  retellAdapter,
  type VoiceClinicInput,
} from "../voice/adapter";
import { computeRetellSignature } from "../webhook-auth";

const clinic: VoiceClinicInput = {
  clinicId: "00000000-0000-4000-8000-0000000000b1",
  clinicName: "Soweto Family GP (Sandbox)",
  specialty: "gp",
  timezone: "Africa/Johannesburg",
  bookingMode: "direct_booking",
  twilioNumberE164: "+27110000002",
  directTransferNumberE164: "+27110000902",
  webhookBaseUrl: "https://moka.example.test",
};

describe("buildVoiceAgentConfig", () => {
  it("enforces Johannesburg time, recording off and minimal retention", () => {
    const c = buildVoiceAgentConfig(clinic);
    expect(c.timezone).toBe("Africa/Johannesburg");
    expect(c.recordingEnabled).toBe(false);
    expect(c.retentionDays).toBeLessThanOrEqual(7);
  });

  it("opens with the AI disclosure and a human opt-out", () => {
    const c = buildVoiceAgentConfig(clinic);
    expect(c.openingMessage.toLowerCase()).toContain("ai assistant");
    expect(c.openingMessage).toContain("Soweto Family GP (Sandbox)");
    expect(c.openingMessage.toLowerCase()).toContain("human");
  });

  it("carries the safety rules (emergency numbers, medication, no false confirmations)", () => {
    const rules = buildVoiceAgentConfig(clinic).promptRules.join(" ");
    expect(rules).toContain("10177");
    expect(rules).toContain("082 911");
    expect(rules.toLowerCase()).toContain("never diagnose");
    expect(rules).toContain("medication_staff_only");
    expect(rules).toContain("ONLY after the book_appointment tool returns success");
  });

  it("wires the three tools to the Week 2 webhook paths and one events webhook", () => {
    const c = buildVoiceAgentConfig(clinic);
    expect(c.tools.map((t) => t.path)).toEqual([
      "/api/webhooks/retell/availability",
      "/api/webhooks/retell/book-appointment",
      "/api/webhooks/retell/callback-request",
    ]);
    expect(c.webhookUrl).toBe("https://moka.example.test/api/webhooks/retell/events");
  });

  it("configures the code-switching safety net (2 attempts, never hang up)", () => {
    const cs = buildVoiceAgentConfig(clinic).codeSwitching;
    expect(cs.maxFailedAttempts).toBe(2);
    expect(cs.neverHangUpAbruptly).toBe(true);
    expect(cs.fallbackOrder).toEqual(["human_transfer", "whatsapp_text"]);
  });

  it("refuses a transfer number equal to the Twilio number (call loop)", () => {
    expect(() => buildVoiceAgentConfig({ ...clinic, directTransferNumberE164: clinic.twilioNumberE164 })).toThrow(VoiceConfigError);
  });

  it("allows no transfer number at all", () => {
    expect(buildVoiceAgentConfig({ ...clinic, directTransferNumberE164: null }).transferNumberE164).toBeNull();
  });

  it("refuses a non-Johannesburg timezone and non-https or invalid webhook URLs", () => {
    expect(() => buildVoiceAgentConfig({ ...clinic, timezone: "Asia/Karachi" })).toThrow(VoiceConfigError);
    expect(() => buildVoiceAgentConfig({ ...clinic, webhookBaseUrl: "http://insecure.example.test" })).toThrow(VoiceConfigError);
    expect(() => buildVoiceAgentConfig({ ...clinic, webhookBaseUrl: "not a url" })).toThrow(VoiceConfigError);
  });
});

describe("Retell adapter", () => {
  it("builds a payload with Johannesburg time and basic-attributes-only storage", () => {
    const payload = retellAdapter.toProviderPayload(buildVoiceAgentConfig(clinic));
    expect(payload.timezone).toBe("Africa/Johannesburg");
    expect(payload.data_storage_setting).toBe("basic_attributes_only");
    expect(payload.opt_in_signed_url).toBe(false);
    expect(payload.webhook_url).toBe("https://moka.example.test/api/webhooks/retell/events");
  });

  it("extracts the agent id from top-level or nested payloads, else null", () => {
    expect(retellAdapter.extractAgentId({ agent_id: "a1" })).toBe("a1");
    expect(retellAdapter.extractAgentId({ call: { agent_id: "a2" } })).toBe("a2");
    expect(retellAdapter.extractAgentId({ call: {} })).toBeNull();
    expect(retellAdapter.extractAgentId(null)).toBeNull();
    expect(retellAdapter.extractAgentId("x")).toBeNull();
  });

  it("verifies webhooks using RETELL_API_KEY from the environment and fails closed without it", () => {
    const body = JSON.stringify({ event: "call_started" });
    const now = Date.now();
    const key = "test-retell-api-key-not-real";
    const sig = computeRetellSignature(key, body, now);
    const headers = { get: (n: string) => (n.toLowerCase() === "x-retell-signature" ? sig : null) };

    const previous = process.env.RETELL_API_KEY;
    try {
      process.env.RETELL_API_KEY = key;
      expect(retellAdapter.verifyWebhook({ rawBody: body, headers, nowMs: now })).toBe(true);
      expect(retellAdapter.verifyWebhook({ rawBody: body + "x", headers, nowMs: now })).toBe(false);
      delete process.env.RETELL_API_KEY;
      expect(retellAdapter.verifyWebhook({ rawBody: body, headers, nowMs: now })).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.RETELL_API_KEY;
      else process.env.RETELL_API_KEY = previous;
    }
  });
});

describe("code-switching fallback", () => {
  const base = { withinStaffedHours: true, hasDirectTransfer: true };

  it("keeps trying until 2 failed attempts", () => {
    expect(decideLanguageFallback({ ...base, failedAttempts: 0 }).action).toBe("continue");
    expect(decideLanguageFallback({ ...base, failedAttempts: 1 }).action).toBe("continue");
  });

  it("after 2 attempts in staffed hours: offers transfer then WhatsApp, flags it, never hangs up", () => {
    const r = decideLanguageFallback({ ...base, failedAttempts: 2 });
    expect(r).toEqual({ action: "offer_fallback", offer: ["human_transfer", "whatsapp_text"], logCodeSwitching: true, hangUp: false });
  });

  it("after hours: WhatsApp only (no staff to transfer to)", () => {
    const r = decideLanguageFallback({ ...base, withinStaffedHours: false, failedAttempts: 3 });
    expect(r.action === "offer_fallback" && r.offer).toEqual(["whatsapp_text"]);
  });

  it("no transfer line configured: WhatsApp only", () => {
    const r = decideLanguageFallback({ ...base, hasDirectTransfer: false, failedAttempts: 2 });
    expect(r.action === "offer_fallback" && r.offer).toEqual(["whatsapp_text"]);
  });

  it("never returns an empty offer, even with nothing available", () => {
    const r = decideLanguageFallback({ withinStaffedHours: false, hasDirectTransfer: false, whatsappAvailable: false, failedAttempts: 2 });
    expect(r.action === "offer_fallback" && r.offer.length).toBeGreaterThan(0);
    expect(r.action === "offer_fallback" && r.hangUp).toBe(false);
  });

  it("apologises for itself and offers the right options in plain words", () => {
    const both = buildLanguageFallbackText(decideLanguageFallback({ ...base, failedAttempts: 2 }));
    expect(both).toContain("my limitation, not yours");
    expect(both).toContain("staff member");
    expect(both).toContain("WhatsApp");
    const wa = buildLanguageFallbackText(decideLanguageFallback({ ...base, withinStaffedHours: false, failedAttempts: 2 }));
    expect(wa).toContain("WhatsApp");
    expect(wa).not.toContain("put you through");
    expect(buildLanguageFallbackText({ action: "continue", logCodeSwitching: false })).toBe("");
  });
});
