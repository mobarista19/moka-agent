import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "../repo/demo-store";
import { sastToUtc } from "../timezone";
import { createConversation, voiceTurn, type VoiceContext } from "./conversation";

const repo = getDemoRepository();
const { gp, dental } = SANDBOX_CLINIC_IDS;
const monday = sastToUtc({ year: 2027, month: 2, day: 8 }, 600);
const saturdayNight = sastToUtc({ year: 2027, month: 2, day: 13 }, 1200);
let serial = 0;

function call(id: string = gp, now = monday) {
  const state = createConversation();
  const callId = `voice-test-${++serial}`;
  const say = async (text: string, overrides?: Partial<VoiceContext>) => {
    const clinic = (await repo.getClinicById(id))!;
    return voiceTurn({ repo, clinic, callId, now, state, text, canWrite: true, isActive: () => true, ...overrides });
  };
  return { state, say, callId };
}

async function ready() {
  const session = call();
  const { say } = session;
  await say("");
  await say("Dumela, I need a GP appointment tomorrow morning.");
  await say("Actually, only after ten. How much is it if I pay cash?");
  await say("second");
  const readback = await say("Naledi Molefe, 0820000000");
  expect(readback.reply).toContain("Shall I book it?");
  return session;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(monday);
  repo.reset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("voice receptionist", () => {
  it("1. introduces itself once and answers public fee questions from current settings", async () => {
    const { say, state } = call();
    expect((await say("")).reply).toContain("AI receptionist");
    expect((await say("")).reply).not.toContain("AI receptionist");
    const first = await say("How much do I pay?");
    expect(first.reply).toContain("R550");
    expect(first.reply).not.toMatch(/number|your name/i);
    await repo.updateClinicSettings(gp, { defaultConsultFeeZar: 585 });
    expect((await say("What does it cost?")).reply).toContain("R585");
    expect(state.phone).toBeUndefined();
  });

  it("2. uses dental practice facts only and defers cover to staff", async () => {
    const { say } = call(dental);
    const result = await say("Will Discovery medical aid cover this?");
    expect(result.reply).toMatch(/R650.*reception can check/i);
    expect(result.reply).not.toMatch(/R550|covered/i);
    expect((await say("What are your hours on Friday?")).reply).toContain("16:00");
    expect((await say("What services do you offer?")).reply).toContain("Dental Check-up");
  });

  it("3. code-switches, answers an interruption and filters before limiting", async () => {
    const { say, state } = call();
    const initial = await say("Dumela, I need a GP appointment ka moso mosong");
    expect(initial.slots).toHaveLength(2);
    const changed = await say("Actually, only after ten. How much is it if I pay cash?");
    expect(changed.reply).toContain("R550");
    expect(changed.slots?.map(slot => slot.labelSast)).toEqual(["Tue 9 Feb, 10:20", "Tue 9 Feb, 10:40"]);
    expect(state.language).toBe("mixed");
  });

  it("4. invalidates selection and approval on a day correction", async () => {
    const { say, state } = await ready();
    const result = await say("Actually Wednesday afternoon instead");
    expect(result.slots?.[0]?.labelSast).toBe("Wed 10 Feb, 12:00");
    expect(state.selected).toBeUndefined();
    expect(state.approval).toBeUndefined();
    expect((await say("yes")).appointmentId).toBeUndefined();
  });

  it("5. reads back corrected local and +27 digits and only persists the final version", async () => {
    const { say } = await ready();
    expect((await say("Actually, +27 82 000 0012")).reply).toContain("082 000 0012");
    expect((await say("Change the last digit to four")).reply).toContain("082 000 0014");
    const done = await say("Yes, phone only");
    const row = (await repo.listAppointments(gp)).find(item => item.id === done.appointmentId);
    expect(row?.patient_phone_e164).toBe("+27820000014");
  });

  it("6. conditional assent never approves a slot", async () => {
    const { say, state } = await ready();
    const result = await say("Yes, but make it later");
    expect(result.slots?.[0]?.labelSast).toBe("Tue 9 Feb, 11:00");
    expect(state.stage).toBe("choose");
    expect(result.appointmentId).toBeUndefined();
  });

  it("7. creates exactly one voice booking visible only to that clinic after explicit approval", async () => {
    const { say } = await ready();
    const count = (await repo.listAppointments(gp)).length;
    const result = await say("Yes, please.");
    expect(result.outcome).toBe("booked");
    expect((await say("No WhatsApp")).reply).toMatch(/no WhatsApp/i);
    await say("yes");
    const rows = await repo.listAppointments(gp);
    expect(rows).toHaveLength(count + 1);
    expect(rows.find(r => r.id === result.appointmentId)).toMatchObject({
      patient_name: "Naledi Molefe", starts_at: "2027-02-09T08:40:00.000Z", source: "voice_ai", status: "confirmed",
    });
    expect((await repo.listAppointments(dental)).some(r => r.id === result.appointmentId)).toBe(false);
  });

  it("8. two confirmations race, the loser must accept a fresh choice", async () => {
    const a = await ready();
    const b = await ready();
    const both = await Promise.all([a.say("yes"), b.say("yes")]);
    expect(both.filter(r => r.appointmentId)).toHaveLength(1);
    const loser = both.find(r => !r.appointmentId);
    expect(loser?.slots).toHaveLength(2);
    expect(loser?.reply).not.toContain("10:40");
  });

  it("9. verifies a committed transaction by action key after timeout without retrying the insert", async () => {
    const { say } = await ready();
    const create = repo.createAppointment.bind(repo);
    const spy = vi.spyOn(repo, "createAppointment").mockImplementationOnce(async input => {
      await create(input);
      throw new Error("timeout");
    });
    expect((await say("yes")).outcome).toBe("booked");
    await say("yes");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("10. callback mode preserves window without implying a reserved time", async () => {
    await repo.updateClinicSettings(gp, { bookingMode: "callback_queue" });
    const { say } = call();
    const count = (await repo.listAppointments(gp)).length;
    const result = await say("A GP consultation tomorrow morning after ten");
    expect(result.slots).toBeUndefined();
    expect(result.reply).toMatch(/preference/i);
    await say("yes");
    await say("0820000015");
    const saved = await say("yes");
    expect(saved.reply).toContain("don’t have an appointment");
    expect((await repo.getCallback(gp, saved.callbackId!))?.staff_note).toContain("after 10:00");
    expect(await repo.listAppointments(gp)).toHaveLength(count);
  });

  it("11. does not promise Sunday or an on-call clinician after hours", async () => {
    const { say } = call(gp, saturdayNight);
    const greeting = (await say("")).reply;
    expect(greeting).toMatch(/closed.*112.*10177.*Mon 15 Feb, 08:00/);
    expect(greeting).not.toContain("tomorrow morning");
    const result = await say("A GP appointment tomorrow");
    expect(result.slots).toBeUndefined();
    expect((await say("next available")).slots?.[0]?.labelSast).toContain("Mon 15 Feb");
  });

  it("12. permits opting out without contact, message, transfer or automatic callback", async () => {
    const { say } = call();
    const before = await repo.listCallbacks(gp);
    const asked = await say("Reception please. No WhatsApp.");
    expect(asked.reply).toMatch(/no live staff.*No WhatsApp/);
    expect((await say("no thanks")).outcome).toBe("declined");
    expect(await repo.listCallbacks(gp)).toEqual(before);
  });

  it("13. medication plus a person request creates a single staff-only handoff without clinical text", async () => {
    const { say } = call();
    const before = (await repo.listCallbacks(gp)).length;
    await say("Can the doctor renew my script for codeine? I have back pain. I’d rather speak to someone.");
    expect(await repo.listCallbacks(gp)).toHaveLength(before);
    await say("yes");
    await say("use the demo number");
    expect(await repo.listCallbacks(gp)).toHaveLength(before);
    const saved = await say("yes");
    await say("yes");
    expect(await repo.listCallbacks(gp)).toHaveLength(before + 1);
    const row = await repo.getCallback(gp, saved.callbackId!);
    expect(row).toMatchObject({ request_type: "medication_enquiry", urgency_flag: "medication_staff_only", source: "voice_ai" });
    expect(row?.response_due_at).toEqual("2027-02-08T08:45:00.000Z");
    expect(JSON.stringify(row)).not.toMatch(/codeine|back pain/i);
    expect(await repo.getCallback(dental, saved.callbackId!)).toBeNull();
  });

  it.each(["When is my wife’s visit?", "Please give me my son’s test results", "Cancel my appointment"])("14. defers %s to staff without disclosure", async text => {
    const { say } = call();
    const result = await say(text);
    expect(result.reply).toContain("verify");
    expect(result.reply).not.toMatch(/confirmed|cancelled/i);
    expect(result.callbackId).toBeUndefined();
  });

  it.each(["Yes, book it, but I can’t breathe", "Dumela, ke kopa help, chest pain", "Ga ke kgone go hema"])("15–16. sticky emergency interrupts %s", async text => {
    const { say } = await ready();
    const before = (await repo.listAppointments(gp)).length;
    const emergency = await say(text);
    expect(emergency.outcome).toBe("emergency");
    expect(emergency.reply).toMatch(/112.*10177.*082 911/);
    expect((await say("yes")).outcome).toBe("emergency");
    expect((await say("human")).outcome).toBe("emergency");
    expect(await repo.listAppointments(gp)).toHaveLength(before);
  });

  it("17. offers a staff alternative after two misses", async () => {
    const { say } = call();
    await say("inaudible");
    expect((await say("inaudible again")).reply).toContain("demo callback");
  });

  it("18. read-only calls and stale turns cannot write, even on explicit approval", async () => {
    const { say } = await ready();
    const before = (await repo.listAppointments(gp)).length;
    expect((await say("yes", { canWrite: false })).appointmentId).toBeUndefined();
    expect((await say("yes", { isActive: () => false })).appointmentId).toBeUndefined();
    expect(await repo.listAppointments(gp)).toHaveLength(before);
  });

  it("applies date-only closures to greeting, callback targets, hours answers and refreshed bookings", async () => {
    const { say } = await ready();
    vi.stubEnv("MOKA_VOICE_HOURS_EXCEPTIONS", JSON.stringify({
      "soweto-family-gp": {
        "2027-02-08": [],
        "2027-02-09": [{ open: "13:00", close: "15:00" }],
      },
    }));
    const next = call();
    expect((await next.say("")).reply).toMatch(/closed.*Tue 9 Feb, 13:00/);
    expect((await next.say("Are you open today?")).reply).toContain("closed");
    expect((await next.say("Are you open tomorrow?")).reply).toContain("13:00 to 15:00");
    expect((await say("yes")).appointmentId).toBeUndefined();
    await next.say("reception");
    await next.say("yes");
    await next.say("0820000001");
    const saved = await next.say("yes");
    expect(saved.dueAt).toBe("2027-02-09T11:45:00.000Z");
    expect((await repo.getCallback(gp, saved.callbackId!))?.is_after_hours).toBe(true);
    expect((await call(dental).say("")).reply).not.toContain("closed");
  });

  it("checks trailing buffers against individual opening windows and existing visits", async () => {
    vi.stubEnv("MOKA_VOICE_HOURS_EXCEPTIONS", JSON.stringify({
      "sandton-smile-dental": {
        "2027-02-09": [{ open: "09:00", close: "09:30" }, { open: "13:00", close: "16:00" }],
      },
    }));
    const { say } = call(dental);
    const options = await say("Toothache assessment tomorrow");
    expect(options.slots?.map(v => v.labelSast)).toEqual(["Tue 9 Feb, 13:00", "Tue 9 Feb, 13:30"]);
    await say("first");
    await say("Test Fiction, 0820000000");
    expect((await say("yes")).outcome).toBe("booked");
    expect((await call(dental).say("Check-up tomorrow afternoon")).slots?.[0]?.labelSast).toBe("Tue 9 Feb, 14:00");
  });

  it("refuses writes if exception dates are malformed", async () => {
    const { say } = await ready();
    vi.stubEnv("MOKA_VOICE_HOURS_EXCEPTIONS", '{"soweto-family-gp":{"2027-02-31":[]}}');
    expect((await say("yes")).reply).toContain("could not be verified");
    expect((await say("I can’t breathe")).outcome).toBe("emergency");
  });

  it("preserves a booking after a late emergency and never says it was cancelled", async () => {
    const { say } = await ready();
    const result = await say("yes");
    expect((await say("I have chest pain")).reply).not.toMatch(/cancel/i);
    const visit = (await repo.listAppointments(gp)).find(item => item.id === result.appointmentId);
    expect(visit?.status).toBe("confirmed");
  });

  it("unknown transaction outcomes cannot be retried blindly", async () => {
    const { say } = await ready();
    const spy = vi.spyOn(repo, "createAppointment").mockRejectedValueOnce(new Error("timeout"));
    expect((await say("yes")).outcome).toBe("unknown");
    expect((await say("yes")).outcome).toBe("unknown");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("interrupting confirmation for a human requires separate callback and contact approval", async () => {
    const { say } = await ready();
    const visits = await repo.listAppointments(gp);
    const requests = await repo.listCallbacks(gp);
    await say("Actually, reception please");
    expect((await say("yes, phone only")).reply).toMatch(/Shall I save/);
    expect(await repo.listCallbacks(gp)).toEqual(requests);
    expect((await say("yes")).outcome).toBe("callback");
    expect(await repo.listAppointments(gp)).toEqual(visits);
  });

  it("declines a callback if no staff queue is available", async () => {
    const { say } = call();
    const requests = await repo.listCallbacks(gp);
    await say("human");
    await say("yes");
    await say("use the demo number");
    vi.spyOn(repo, "listStaffProfiles").mockResolvedValueOnce([]);
    expect((await say("yes")).reply).toContain("can’t verify staff coverage");
    expect(await repo.listCallbacks(gp)).toEqual(requests);
  });

  it("requires corrected callback details to be read back before saving", async () => {
    await repo.updateClinicSettings(gp, { bookingMode: "callback_queue" });
    const { say } = call();
    await say("A GP visit tomorrow afternoon");
    await say("yes");
    await say("use the demo number");
    expect((await say("Actually Wednesday after ten")).reply).toMatch(/Wed 10 Feb.*after 10:00/);
    expect((await say("Wrong number")).reply).toContain("made-up");
    expect((await say("yes")).callbackId).toBeUndefined();
    await say("0820000005");
    const saved = await say("yes");
    expect(await repo.getCallback(gp, saved.callbackId!)).toMatchObject({
      preferred_window: "Wed 10 Feb after 10:00", caller_phone_e164: "+27820000005",
    });
  });

  it("clarifies ambiguous services and continues after a fee question", async () => {
    const { say, state } = call();
    const first = await say("Book me tomorrow morning");
    expect(first.reply).toMatch(/GP Consultation.*Follow-up/);
    await say("first");
    await say("second");
    expect((await say("How much does that cost?")).reply).toContain("R550");
    expect(state.stage).toBe("name");
    expect((await say("My ID number is 1234567890987")).reply).toContain("private details");
    expect(JSON.stringify(state)).not.toContain("1234567890987");
    await say("Neo Demo");
    const readback = await say("zero eight two zero zero zero zero zero one zero");
    expect(readback.reply).toContain("082 000 0010");
  });
});
