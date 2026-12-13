import { describe, expect, it } from "vitest";
import {
  REDACTED,
  buildAfterHoursPrompt,
  buildAiDisclosure,
  buildEmergencyReferralText,
  buildHumanOptOutText,
  buildMedicationStaffOnlyText,
  classifyMessage,
  detectEmergency,
  detectHumanRequest,
  detectMedicationRequest,
  redactString,
  sanitizeAuditMetadata,
  type EmergencyCategory,
} from "../safety";
import { at, hours } from "./fixtures";
import { nextOpeningTime } from "../timezone";

describe("detectEmergency: GP and dental emergencies", () => {
  const cases: [string, EmergencyCategory][] = [
    ["I have chest pain and my arm hurts", "chest_pain"],
    ["there is a pain in my chest", "chest_pain"],
    ["my chest is tight", "chest_pain"],
    ["he can't breathe", "breathing_difficulty"],
    ["She cannot breathe properly", "breathing_difficulty"],
    ["I'm having difficulty breathing", "breathing_difficulty"],
    ["shortness of breath since this morning", "breathing_difficulty"],
    ["the bleeding won't stop after my extraction", "heavy_bleeding"],
    ["I am bleeding heavily", "heavy_bleeding"],
    ["there is blood everywhere", "heavy_bleeding"],
    ["I think my dad is having a stroke", "stroke_signs"],
    ["her face is drooping on one side", "stroke_signs"],
    ["his speech is slurred, slurred speech", "stroke_signs"],
    ["my mother fainted just now", "fainting"],
    ["he passed out in the waiting room", "fainting"],
    ["she is unresponsive", "fainting"],
    ["I'm having a severe allergic reaction", "severe_allergic_reaction"],
    ["his throat is closing after the injection", "severe_allergic_reaction"],
    ["anaphylaxis", "severe_allergic_reaction"],
    ["I want to kill myself", "suicidal_crisis"],
    ["I don't want to live anymore", "suicidal_crisis"],
    ["thinking about suicide", "suicidal_crisis"],
    ["my baby has a high fever", "infant_high_fever"],
    ["newborn with a temperature", "infant_high_fever"],
    ["my 3 month old is burning up with fever", "infant_high_fever"],
    ["my face is swollen and I can't swallow", "airway_swelling"],
    ["the swelling in my jaw is spreading to my neck", "airway_swelling"],
    ["swollen cheek, difficulty breathing and swallowing", "airway_swelling"],
  ];

  it.each(cases)("flags %j as %s", (text, category) => {
    const r = detectEmergency(text);
    expect(r.isEmergency).toBe(true);
    expect(r.categories).toContain(category);
  });

  it("handles curly apostrophes, shouting and 'cant' typos", () => {
    expect(detectEmergency("I CAN’T BREATHE").isEmergency).toBe(true);
    expect(detectEmergency("i cant breathe").isEmergency).toBe(true);
    expect(detectEmergency("CHEST PAIN!!!").isEmergency).toBe(true);
  });

  it("can report several categories at once", () => {
    const r = detectEmergency("He fainted and is bleeding heavily");
    expect(r.categories).toEqual(expect.arrayContaining(["fainting", "heavy_bleeding"]));
  });

  it("does not flag routine requests", () => {
    for (const t of [
      "I'd like to book a check-up for next week",
      "Can I move my appointment to Thursday?",
      "What time do you close on Saturday?",
      "I need a cleaning and my gums are a bit sore",
      "my toothache is annoying, can I come tomorrow morning",
      "My child's fever has gone, just a follow-up please",
      "",
      "   ",
    ]) {
      expect(detectEmergency(t).isEmergency, t).toBe(false);
    }
  });

  it("is deliberately over-sensitive to negations (safe side)", () => {
    expect(detectEmergency("no chest pain, just booking").isEmergency).toBe(true);
  });
});

describe("emergency referral text", () => {
  const text = buildEmergencyReferralText();

  it("gives all three emergency numbers", () => {
    expect(text).toContain("10177");
    expect(text).toContain("112");
    expect(text).toContain("082 911");
  });

  it("tells the caller to hang up and dial themselves", () => {
    expect(text.toLowerCase()).toContain("hang up and dial");
  });

  it("never diagnoses, reassures or offers booking", () => {
    for (const bad of ["you have", "you are having", "heart attack", "stroke", "don't worry", "it's probably", "book", "appointment", "callback"]) {
      expect(text.toLowerCase(), bad).not.toContain(bad);
    }
  });
});

