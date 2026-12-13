import { describe, expect, it } from "vitest";
import {
  buildIdempotencyKey,
  checkSlotAvailability,
  generateAvailableSlots,
  hasConflict,
  isDuplicateError,
  isOverlapError,
  planBooking,
  rangesOverlap,
  recommendAlternatives,
  type ExistingAppointment,
  type ServiceSpec,
} from "../booking";
import { formatSastLabel, toSast } from "../timezone";
import { at, hours } from "./fixtures";

const checkup: ServiceSpec = { durationMinutes: 30, bufferMinutes: 0 };
const confirmed = (start: string, end: string, status = "confirmed"): ExistingAppointment => ({
  startsAt: at(start),
  endsAt: at(end),
  status,
});
const labels = (slots: { startsAt: Date }[]) => slots.map((s) => formatSastLabel(s.startsAt));

describe("rangesOverlap / hasConflict (half-open ranges)", () => {
  const a = { startsAt: at("2031-03-04T09:00"), endsAt: at("2031-03-04T09:30") };

  it("detects partial, contained, containing and identical overlaps", () => {
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T09:15"), endsAt: at("2031-03-04T09:45") })).toBe(true);
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T08:45"), endsAt: at("2031-03-04T09:15") })).toBe(true);
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T09:05"), endsAt: at("2031-03-04T09:10") })).toBe(true);
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T08:00"), endsAt: at("2031-03-04T10:00") })).toBe(true);
    expect(rangesOverlap(a, a)).toBe(true);
  });

  it("treats back-to-back ranges as NOT overlapping", () => {
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T09:30"), endsAt: at("2031-03-04T10:00") })).toBe(false);
    expect(rangesOverlap(a, { startsAt: at("2031-03-04T08:30"), endsAt: at("2031-03-04T09:00") })).toBe(false);
  });

  it("only confirmed appointments block time", () => {
    const slot = { startsAt: at("2031-03-04T09:00"), endsAt: at("2031-03-04T09:30") };
    for (const status of ["cancelled", "rescheduled", "no_show", "completed"]) {
      expect(hasConflict(slot, [confirmed("2031-03-04T09:00", "2031-03-04T09:30", status)]), status).toBe(false);
    }
    expect(hasConflict(slot, [confirmed("2031-03-04T09:00", "2031-03-04T09:30")])).toBe(true);
  });

  it("includes the trailing buffer of the candidate", () => {
    const slot = { startsAt: at("2031-03-04T09:00"), endsAt: at("2031-03-04T09:30") };
    const next = [confirmed("2031-03-04T09:30", "2031-03-04T10:00")];
    expect(hasConflict(slot, next, 0)).toBe(false);
    expect(hasConflict(slot, next, 15)).toBe(true);
  });
});

describe("generateAvailableSlots", () => {
  it("lists open slots in order, skipping taken ones", () => {
    const slots = generateAvailableSlots({
      hours,
      service: checkup,
      existing: [confirmed("2031-03-04T09:00", "2031-03-04T09:30")],
      now: at("2031-03-04T07:00"),
      minLeadMinutes: 0,
      limit: 4,
    });
    expect(labels(slots)).toEqual(["Tue 4 Mar, 08:00", "Tue 4 Mar, 08:30", "Tue 4 Mar, 09:30", "Tue 4 Mar, 10:00"]);
  });

  it("never offers slots in the past or inside the lead time", () => {
    const slots = generateAvailableSlots({
      hours, service: checkup, existing: [], now: at("2031-03-04T10:10"), minLeadMinutes: 30, limit: 2,
    });
    expect(labels(slots)).toEqual(["Tue 4 Mar, 11:00", "Tue 4 Mar, 11:30"]); // earliest 10:40 -> next grid slot 11:00
  });

  it("respects a 45-minute service with a 15-minute buffer", () => {
    const filling: ServiceSpec = { durationMinutes: 45, bufferMinutes: 15 };
    const slots = generateAvailableSlots({
      hours, service: filling,
      existing: [confirmed("2031-03-04T08:45", "2031-03-04T09:30")],
      now: at("2031-03-04T06:00"), minLeadMinutes: 0, limit: 2,
    });
    // 08:00-08:45 (+15 buffer -> 09:00) collides with 08:45 booking; 08:45 taken; first free start is 09:30
    expect(labels(slots)[0]).toBe("Tue 4 Mar, 09:30");
  });

  it("returns an empty list when fully booked within the window", () => {
    const wholeDay = [confirmed("2031-03-04T08:00", "2031-03-04T17:00")];
    expect(
      generateAvailableSlots({ hours, service: checkup, existing: wholeDay, now: at("2031-03-04T06:00"), minLeadMinutes: 0, days: 1 }),
    ).toEqual([]);
  });
});

