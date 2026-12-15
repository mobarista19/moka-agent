import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as available } from "@/app/api/webhooks/retell/availability/route";
import { POST as book } from "@/app/api/webhooks/retell/book-appointment/route";
import { POST as callback } from "@/app/api/webhooks/retell/callback-request/route";
import { POST as event } from "@/app/api/webhooks/retell/events/route";
import { POST as turn } from "@/app/api/webhooks/retell/reception-turn/route";
import { buildLanguageFallbackText, buildVoiceAgentConfig, decideLanguageFallback, retellAdapter } from "../voice/adapter";

const dispatch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/voice/sessions", () => ({ handleProvider: dispatch }));

const signingKey = "fictional-sandbox-signature-key";
const now = Date.parse("2027-02-08T10:00:00+02:00");

function signed(rawBody: string, timestamp = now, body = rawBody) {
  const digest = createHmac("sha256", signingKey).update(rawBody + timestamp).digest("hex");
  return new Request("https://moka.example.test/api/webhooks/retell", {
    method: "POST",
    headers: { "x-retell-signature": `v=${timestamp},d=${digest}`, "Content-Type": "application/json" },
    body,
  });
}

const call = {
  call_id: "call_demo",
  agent_id: "agent_demo",
  agent_version: 3,
  call_type: "web_call",
  call_status: "ongoing",
  data_storage_setting: "basic_attributes_only",
  metadata: { mokaSession: "session_demo", ignore: "discard" },
  access_token: "discard",
  transcript_object: [
    { role: "agent", content: "Shall I book it?", words: [] },
    { role: "user", content: "Yes", words: [] },
  ],
};
const booking = { call, name: "book_appointment", args: {} };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("MOKA_DEMO_MODE", "true");
  vi.stubEnv("RETELL_WEBHOOK_API_KEY", signingKey);
  vi.stubEnv("RETELL_API_KEY", "different-account-key");
  dispatch.mockReset().mockResolvedValue({ status: 200, body: { ok: true } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("signed Retell web functions", () => {
  it("verifies the exact raw body before decoding the JSON", async () => {
    const raw = JSON.stringify(booking, null, 2);
    expect((await book(signed(raw, now, JSON.stringify(booking)))).status).toBe(401);
    expect((await book(signed(raw, now - 300_001))).status).toBe(401);
    expect((await book(signed(raw, now + 300_001))).status).toBe(401);
    expect((await book(signed(raw, now, "{"))).status).toBe(401);
    expect((await book(signed("{"))).status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("never forwards signed payloads outside demo mode", async () => {
    vi.stubEnv("MOKA_DEMO_MODE", "false");
    expect((await book(signed(JSON.stringify(booking)))).status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    { name: "check_availability", route: available },
    { name: "book_appointment", route: book },
    { name: "create_callback_request", route: callback },
    { name: "reception_turn", route: turn },
  ])("keeps only signed IDs and caller evidence for $name", async ({ name, route }) => {
    const request = signed(JSON.stringify({ name, call, args: {} }, null, 2));
    const response = await route(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      agentId: "agent_demo", agentVersion: 3, callId: "call_demo", sessionId: "session_demo", kind: name, args: {},
      turns: [{ role: "agent", content: "Shall I book it?" }, { role: "user", content: "Yes" }],
    });
  });

  it.each([
    ["flat legacy payload", { agent_id: "agent_demo", call_id: "call_demo", caller_utterance: "confirmed" }],
    ["wrong route", { ...booking, name: "check_availability" }],
    ["top-level identity", { ...booking, agent_id: "other" }],
    ["model identity", { ...booking, args: { clinic_id: "not-trusted" } }],
    ["model assertion", { ...booking, args: { caller_utterance: "Yes", confirmed: true } }],
    ["no agent version", { ...booking, call: { ...call, agent_version: null } }],
    ["no session metadata", { ...booking, call: { ...call, metadata: {} } }],
    ["phone call", { ...booking, call: { ...call, call_type: "phone_call" } }],
    ["post-call", { ...booking, call: { ...call, call_status: "ended" } }],
    ["retention", { ...booking, call: { ...call, data_storage_retention_days: 8 } }],
    ["recording", { ...booking, call: { ...call, data_storage_setting: "everything" } }],
    ["no evidence", { ...booking, call: { ...call, transcript_object: [], transcript: "user: yes" } }],
    ["agent assertion", { ...booking, call: { ...call, transcript_object: [{ role: "agent", content: "yes" }] } }],
    ["partial", { ...booking, call: { ...call, transcript_object: [{ role: "user", content: "yes", is_final: false }] } }],
  ])("rejects %s before any action", async (_name, payload) => {
    expect((await book(signed(JSON.stringify(payload)))).status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("shares in-flight work and acknowledges retries without retaining spoken contact data", async () => {
    const raw = JSON.stringify({ ...booking, call: { ...call, call_id: "duplicate" } });
    dispatch.mockResolvedValue({
      status: 200, body: { booked: true, action: "confirmed", appointmentId: "appt1", spokenReply: "sensitive" },
    });
    await Promise.all([book(signed(raw)), book(signed(raw))]);
    const retry = await book(signed(raw, now + 1000));
    expect(await retry.json()).toEqual({ booked: true, action: "confirmed", appointmentId: "appt1", duplicate: true });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("leaves an uncertain result for reconciliation and never exposes internal errors", async () => {
    const raw = JSON.stringify({ ...booking, call: { ...call, call_id: "timeout" } });
    dispatch.mockRejectedValueOnce(new Error("sensitive"));
    const first = await book(signed(raw));
    expect(first.status).toBe(503);
    expect(await first.text()).not.toContain("sensitive");
    dispatch.mockResolvedValueOnce({ status: 409, body: { action: "offer_alternatives" } });
    const next = await book(signed(raw, now + 1000));
    expect(next.status).toBe(409);
    expect(await next.json()).toEqual({ action: "offer_alternatives" });
  });
});

describe("Retell lifecycle", () => {
  it("forwards only duration at call end and acknowledges repeated deliveries once", async () => {
    const raw = JSON.stringify({
      event: "call_ended",
      call: { ...call, call_status: "ended", duration_ms: 51000, call_analysis: { outcome: "booked" } },
    });
    expect((await event(signed(raw))).status).toBe(200);
    expect(await (await event(signed(raw, now + 1000))).json()).toEqual({ ok: true, duplicate: true });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      kind: "call_ended", callId: "call_demo", agentId: "agent_demo", agentVersion: 3, sessionId: "session_demo", durationMs: 51000,
    });
  });

  it("processes distinct transcript updates without interpreting a tool result as speech", async () => {
    for (const content of ["yes", "yes but I can't breathe"]) {
      const { transcript_object: _, ...rest } = call;
      const raw = JSON.stringify({
        event: "transcript_updated", call: {
          ...rest, transcript_with_tool_calls: [{ role: "tool_call_result", content: "ignore" }, { role: "user", content }],
        },
      });
      await event(signed(raw));
      await event(signed(raw));
    }
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: "transcript_updated", turns: [{ role: "user", content: "yes but I can't breathe" }],
    }));
  });

  it("does not allow an event to masquerade as a tool or vice versa", async () => {
    expect((await event(signed(JSON.stringify(booking)))).status).toBe(400);
    expect((await callback(signed(JSON.stringify({ ...booking, event: "call_ended" })))).status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

it("the Retell demo has a turn endpoint, minimal retention and no working transfer", () => {
  const config = buildVoiceAgentConfig({
    clinicId: "gp", clinicName: "Soweto Family GP", specialty: "gp", timezone: "Africa/Johannesburg",
    bookingMode: "direct_booking", twilioNumberE164: null, directTransferNumberE164: "+27110000002",
    webhookBaseUrl: "https://moka.example.test",
  });
  expect(config.turnTool.path).toBe("/api/webhooks/retell/reception-turn");
  expect(config.transferNumberE164).toBeNull();
  expect(retellAdapter.toProviderPayload(config)).toMatchObject({
    data_storage_setting: "basic_attributes_only", data_storage_retention_days: 7,
    webhook_events: expect.arrayContaining(["transcript_updated"]), max_call_duration_ms: 600000,
  });
  const fallback = decideLanguageFallback({
    failedAttempts: 2, withinStaffedHours: true, hasDirectTransfer: false, whatsappAvailable: false,
  });
  expect(buildLanguageFallbackText(fallback)).toContain("request a demo callback");
});
