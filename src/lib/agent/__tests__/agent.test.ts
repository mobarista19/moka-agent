import { beforeEach, describe, expect, it } from "vitest";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "../../repo";
import type { ClinicRow } from "../../supabase/types";
import { sastToUtc } from "../../timezone";
import { buildWhatsAppDisclosure, matchService, preferenceLabel, runAgentTurn } from "../agent";
import type { AgentBrain, BrainDecision } from "../brain";

// Monday 1 March 2027, 10:00 and 23:15 South African time.
const MONDAY_10AM = sastToUtc({ year: 2027, month: 3, day: 1 }, 10 * 60);
const MONDAY_NIGHT = sastToUtc({ year: 2027, month: 3, day: 1 }, 23 * 60 + 15);

const repo = getDemoRepository();
let counter = 0;

async function clinic(id: string): Promise<ClinicRow> {
  const c = await repo.getClinicById(id);
  if (!c) throw new Error("sandbox clinic missing");
  return c;
}

async function say(
  clinicId: string,
  text: string,
  phone: string,
  options: { now?: Date; brain?: AgentBrain } = {},
) {
  return runAgentTurn({
    repo,
    clinic: await clinic(clinicId),
    peerPhoneE164: phone,
    contactName: "Neo Motsumi",
    text,
    messageId: `wamid.test_${++counter}`,
    now: options.now ?? MONDAY_10AM,
    brain: options.brain,
  });
}

async function callback(clinicId: string, id: string | undefined) {
  const all = await repo.listCallbacks(clinicId);
  return all.find((c) => c.id === id);
}

function fakeBrain(decision: Partial<BrainDecision>): AgentBrain {
  return {
    name: "anthropic",
    decide: async () => ({
      intent: "other",
      slotNumber: null,
      patientName: null,
      preferredDate: null,
      timeOfDay: null,
      needsStaff: false,
      reply: null,
      ...decision,
    }),
  };
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  delete process.env.ANTHROPIC_API_KEY;
  repo.reset();
});

describe("WhatsApp agent: direct booking", () => {
  it("offers two live slots, takes a pick and a name, then books", async () => {
    const phone = "+27110001001";
    const first = await say(SANDBOX_CLINIC_IDS.gp, "Dumela, ke kopa appointment ka moso morning with the doctor please", phone);
    expect(first.outcome).toBe("slots_offered");
    expect(first.language).toBe("mixed");
    expect(first.replyText).toContain(buildWhatsAppDisclosure((await clinic(SANDBOX_CLINIC_IDS.gp)).name));
    expect(first.replyText).toContain("Tue 2 Mar, 08:00");
    expect(first.replyText).toContain("reply 1 or 2");

    const pick = await say(SANDBOX_CLINIC_IDS.gp, "2", phone);
    expect(pick.outcome).toBe("asked_for_name");
    expect(pick.replyText).not.toContain("AI assistant");

    const booked = await say(SANDBOX_CLINIC_IDS.gp, "Thabo Nkosi", phone);
    expect(booked.outcome).toBe("appointment_booked");
    expect(booked.appointmentId).toBeTruthy();
    expect(booked.replyText).toContain("All set, Thabo");

    const appts = await repo.listAppointments(SANDBOX_CLINIC_IDS.gp);
    const appt = appts.find((a) => a.id === booked.appointmentId);
    expect(appt?.patient_name).toBe("Thabo Nkosi");
    expect(appt?.source).toBe("whatsapp");
    expect(appt?.patient_phone_e164).toBe(phone);

    // Booking steps are cleared, but the disclosure is not repeated.
    const state = await repo.getAgentConversation(SANDBOX_CLINIC_IDS.gp, phone);
    expect(state?.stage).toBe("idle");
    const next = await say(SANDBOX_CLINIC_IDS.gp, "hello", phone);
    expect(next.replyText).not.toContain("AI assistant");
  });

  it("re-offers fresh slots when the picked slot is taken before the name arrives", async () => {
    const phone = "+27110001002";
    await say(SANDBOX_CLINIC_IDS.dental, "I'd like to book a check-up", phone);
    await say(SANDBOX_CLINIC_IDS.dental, "1", phone);
    const row = await repo.getAgentConversation(SANDBOX_CLINIC_IDS.dental, phone);
    const chosen = (row?.state_json as unknown as { chosenSlot: { startsAt: string; endsAt: string } }).chosenSlot;
    await repo.createAppointment({
      clinicId: SANDBOX_CLINIC_IDS.dental,
      serviceTypeId: null,
      idempotencyKey: "test:steal-slot",
      patientName: "Someone Else",
      patientPhoneE164: "+27110009998",
      startsAt: chosen.startsAt,
      endsAt: chosen.endsAt,
      source: "staff",
    });

    const result = await say(SANDBOX_CLINIC_IDS.dental, "My name is Lerato Dlamini", phone);
    expect(result.outcome).toBe("slot_taken_reoffered");
    expect(result.appointmentId).toBeUndefined();
    expect(result.replyText).toContain("has just been taken");
  });

  it("is honest after hours and still offers the requested day", async () => {
    const result = await say(
      SANDBOX_CLINIC_IDS.dental,
      "Hi, can I get an appointment for a toothache on Friday afternoon?",
      "+27110001003",
      { now: MONDAY_NIGHT },
    );
    expect(result.outcome).toBe("slots_offered");
    expect(result.replyText).toContain("closed right now");
    expect(result.replyText).toContain("10177");
    expect(result.replyText).toContain("Fri 5 Mar, 12:00");
  });
});