describe("overnight booking: caller at night books tomorrow morning (direct_booking)", () => {
  it("offers the first two morning slots after a 23:10 call", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing: [], now: at("2031-03-04T23:10"),
    });
    expect(plan.kind).toBe("offer_slots");
    if (plan.kind !== "offer_slots") return;
    expect(plan.isAfterHours).toBe(true);
    expect(labels(plan.slots)).toEqual(["Wed 5 Mar, 08:00", "Wed 5 Mar, 08:30"]);
  });

  it("works for a 02:00 call too (before the clinic opens the same day)", () => {
    const plan = planBooking({ bookingMode: "direct_booking", hours, service: checkup, existing: [], now: at("2031-03-05T02:00") });
    expect(plan.kind === "offer_slots" && labels(plan.slots)).toEqual(["Wed 5 Mar, 08:00", "Wed 5 Mar, 08:30"]);
  });

  it("skips already-booked morning slots", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup,
      existing: [confirmed("2031-03-05T08:00", "2031-03-05T08:30")],
      now: at("2031-03-04T23:10"),
    });
    expect(plan.kind === "offer_slots" && labels(plan.slots)).toEqual(["Wed 5 Mar, 08:30", "Wed 5 Mar, 09:00"]);
  });

  it("rolls over Saturday afternoon to Monday morning (Sunday closed)", () => {
    const plan = planBooking({ bookingMode: "direct_booking", hours, service: checkup, existing: [], now: at("2031-03-08T14:00") });
    expect(plan.kind === "offer_slots" && labels(plan.slots)).toEqual(["Mon 10 Mar, 08:00", "Mon 10 Mar, 08:30"]);
  });

  it("books a slot the caller picked for tomorrow morning", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing: [],
      now: at("2031-03-04T23:10"), requestedStart: at("2031-03-05T09:00"),
    });
    expect(plan.kind).toBe("book");
    if (plan.kind !== "book") return;
    expect(plan.isAfterHours).toBe(true);
    expect(plan.slot.startsAt.toISOString()).toBe("2031-03-05T07:00:00.000Z");
    expect(plan.slot.endsAt.toISOString()).toBe("2031-03-05T07:30:00.000Z");
  });
});