describe("medication / Schedule 5-6 staff-only routing", () => {
  const meds = [
    "I need a repeat script for my tablets",
    "Can the doctor prescribe me something for sleep?",
    "I want to refill my medication",
    "Do you have schedule 6 meds, like Xanax?",
    "can I get codeine for the pain",
    "I need my Ritalin script",
    "what dose should I take",
    "my inhaler is finished",
    "S5 medication please",
  ];

  it.each(meds)("routes %j to staff only", (text) => {
    const r = detectMedicationRequest(text);
    expect(r.isMedicationRequest).toBe(true);
    expect(r.urgencyFlag).toBe("medication_staff_only");
    expect(r.requestType).toBe("medication_enquiry");
  });

  it("does not flag ordinary booking text", () => {
    expect(detectMedicationRequest("I'd like a check-up on Tuesday").isMedicationRequest).toBe(false);
    expect(detectMedicationRequest("").isMedicationRequest).toBe(false);
  });

  it("makes zero promises", () => {
    const t = buildMedicationStaffOnlyText().toLowerCase();
    for (const bad of ["will be ready", "is ready", "we will send", "we'll send", "approved", "can prescribe", "you can take", "will prescribe", "guarantee"]) {
      expect(t, bad).not.toContain(bad);
    }
    expect(t).toContain("can't promise");
    expect(t).toContain("staff member");
  });
});

describe("classifyMessage priority", () => {
  it("emergency beats medication", () => {
    const r = classifyMessage("I took too many tablets and I can't breathe");
    expect(r.kind).toBe("emergency");
  });

  it("medication beats routine", () => {
    const r = classifyMessage("book me in and also I need my script");
    expect(r.kind).toBe("medication_staff_only");
  });

  it("routine passes through", () => {
    expect(classifyMessage("Please book a check-up for Wednesday").kind).toBe("routine");
  });

  it("returns the referral reply on emergency", () => {
    const r = classifyMessage("chest pain");
    expect(r.kind === "emergency" && r.reply.includes("10177")).toBe(true);
  });
});

describe("HPCSA Booklet 20 disclosure + human opt-out", () => {
  it("opens by saying it is an AI, names the clinic, and offers a human", () => {
    const t = buildAiDisclosure("Sandton Smile Dental (Sandbox)");
    expect(t).toContain("Sandton Smile Dental (Sandbox)");
    expect(t.toLowerCase()).toContain("ai assistant");
    expect(t.toLowerCase()).toContain("not a person");
    expect(t.toLowerCase()).toContain("human");
    expect(t.toLowerCase()).toContain("can't give medical advice");
  });

  it("transfers during staffed hours when a direct line exists", () => {
    expect(buildHumanOptOutText({ withinStaffedHours: true, hasDirectTransfer: true }).toLowerCase()).toContain("put you through");
  });

  it("otherwise promises a callback without disadvantage", () => {
    const t = buildHumanOptOutText({ withinStaffedHours: false, hasDirectTransfer: true });
    expect(t.toLowerCase()).toContain("call you back");
    expect(t.toLowerCase()).toContain("disadvantaged");
    expect(buildHumanOptOutText({ withinStaffedHours: true, hasDirectTransfer: false }).toLowerCase()).toContain("call you back");
  });

  it("detects callers who decline AI", () => {
    for (const t of ["human", "I want to speak to a real person", "can I talk to the receptionist", "I don't want to talk to a robot", "no AI please"]) {
      expect(detectHumanRequest(t), t).toBe(true);
    }
    expect(detectHumanRequest("I'd like to book a check-up")).toBe(false);
  });
});

describe("after-hours honesty + next-day booking prompt", () => {
  const now = at("2031-03-04T23:10");
  const opening = nextOpeningTime(hours, now);
  const slots = [at("2031-03-05T08:00"), at("2031-03-05T08:30"), at("2031-03-05T09:00")];

  it("direct_booking: states no doctor on call, gives numbers, then offers the first two slots", () => {
    const t = buildAfterHoursPrompt({
      clinicName: "Soweto Family GP (Sandbox)",
      specialty: "gp",
      bookingMode: "direct_booking",
      nextSlots: slots,
      nextOpening: opening,
    });
    expect(t).toContain("no doctor is on call tonight");
    expect(t).toContain("10177");
    expect(t).toContain("112");
    expect(t).toContain("082 911");
    expect(t).toContain("Wed 5 Mar, 08:00");
    expect(t).toContain("Wed 5 Mar, 08:30");
    expect(t).not.toContain("09:00"); // only two offered
    // Emergency wording comes BEFORE any booking language.
    expect(t.indexOf("10177")).toBeLessThan(t.indexOf("book you in"));
  });

  it("uses 'dentist' for dental clinics", () => {
    const t = buildAfterHoursPrompt({ clinicName: "Sandton Smile Dental (Sandbox)", specialty: "dental", bookingMode: "direct_booking", nextSlots: slots });
    expect(t).toContain("no dentist is on call tonight");
  });

  it("callback_queue: logs a callback for opening time and never calls it a booking", () => {
    const t = buildAfterHoursPrompt({
      clinicName: "Sandton Smile Dental (Sandbox)",
      specialty: "dental",
      bookingMode: "callback_queue",
      nextSlots: slots, // ignored in callback mode
      nextOpening: opening,
    });
    expect(t).toContain("calls you back");
    expect(t).toContain("Wed 5 Mar, 08:00");
    expect(t).toContain("not a confirmed appointment");
    expect(t).not.toContain("book you in");
  });

  it("direct_booking with no slots falls back to a callback request", () => {
    const t = buildAfterHoursPrompt({ clinicName: "X (Sandbox)", specialty: "gp", bookingMode: "direct_booking", nextSlots: [], nextOpening: opening });
    expect(t).toContain("not a confirmed appointment");
  });

  it("offers a single slot gracefully", () => {
    const t = buildAfterHoursPrompt({ clinicName: "X (Sandbox)", specialty: "gp", bookingMode: "direct_booking", nextSlots: [slots[0]!] });
    expect(t).toContain("book you in at Wed 5 Mar, 08:00. Would that suit you?");
  });
});

