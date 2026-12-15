import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserAction } from "./sessions";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "../repo/demo-store";

const clinic = "soweto-family-gp";
const repo = getDemoRepository();
const gp = SANDBOX_CLINIC_IDS.gp;
const start = () =>
  browserAction({
    clinic,
    action: "start",
    mode: "typed",
    scenario: "walkthrough",
  });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-02-08T09:00:00+02:00"));
  vi.stubEnv("MOKA_DEMO_MODE", "true");
  repo.reset();
});
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(610_000);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe("isolated browser sessions", () => {
  it("keeps the walkthrough in the future and stable across the 09:00 boundary", async () => {
    vi.setSystemTime(new Date("2027-02-05T16:30:00+02:00"));
    const { body } = await start();
    expect(body.clockLabel).toBe("Mon 8 Feb, 09:00");
    vi.setSystemTime(new Date("2027-02-08T08:59:59+02:00"));
    const another = await start();
    vi.advanceTimersByTime(2000);
    const status = await browserAction({
      action: "status",
      clinic,
      sessionId: another.body.sessionId,
    });
    expect(status.body.clockLabel).toBe("Mon 8 Feb, 09:00");
  });
  it("rejects missing approvals, duplicate turns, cross-practice use and disabled add-ons", async () => {
    vi.stubEnv("MOKA_DEMO_MODE", "false");
    expect((await start()).status).toBe(403);
    vi.stubEnv("MOKA_DEMO_MODE", "true");
    const { body } = await start();
    const req = {
      action: "turn",
      clinic,
      sessionId: body.sessionId,
      revision: 1,
      text: "GP tomorrow morning",
    };
    expect(
      (await browserAction({ ...req, clinic: "sandton-smile-dental" })).status,
    ).toBe(410);
    expect((await browserAction({ ...req, text: " " })).status).toBe(400);
    expect((await browserAction(req)).body.stage).toBe("choose");
    expect((await browserAction(req)).status).toBe(409);
    await repo.updateClinicSettings(gp, { hasVoiceAi: false });
    expect((await browserAction({ ...req, revision: 2 })).status).toBe(403);
    expect((await start()).status).toBe(403);
  });
  it("ends a dropped call before confirmation, logs it once and rejects old input", async () => {
    const {
      body: { sessionId },
    } = await start();
    const before = (await repo.listAppointments(gp)).length;
    let revision = 1;
    for (const text of [
      "GP appointment tomorrow morning",
      "second",
      "Naledi Molefe",
      "use the demo number",
    ]) {
      const { body } = await browserAction({
        action: "turn",
        clinic,
        sessionId,
        revision: revision++,
        text,
      });
      expect(body.revision).toBe(revision);
    }
    await browserAction({ action: "end", clinic, sessionId });
    expect(
      (
        await browserAction({
          action: "turn",
          clinic,
          sessionId,
          revision,
          text: "yes",
        })
      ).status,
    ).toBe(410);
    expect(await repo.listAppointments(gp)).toHaveLength(before);
    const calls = (await repo.listCallLogs(gp)).filter((c) =>
      c.external_call_id?.startsWith("typed_"),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      outcome: "dropped",
      caller_phone_e164: null,
      recording_enabled: false,
    });
    expect(JSON.stringify(calls)).not.toContain("Naledi");
  });
  it("never shares the contacts or state of two simultaneous callers and expires both", async () => {
    const a = await start(),
      b = await start();
    expect(a.body.sessionId).not.toEqual(b.body.sessionId);
    await browserAction({
      action: "turn",
      clinic,
      sessionId: a.body.sessionId,
      revision: 1,
      text: "Dumela, ga ke kgone go hema",
    });
    const status = () =>
      browserAction({ action: "status", clinic, sessionId: b.body.sessionId });
    expect((await status()).body.stage).toBe("start");
    await vi.advanceTimersByTimeAsync(600001);
    expect((await status()).status).toBe(410);
  });
  it("limits bursts while allowing later demo sessions", async () => {
    vi.advanceTimersByTime(120000);
    for (let i = 0; i < 30; i++) expect((await start()).status).toBe(200);
    expect((await start()).status).toBe(429);
    vi.advanceTimersByTime(60001);
    expect((await start()).status).toBe(200);
  });
});