describe("checkSlotAvailability", () => {
  const base = { hours, service: checkup, existing: [] as ExistingAppointment[], now: at("2031-03-04T07:00") };

  it("accepts a free in-hours slot", () => {
    const r = checkSlotAvailability({ ...base, startsAt: at("2031-03-04T10:00") });
    expect(r.available).toBe(true);
  });

  it("accepts the last slot of the day and rejects one that overruns closing", () => {
    expect(checkSlotAvailability({ ...base, startsAt: at("2031-03-04T16:30") }).available).toBe(true);
    expect(checkSlotAvailability({ ...base, startsAt: at("2031-03-04T16:31") })).toEqual({ available: false, reason: "outside_hours" });
  });

  it("rejects opening-time boundary minus one minute", () => {
    expect(checkSlotAvailability({ ...base, now: at("2031-03-04T05:00"), startsAt: at("2031-03-04T07:59") })).toEqual({ available: false, reason: "outside_hours" });
    expect(checkSlotAvailability({ ...base, now: at("2031-03-04T05:00"), startsAt: at("2031-03-04T08:00") }).available).toBe(true);
  });

  it("rejects Sundays and nights", () => {
    expect(checkSlotAvailability({ ...base, startsAt: at("2031-03-09T10:00") })).toEqual({ available: false, reason: "outside_hours" });
    expect(checkSlotAvailability({ ...base, startsAt: at("2031-03-04T21:00") })).toEqual({ available: false, reason: "outside_hours" });
  });

  it("rejects the past and inside the lead time", () => {
    expect(checkSlotAvailability({ ...base, startsAt: at("2031-03-04T06:00") })).toEqual({ available: false, reason: "too_soon" });
    expect(checkSlotAvailability({ ...base, now: at("2031-03-04T10:00"), startsAt: at("2031-03-04T10:20"), minLeadMinutes: 30 })).toEqual({ available: false, reason: "too_soon" });
  });

  it("reports a conflict with a confirmed booking", () => {
    const r = checkSlotAvailability({ ...base, existing: [confirmed("2031-03-04T10:00", "2031-03-04T10:30")], startsAt: at("2031-03-04T10:15") });
    expect(r).toEqual({ available: false, reason: "conflict" });
  });
});

describe("overlap + 2-slot fallback", () => {
  const existing = [confirmed("2031-03-04T10:00", "2031-03-04T10:30"), confirmed("2031-03-04T10:30", "2031-03-04T11:00")];

  it("recommends the next two free slots after the requested time", () => {
    const alts = recommendAlternatives({
      hours, service: checkup, existing, now: at("2031-03-04T07:00"), requestedStart: at("2031-03-04T10:00"),
    });
    expect(labels(alts)).toEqual(["Tue 4 Mar, 11:00", "Tue 4 Mar, 11:30"]);
  });

  it("planBooking turns a conflicting request into alternatives (never a silent failure)", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing,
      now: at("2031-03-04T07:00"), requestedStart: at("2031-03-04T10:00"),
    });
    expect(plan.kind).toBe("alternatives");
    if (plan.kind !== "alternatives") return;
    expect(plan.reason).toBe("conflict");
    expect(plan.alternatives).toHaveLength(2);
    expect(labels(plan.alternatives)).toEqual(["Tue 4 Mar, 11:00", "Tue 4 Mar, 11:30"]);
  });

  it("alternatives never overlap an existing confirmed booking", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing,
      now: at("2031-03-04T07:00"), requestedStart: at("2031-03-04T10:00"),
    });
    if (plan.kind !== "alternatives") throw new Error("expected alternatives");
    for (const alt of plan.alternatives) expect(hasConflict(alt, existing)).toBe(false);
  });

  it("an out-of-hours request gets the next open slots, flagged outside_hours", () => {
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing: [],
      now: at("2031-03-04T12:00"), requestedStart: at("2031-03-04T18:00"),
    });
    expect(plan.kind).toBe("alternatives");
    if (plan.kind !== "alternatives") return;
    expect(plan.reason).toBe("outside_hours");
    expect(labels(plan.alternatives)).toEqual(["Wed 5 Mar, 08:00", "Wed 5 Mar, 08:30"]);
  });

  it("re-recommends after a lost race (DB 23P01) using a fresh read", () => {
    // The caller was offered 09:00; someone else booked it a moment earlier.
    const fresh = [confirmed("2031-03-05T09:00", "2031-03-05T09:30")];
    const alts = recommendAlternatives({
      hours, service: checkup, existing: fresh, now: at("2031-03-04T23:10"), requestedStart: at("2031-03-05T09:00"),
    });
    expect(labels(alts)).toEqual(["Wed 5 Mar, 09:30", "Wed 5 Mar, 10:00"]);
  });

  it("falls back to a callback when nothing is free in the lookahead", () => {
    const wall = [confirmed("2031-03-04T00:00", "2031-04-30T00:00")];
    const plan = planBooking({
      bookingMode: "direct_booking", hours, service: checkup, existing: wall,
      now: at("2031-03-04T07:00"), requestedStart: at("2031-03-04T10:00"),
    });
    expect(plan.kind).toBe("callback_request");
    if (plan.kind === "callback_request") expect(plan.because).toBe("no_availability");
  });
});

