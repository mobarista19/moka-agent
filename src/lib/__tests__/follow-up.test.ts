/**
 * Follow-up booking: week availability (load + free slots), the staff booking
 * route, and linking a booked follow-up to a checkout handoff card.
 * All data is the fictional sandbox demo store.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as availabilityGet } from "@/app/api/appointments/availability/route";
import { POST as appointmentsPost } from "@/app/api/appointments/route";
import { GET as handoffsGet, POST as handoffsPost } from "@/app/api/checkout-handoffs/route";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import {
  buildWeekAvailability,
  followUpDueDate,
  formatIsoDateShort,
  isValidFollowUpWeeks,
  loadTone,
  mondayOf,
  parseIsoDate,
  type DayAvailability,
} from "@/lib/clinical/follow-up";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import { at, hours } from "./fixtures";

const GP = SANDBOX_CLINIC_IDS.gp;
const BASE = "http://localhost:3000";
const service = { durationMinutes: 30, bufferMinutes: 0 };

function req(method: string, path: string, role: string, body?: unknown): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-sandbox-clinic-id": GP,
      "x-sandbox-role": role,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("follow-up date helpers", () => {
  it("validates the week interval", () => {
    expect(isValidFollowUpWeeks(1)).toBe(true);
    expect(isValidFollowUpWeeks(6)).toBe(true);
    expect(isValidFollowUpWeeks(0)).toBe(false);
    expect(isValidFollowUpWeeks(2.5)).toBe(false);
    expect(isValidFollowUpWeeks(13)).toBe(false);
    expect(isValidFollowUpWeeks("2")).toBe(false);
  });

  it("computes the due date in Johannesburg time, across month ends", () => {
    // 23:30 SAST is still 28 Feb locally (21:30 UTC).
    expect(followUpDueDate(at("2031-02-28T23:30"), 1)).toBe("2031-03-07");
    expect(followUpDueDate(at("2031-12-20T09:00"), 2)).toBe("2032-01-03");
  });

  it("finds the Monday of a week, including from a Sunday", () => {
    expect(mondayOf({ year: 2031, month: 3, day: 5 })).toEqual({ year: 2031, month: 3, day: 3 });
    expect(mondayOf({ year: 2031, month: 3, day: 9 })).toEqual({ year: 2031, month: 3, day: 3 });
    expect(mondayOf({ year: 2031, month: 3, day: 3 })).toEqual({ year: 2031, month: 3, day: 3 });
  });

  it("parses only real ISO dates and formats short labels", () => {
    expect(parseIsoDate("2031-02-31")).toBeNull();
    expect(parseIsoDate("31/03/2031")).toBeNull();
    expect(parseIsoDate("2031-03-04")).toEqual({ year: 2031, month: 3, day: 4 });
    expect(formatIsoDateShort("2031-03-04")).toBe("Tue 4 Mar");
  });

  it("maps day load to traffic-light tones", () => {
    expect(loadTone(0)).toBe("green");
    expect(loadTone(0.49)).toBe("green");
    expect(loadTone(0.5)).toBe("yellow");
    expect(loadTone(0.85)).toBe("red");
  });
});

describe("buildWeekAvailability", () => {
  const now = at("2031-03-01T08:00"); // Saturday before the week of Mon 3 Mar

  it("returns Monday→Sunday with capacity from business hours", () => {
    const days = buildWeekAvailability({ hours, service, existing: [], now, anchor: { year: 2031, month: 3, day: 6 } });
    expect(days.map((d) => d.date)).toEqual([
      "2031-03-03",
      "2031-03-04",
      "2031-03-05",
      "2031-03-06",
      "2031-03-07",
      "2031-03-08",
      "2031-03-09",
    ]);
    const [mon, , , , fri, sat, sun] = days;
    expect(mon!.capacity).toBe(18); // 08:00–17:00 in 30-min slots
    expect(fri!.capacity).toBe(16); // closes 16:00
    expect(sat!.capacity).toBe(8); // 08:00–12:00
    expect(sun!.isOpen).toBe(false);
    expect(sun!.freeSlots).toHaveLength(0);
    expect(mon!.freeSlots[0]!.timeLabel).toBe("08:00");
  });

  it("counts confirmed bookings as load and removes taken slots", () => {
    const existing = [
      { startsAt: at("2031-03-04T09:00"), endsAt: at("2031-03-04T09:30"), status: "confirmed" },
      { startsAt: at("2031-03-04T10:00"), endsAt: at("2031-03-04T10:30"), status: "confirmed" },
      { startsAt: at("2031-03-04T11:00"), endsAt: at("2031-03-04T11:30"), status: "cancelled" },
    ];
    const days = buildWeekAvailability({ hours, service, existing, now, anchor: { year: 2031, month: 3, day: 4 } });
    const tue = days.find((d) => d.date === "2031-03-04")!;
    expect(tue.booked).toBe(2);
    expect(tue.freeSlots.map((s) => s.timeLabel)).not.toContain("09:00");
    expect(tue.freeSlots.map((s) => s.timeLabel)).toContain("11:00");
    expect(tue.freeSlots).toHaveLength(16);
    expect(tue.tone).toBe("green");
  });

  it("marks a nearly full day red", () => {
    const existing = Array.from({ length: 16 }, (_, i) => {
      const start = new Date(at("2031-03-05T08:00").getTime() + i * 30 * 60_000);
      return { startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), status: "confirmed" };
    });
    const days = buildWeekAvailability({ hours, service, existing, now, anchor: { year: 2031, month: 3, day: 5 } });
    const wed = days.find((d) => d.date === "2031-03-05")!;
    expect(wed.tone).toBe("red");
    expect(wed.freeSlots).toHaveLength(2);
  });

  it("never offers slots in the past", () => {
    const midWeek = at("2031-03-05T12:10");
    const days = buildWeekAvailability({ hours, service, existing: [], now: midWeek, anchor: { year: 2031, month: 3, day: 5 } });
    expect(days[0]!.freeSlots).toHaveLength(0); // Monday already gone
    const wed = days.find((d) => d.date === "2031-03-05")!;
    expect(wed.freeSlots[0]!.timeLabel).toBe("13:00"); // 30-min lead time
  });
});

describe("GET /api/appointments/availability", () => {
  it("returns seven days of counts without other patients' details", async () => {
    const res = await availabilityGet(req("GET", "/api/appointments/availability", "reception"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { days: DayAvailability[]; weekStart: string };
    expect(body.days).toHaveLength(7);
    expect(parseIsoDate(body.weekStart)).not.toBeNull();
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("Sandbox)");
    expect(raw).not.toContain("+27");
  });

  it("rejects a malformed week", async () => {
    const res = await availabilityGet(req("GET", "/api/appointments/availability?week=next", "reception"));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/appointments (staff follow-up booking)", () => {
  async function firstFreeSlot(): Promise<string> {
    for (let w = 1; w <= 3; w++) {
      const week = new Date(Date.now() + w * 7 * 86_400_000).toISOString().slice(0, 10);
      const res = await availabilityGet(req("GET", `/api/appointments/availability?week=${week}`, "reception"));
      const { days } = (await res.json()) as { days: DayAvailability[] };
      const slot = days.flatMap((d) => d.freeSlots)[0];
      if (slot) return slot.startsAt;
    }
    throw new Error("no free slot");
  }

  it("books a slot, links it to the checkout card, and rejects double-booking", async () => {
    const { handoffs } = (await (await handoffsGet(req("GET", "/api/checkout-handoffs", "reception"))).json()) as {
      handoffs: CheckoutHandoffCard[];
    };
    const card = handoffs.find((h) => h.status === "ready" && h.followUpWeeks)!;
    expect(card.followUpDueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const startsAtIso = await firstFreeSlot();

    const res = await appointmentsPost(
      req("POST", "/api/appointments", "reception", {
        patientName: card.patientName,
        patientPhoneE164: card.patientPhoneE164,
        startsAtIso,
        paymentType: card.paymentType,
        checkoutHandoffId: card.id,
      }),
    );
    expect(res.status).toBe(201);
    const booked = (await res.json()) as { appointment: { id: string; source: string }; handoff: CheckoutHandoffCard };
    expect(booked.appointment.source).toBe("staff");
    expect(booked.handoff.followUpAppointmentId).toBe(booked.appointment.id);
    expect(booked.handoff.followUpStartsAt).toBe(startsAtIso);

    // Same card can't be booked twice.
    const again = await appointmentsPost(
      req("POST", "/api/appointments", "reception", {
        patientName: card.patientName,
        patientPhoneE164: card.patientPhoneE164,
        startsAtIso,
        checkoutHandoffId: card.id,
      }),
    );
    expect(again.status).toBe(409);

    // Another patient can't take the same slot; alternatives are offered.
    const clash = await appointmentsPost(
      req("POST", "/api/appointments", "reception", {
        patientName: "Other Patient",
        patientPhoneE164: "+27110009999",
        startsAtIso,
      }),
    );
    expect(clash.status).toBe(409);
    const clashBody = (await clash.json()) as { alternatives: unknown[] };
    expect(clashBody.alternatives.length).toBeGreaterThan(0);
  });

  it("validates patient details and the slot time", async () => {
    const bad = await appointmentsPost(
      req("POST", "/api/appointments", "reception", { patientName: "A", patientPhoneE164: "082", startsAtIso: "x" }),
    );
    expect(bad.status).toBe(400);
    const noTime = await appointmentsPost(
      req("POST", "/api/appointments", "reception", { patientName: "Ann", patientPhoneE164: "+27110009998" }),
    );
    expect(noTime.status).toBe(400);
  });

  it("lets a clinician book first, then push the card with the booking attached", async () => {
    const startsAtIso = await firstFreeSlot();
    const bookRes = await appointmentsPost(
      req("POST", "/api/appointments", "clinician", {
        patientName: "Sipho Khumalo",
        patientPhoneE164: "+27110009997",
        startsAtIso,
      }),
    );
    expect(bookRes.status).toBe(201);
    const { appointment } = (await bookRes.json()) as { appointment: { id: string } };

    const pushRes = await handoffsPost(
      req("POST", "/api/checkout-handoffs", "clinician", {
        patientName: "Sipho Khumalo",
        patientPhoneE164: "+27110009997",
        followUpWeeks: 3,
        followUpAppointmentId: appointment.id,
      }),
    );
    expect(pushRes.status).toBe(201);
    const { handoff } = (await pushRes.json()) as { handoff: CheckoutHandoffCard };
    expect(handoff.followUpWeeks).toBe(3);
    expect(handoff.followUpAppointmentId).toBe(appointment.id);
    expect(handoff.followUpStartsAt).toBe(startsAtIso);
  });

  it("rejects an invalid follow-up interval or unknown appointment on push", async () => {
    const base = { patientName: "Sipho Khumalo", patientPhoneE164: "+27110009997" };
    const badWeeks = await handoffsPost(
      req("POST", "/api/checkout-handoffs", "clinician", { ...base, followUpWeeks: 0 }),
    );
    expect(badWeeks.status).toBe(400);
    const badAppt = await handoffsPost(
      req("POST", "/api/checkout-handoffs", "clinician", { ...base, followUpAppointmentId: "nope" }),
    );
    expect(badAppt.status).toBe(400);
  });
});