describe("WhatsApp agent: callback queue mode", () => {
  it("logs a callback with a booking-only staff note and never promises a time", async () => {
    await repo.updateClinicSettings(SANDBOX_CLINIC_IDS.gp, { bookingMode: "callback_queue" });
    const result = await say(
      SANDBOX_CLINIC_IDS.gp,
      "Can I book a follow-up for Friday afternoon? My knee is sore",
      "+27110002001",
      { now: MONDAY_NIGHT },
    );
    expect(result.outcome).toBe("callback_logged");
    expect(result.replyText).toContain("not a confirmed appointment");

    const cb = await callback(SANDBOX_CLINIC_IDS.gp, result.callbackId);
    expect(cb?.request_type).toBe("new_appointment");
    expect(cb?.preferred_window).toBe("Fri 5 Mar, afternoon");
    expect(cb?.is_after_hours).toBe(true);
    expect(cb?.staff_note).toContain("Service: Follow-up Visit");
    expect(cb?.staff_note).toContain("Prefers: Fri 5 Mar, afternoon");
    // Nothing the patient typed about their body is kept.
    expect(cb?.staff_note).not.toContain("knee");
    expect(cb?.preferred_window).not.toContain("knee");
  });
});

describe("WhatsApp agent: safety rules come first", () => {
  it("refers emergencies without creating a callback", async () => {
    const before = (await repo.listCallbacks(SANDBOX_CLINIC_IDS.gp)).length;
    const result = await say(SANDBOX_CLINIC_IDS.gp, "my baby is not breathing", "+27110003001", {
      brain: fakeBrain({ intent: "book" }),
    });
    expect(result.outcome).toBe("emergency_referred");
    expect(result.brain).toBe("none");
    expect(result.replyText).toContain("10177");
    expect(result.replyText).not.toContain("hang up");
    expect((await repo.listCallbacks(SANDBOX_CLINIC_IDS.gp)).length).toBe(before);
  });

  it("sends medicine requests to staff", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.gp, "I need a repeat script for my chronic meds", "+27110003002");
    expect(result.outcome).toBe("medication_staff_only");
    const cb = await callback(SANDBOX_CLINIC_IDS.gp, result.callbackId);
    expect(cb?.urgency_flag).toBe("medication_staff_only");
    expect(cb?.staff_note).toContain("Medicine or script request");
    expect(cb?.staff_note).not.toContain("chronic");
  });

  it("hands over to a person on request", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.dental, "can I talk to a real person", "+27110003003");
    expect(result.outcome).toBe("human_handoff");
    expect(result.callbackId).toBeTruthy();
  });

  it("passes reschedules and cancellations to staff", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.dental, "I need to cancel my appointment", "+27110003004");
    expect(result.outcome).toBe("reschedule_handoff");
    expect((await callback(SANDBOX_CLINIC_IDS.dental, result.callbackId))?.request_type).toBe("reschedule");
  });
});