describe("sanitizeAuditMetadata: zero PII", () => {
  it("redacts names, phones, emails, addresses and SA ID numbers by key", () => {
    const out = sanitizeAuditMetadata({
      caller_name: "Test Caller Foxtrot",
      patient_name: "Test Patient",
      full_name: "A B",
      callerName: "camelCase Name",
      name: "Bare",
      caller_phone_e164: "+27110000103",
      phone: "0110000103",
      email: "someone@sandbox.invalid",
      street_address: "1 Fictional Road",
      id_number: "8001015009087",
      medical_aid_number: "12345",
      notes: "patient has a cough",
      transcript: "hello hello",
      date_of_birth: "1980-01-01",
    });
    for (const v of Object.values(out)) expect(v).toBe(REDACTED);
  });

  it("keeps ids, enums, counts and timestamps", () => {
    const meta = {
      callback_request_id: "00000000-0000-4000-8000-0000000006a1",
      status: "claimed",
      urgency_flag: "routine",
      attempts: 2,
      is_after_hours: true,
      template_name: "callback_followup_v1",
      created_at: "2031-03-04T07:00:00.000Z",
      nested: { clinic_id: "99999999-0000-4000-8000-00000000000a", list: [1, "ok", null] },
    };
    expect(sanitizeAuditMetadata(meta)).toEqual(meta);
  });

  it("scans free-text values for emails, phones and SA IDs", () => {
    const out = sanitizeAuditMetadata({
      reason: "Call +27 82 123 4567 or 082-123-4567 or mail me@sandbox.invalid, ID 8001015009087",
      other: "reach them on 0110000103 / 27821234567",
    });
    const all = JSON.stringify(out);
    for (const leaked of ["123 4567", "082-123", "me@sandbox", "8001015009087", "0110000103", "27821234567"]) {
      expect(all, leaked).not.toContain(leaked);
    }
    expect(all).toContain(REDACTED);
  });

  it("recurses through nested objects and arrays", () => {
    const out = sanitizeAuditMetadata({
      a: { b: { c: { patient_name: "Deep Name", note: "ok" } } },
      list: [{ phone_e164: "+27110000103" }, "call 0110000103"],
    }) as Record<string, any>;
    expect(out.a.b.c.patient_name).toBe(REDACTED);
    expect(out.list[0].phone_e164).toBe(REDACTED);
    expect(out.list[1]).not.toContain("0110000103");
  });

  it("redacts bare 13-digit numbers (possible SA IDs) but not UUIDs, dates or small numbers", () => {
    expect(sanitizeAuditMetadata({ x: 8001015009087 }).x).toBe(REDACTED);
    const uuid = "00000000-0000-4000-8000-000000000001"; // all digits: must survive
    expect(redactString(uuid)).toBe(uuid);
    expect(redactString("2031-03-04T07:00:00Z")).toBe("2031-03-04T07:00:00Z");
    expect(sanitizeAuditMetadata({ n: 120 }).n).toBe(120);
  });

  it("never mutates its input and tolerates odd values", () => {
    const input = { caller_name: "Keep Me", when: new Date("2031-03-04T07:00:00Z"), fn: () => 1, big: 10n };
    const copy = { ...input };
    const out = sanitizeAuditMetadata(input);
    expect(input).toEqual(copy);
    expect(out.when).toBe("2031-03-04T07:00:00.000Z");
    expect(out.fn).toBe(REDACTED);
    expect(out.big).toBe(REDACTED);
  });

  it("returns an empty object for non-objects", () => {
    expect(sanitizeAuditMetadata(null)).toEqual({});
    expect(sanitizeAuditMetadata("Test Caller")).toEqual({});
    expect(sanitizeAuditMetadata(["Test Caller"])).toEqual({});
  });

  it("caps recursion depth instead of overflowing", () => {
    let deep: Record<string, unknown> = { leaf: "x" };
    for (let i = 0; i < 50; i++) deep = { child: deep };
    expect(() => sanitizeAuditMetadata(deep)).not.toThrow();
  });
});