describe("callback_queue fallback", () => {
  it("never offers or books slots, even when free", () => {
    const plan = planBooking({
      bookingMode: "callback_queue", hours, service: checkup, existing: [],
      now: at("2031-03-04T10:00"), requestedStart: at("2031-03-04T14:00"), callbackSlaMinutes: 45,
    });
    expect(plan.kind).toBe("callback_request");
    if (plan.kind !== "callback_request") return;
    expect(plan.because).toBe("callback_queue_mode");
    expect(plan.isAfterHours).toBe(false);
    expect(plan.responseDueAt?.toISOString()).toBe(at("2031-03-04T10:45").toISOString());
  });

  it("after hours the response clock starts at the next opening time", () => {
    const plan = planBooking({
      bookingMode: "callback_queue", hours, service: checkup, existing: [],
      now: at("2031-03-04T23:10"), callbackSlaMinutes: 60,
    });
    if (plan.kind !== "callback_request") throw new Error("expected callback");
    expect(plan.isAfterHours).toBe(true);
    expect(formatSastLabel(plan.nextOpening!)).toBe("Wed 5 Mar, 08:00");
    expect(formatSastLabel(plan.responseDueAt!)).toBe("Wed 5 Mar, 09:00");
  });

  it("over a Saturday-afternoon call, opening is Monday 08:00", () => {
    const plan = planBooking({ bookingMode: "callback_queue", hours, service: checkup, existing: [], now: at("2031-03-08T15:00") });
    if (plan.kind !== "callback_request") throw new Error("expected callback");
    expect(formatSastLabel(plan.nextOpening!)).toBe("Mon 10 Mar, 08:00");
  });

  it("has a null deadline if the clinic is never open", () => {
    const plan = planBooking({
      bookingMode: "callback_queue", hours: { ...hours, mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
      service: checkup, existing: [], now: at("2031-03-04T10:00"),
    });
    if (plan.kind !== "callback_request") throw new Error("expected callback");
    expect(plan.isAfterHours).toBe(true);
    expect(plan.nextOpening).toBeNull();
    expect(plan.responseDueAt).toBeNull();
  });
});

describe("timezone independence of booking results", () => {
  it("returns identical UTC instants regardless of host zone", () => {
    const plan = planBooking({ bookingMode: "direct_booking", hours, service: checkup, existing: [], now: at("2031-03-04T23:10") });
    if (plan.kind !== "offer_slots") throw new Error("expected slots");
    expect(plan.slots[0]!.startsAt.toISOString()).toBe("2031-03-05T06:00:00.000Z");
    expect(toSast(plan.slots[0]!.startsAt).hour).toBe(8);
  });
});

describe("idempotency + DB error helpers", () => {
  it("builds '<call id>:<action>' keys so retries collide on purpose", () => {
    expect(buildIdempotencyKey("call_abc", "request")).toBe("call_abc:request");
    expect(buildIdempotencyKey(" call_abc ", " request ")).toBe("call_abc:request");
    expect(() => buildIdempotencyKey("", "request")).toThrow(RangeError);
    expect(() => buildIdempotencyKey("call_abc", " ")).toThrow(RangeError);
  });

  it("recognises Postgres exclusion (23P01) and unique (23505) violations", () => {
    expect(isOverlapError({ code: "23P01", message: "conflicting key value violates exclusion constraint" })).toBe(true);
    expect(isOverlapError({ code: "23505" })).toBe(false);
    expect(isOverlapError(new Error("x"))).toBe(false);
    expect(isOverlapError(null)).toBe(false);
    expect(isDuplicateError({ code: "23505" })).toBe(true);
    expect(isDuplicateError({ code: "23P01" })).toBe(false);
  });
});