describe("WhatsApp agent: practice questions and the model", () => {
  it("answers opening hours from the clinic's own settings", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.gp, "What are your hours?", "+27110004001");
    expect(result.outcome).toBe("practice_answer");
    expect(result.replyText).toContain("Mon-Fri 08:00-17:00");
  });

  it("asks staff when it cannot answer", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.gp, "Do you have parking?", "+27110004002");
    expect(result.outcome).toBe("staff_question_handoff");
    expect(result.callbackId).toBeTruthy();
  });

  it("falls back to the rules when the model fails", async () => {
    const broken: AgentBrain = {
      name: "anthropic",
      decide: async () => {
        throw new Error("timeout");
      },
    };
    const result = await say(SANDBOX_CLINIC_IDS.dental, "What are your hours?", "+27110004003", { brain: broken });
    expect(result.brain).toBe("rules");
    expect(result.brainFallback).toBe(true);
    expect(result.outcome).toBe("practice_answer");
  });

  it("uses a model reply that passes the guard", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.dental, "when do you open", "+27110004004", {
      brain: fakeBrain({ intent: "practice_question", reply: "We open at 08:00 on weekdays. Would you like a time?" }),
    });
    expect(result.replyText).toContain("We open at 08:00 on weekdays.");
    expect(result.modelReplyRejected).toBeUndefined();
  });

  it("replaces a model reply that claims a booking", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.dental, "can you fit me in?", "+27110004005", {
      brain: fakeBrain({ intent: "practice_question", reply: "Sure, you're booked for 9:00 tomorrow!" }),
    });
    expect(result.modelReplyRejected).toBe("booking_claim");
    expect(result.replyText).not.toContain("booked for");
  });

  it("replaces a model reply that gives medical advice", async () => {
    const result = await say(SANDBOX_CLINIC_IDS.dental, "what should I take?", "+27110004006", {
      brain: fakeBrain({ intent: "practice_question", reply: "You should take ibuprofen for the pain." }),
    });
    expect(result.modelReplyRejected).toBe("medical_advice");
    expect(result.replyText).toContain("can't give medical advice");
    expect(result.replyText).not.toContain("ibuprofen");
  });

  it("books through the model's decision but writes the booking reply itself", async () => {
    const phone = "+27110004007";
    const brain = fakeBrain({ intent: "book", preferredDate: "2027-03-02", timeOfDay: "morning", reply: "Booked!" });
    const result = await say(SANDBOX_CLINIC_IDS.gp, "tomorrow morning?", phone, { brain });
    expect(result.outcome).toBe("slots_offered");
    expect(result.replyText).not.toContain("Booked!");
    expect(result.replyText).toContain("Tue 2 Mar, 08:00");
  });
});

describe("agent helpers", () => {
  it("labels preferences without free text", () => {
    expect(preferenceLabel("2027-03-05", "afternoon")).toBe("Fri 5 Mar, afternoon");
    expect(preferenceLabel(null, "morning")).toBe("morning");
    expect(preferenceLabel(null, null)).toBeNull();
  });

  it("matches a named service only when one fits", async () => {
    const services = await repo.listServiceTypes(SANDBOX_CLINIC_IDS.dental, true);
    expect(matchService("I have a toothache", services)?.name).toBe("Toothache Assessment");
    expect(matchService("can I come in on Friday", services)).toBeNull();
  });
});
