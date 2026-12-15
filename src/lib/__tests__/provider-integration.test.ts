/** Real demo repository and routes. All provider traffic is local signed test data. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as browser } from "@/app/api/sandbox/voice/route";
import { POST as available } from "@/app/api/webhooks/retell/availability/route";
import { POST as book } from "@/app/api/webhooks/retell/book-appointment/route";
import { POST as callback } from "@/app/api/webhooks/retell/callback-request/route";
import { POST as event } from "@/app/api/webhooks/retell/events/route";
import { POST as turn } from "@/app/api/webhooks/retell/reception-turn/route";
import { getDemoRepository, SANDBOX_CLINIC_IDS, SANDBOX_SERVICE_IDS } from "../repo/demo-store";
import { computeRetellSignature } from "../webhook-auth";

const repo = getDemoRepository();
const { gp, dental } = SANDBOX_CLINIC_IDS;
const site = "https://moka.example.test";
const key = "fictional-retell-signing-key";
const agent = {
  agent_id: "agent_gp_demo", version: 3,
  data_storage_setting: "basic_attributes_only", data_storage_retention_days: 7,
  max_call_duration_ms: 600000, recording_enabled: false,
  webhook_url: site + "/api/webhooks/retell/events",
  webhook_events: ["call_started", "call_ended", "call_analyzed", "transcript_updated"],
};
const tools = { check_availability: available, book_appointment: book, create_callback_request: callback, reception_turn: turn };
const start = { action: "start", mode: "audio", consent: true };
const agentLookup = vi.fn();
let count = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-02-08T10:00:00+02:00"));
  repo.reset();
  vi.stubEnv("MOKA_DEMO_MODE", "true");
  vi.stubEnv("RETELL_API_KEY", "fictional-server-only-key");
  vi.stubEnv("RETELL_WEBHOOK_API_KEY", key);
  vi.stubEnv("RETELL_WEB_ENABLED", "true");
  vi.stubEnv("RETELL_SANDBOX_WRITES", "true");
  vi.stubEnv("RETELL_WEBHOOK_ORIGIN", site);
  vi.stubEnv("RETELL_WEB_PUBLIC_KEY", "public_key_example");
  vi.stubEnv("RETELL_GP_AGENT_ID", agent.agent_id);
  vi.stubEnv("RETELL_DENTAL_AGENT_ID", "agent_dental_demo");
  agentLookup.mockReset().mockImplementation(async () => Response.json(agent));
  vi.stubGlobal("fetch", agentLookup);
});

afterEach(async () => {
  // Expire unfinished sessions, including scenarios that deliberately lose access.
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function local(data: object) {
  return browser(new Request(site + "/api/sandbox/voice", {
    method: "POST", headers: { "Content-Type": "application/json", origin: site },
    body: JSON.stringify({ clinic: "soweto-family-gp", ...data }),
  }));
}

function signed(payload: object) {
  const body = JSON.stringify(payload);
  return new Request(site + "/api/webhooks/retell", {
    method: "POST", body, headers: {
      "Content-Type": "application/json", "x-retell-signature": computeRetellSignature(key, body, Date.now()),
    },
  });
}

async function connect() {
  const res = await local(start);
  expect(res.status).toBe(200);
  const greeting = await res.json();
  expect(greeting.reply).toContain("AI receptionist");
  expect(JSON.stringify(greeting)).not.toContain("fictional-server-only-key");
  const history = [{ role: "agent", content: greeting.reply }];
  const call = {
    call_type: "web_call", call_status: "ongoing", agent_id: agent.agent_id, agent_version: agent.version,
    call_id: `call_fictional_${++count}`, metadata: { mokaSession: greeting.sessionId },
    data_storage_setting: agent.data_storage_setting, transcript_object: history,
  };
  expect((await event(signed({ event: "call_started", call }))).status).toBe(200);

  async function say(text: string, name: keyof typeof tools = "reception_turn") {
    history.push({ role: "user", content: text });
    const payload = { name, call, args: {} };
    const retry = signed(payload);
    const response = await tools[name](signed(payload));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.spokenReply).toBeTruthy();
    history.push({ role: "agent", content: body.spokenReply });
    return { body, retry };
  }
  return { call, say, history };
}

async function ready() {
  const session = await connect();
  const { say } = session;
  await say("Dumela, I need a GP appointment tomorrow morning", "check_availability");
  const result = await say("Actually only after ten. How much if I pay cash?", "check_availability");
  expect(result.body.spokenReply).toContain("R550");
  expect(result.body.slotLabels).toEqual(["Tue 9 Feb, 10:20", "Tue 9 Feb, 10:40"]);
  await say("Second");
  await say("Naledi Molefe, 0820000000");
  const readBack = await say("Change the last digit to four");
  expect(readBack.body.spokenReply).toContain("082 000 0004");
  return session;
}

describe("Retell signed envelope through session and clinic diary", () => {
  it("confirms one corrected booking and reconciles duplicate tools and status events", async () => {
    const before = (await repo.listAppointments(gp)).length;
    const { call, say } = await ready();
    const { body, retry } = await say("Yes", "book_appointment");
    expect(body).toMatchObject({
      booked: true, action: "confirmed", appointmentId: expect.any(String),
      clinicId: gp, serviceId: SANDBOX_SERVICE_IDS.gpConsult, startsAt: "2027-02-09T08:40:00.000Z",
    });
    expect((await book(retry)).status).toBe(200);
    const end = { event: "call_ended", call: { ...call, duration_ms: 61000, call_status: "ended" } };
    expect((await event(signed(end))).status).toBe(200);
    expect((await event(signed(end))).status).toBe(200);
    const rows = await repo.listAppointments(gp);
    expect(rows).toHaveLength(before + 1);
    expect(rows.find(row => row.id === body.appointmentId)).toMatchObject({
      source: "voice_ai", patient_phone_e164: "+27820000004", status: "confirmed",
    });
    expect((await repo.listAppointments(dental)).some(row => row.id === body.appointmentId)).toBe(false);
    const logs = (await repo.listCallLogs(gp)).filter(row => row.external_call_id === call.call_id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ duration_seconds: 61, recording_enabled: false });
    expect(JSON.stringify(logs)).not.toMatch(/Naledi|0820000000|Dumela/);
  });

  it("saves one staff-only request and no appointment after two distinct consent checks", async () => {
    const before = (await repo.listCallbacks(gp)).length;
    const appointments = (await repo.listAppointments(gp)).length;
    const { say } = await connect();
    await say("Can someone renew my script for codeine? I want to speak to someone.");
    await say("yes");
    await say("use the demo number");
    expect(await repo.listCallbacks(gp)).toHaveLength(before);
    const { body, retry } = await say("yes", "create_callback_request");
    expect(body).toMatchObject({ booked: false, saved: true, callbackId: expect.any(String) });
    await callback(retry);
    expect(await repo.listCallbacks(gp)).toHaveLength(before + 1);
    expect(await repo.listAppointments(gp)).toHaveLength(appointments);
    const row = await repo.getCallback(gp, body.callbackId);
    expect(row).toMatchObject({ source: "voice_ai", urgency_flag: "medication_staff_only" });
    expect(JSON.stringify(row)).not.toContain("codeine");
  });

  it.each(["changed read-back", "provider writes disabled", "different tool"])("does not write on %s", async reason => {
    const before = (await repo.listAppointments(gp)).length;
    const { history, say } = await ready();
    if (reason === "changed read-back") history.at(-1)!.content = "Is tomorrow all right?";
    if (reason === "provider writes disabled") vi.stubEnv("RETELL_SANDBOX_WRITES", "false");
    const reply = await say("yes", reason === "different tool" ? "create_callback_request" : "book_appointment");
    expect(reply.body.booked).toBe(false);
    expect(await repo.listAppointments(gp)).toHaveLength(before);
  });

  it("blocks a stale confirmation after a signed urgent interruption even on a later incomplete history", async () => {
    const before = (await repo.listAppointments(gp)).length;
    const { call, say, history } = await ready();
    const transcript_object = [...history, { role: "user", content: "Dumela, I can't breathe" }];
    const update = await event(signed({ event: "transcript_updated", call: { ...call, transcript_object } }));
    expect(update.status).toBe(200);
    const reply = await say("yes", "book_appointment");
    expect(reply.body).toMatchObject({ booked: false, saved: false, action: "emergency_referred" });
    expect(reply.body.spokenReply).toContain("112");
    expect(await repo.listAppointments(gp)).toHaveLength(before);
  });

  it("blocks another agent, another call, missing turn evidence and a disabled add-on", async () => {
    const { call, history } = await connect();
    const send = (patch: object) => book(signed({ call: { ...call, ...patch }, name: "book_appointment", args: {} }));
    history.push({ role: "user", content: "yes" });
    expect((await send({ agent_id: "agent_dental_demo" })).status).toBe(403);
    expect((await send({ agent_version: 4 })).status).toBeGreaterThanOrEqual(400);
    expect((await send({ call_id: "other" })).status).toBe(409);
    expect((await send({ transcript_object: [] })).status).toBe(400);
    await repo.updateClinicSettings(gp, { hasVoiceAi: false });
    expect((await send({})).status).toBe(403);
  });

  it("requires consent before provider preflight", async () => {
    expect((await local({ ...start, consent: false })).status).toBe(403);
    expect(agentLookup).not.toHaveBeenCalled();
  });

  it.each([
    { data_storage_retention_days: null }, { data_storage_retention_days: 0 },
    { data_storage_retention_days: 8 }, { data_storage_setting: "everything" },
    { interruption_sensitivity: 0 }, { max_call_duration_ms: 600001 }, { recording_enabled: true }, { webhook_events: ["call_started", "call_ended"] },
    { webhook_url: "https://wrong.example.test/events" },
  ])("refuses a grant with invalid vendor settings %o", async patch => {
    agentLookup.mockResolvedValueOnce(Response.json({ ...agent, ...patch }));
    const result = await local(start);
    expect(result.status).toBe(503);
    expect(await result.json()).not.toHaveProperty("grant");
  });
});
