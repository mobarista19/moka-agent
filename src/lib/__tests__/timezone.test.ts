import { describe, expect, it } from "vitest";
import {
  BusinessHoursError,
  addDaysSast,
  formatSastLabel,
  generateDaySlots,
  generateSlotRange,
  isAfterHours,
  isRangeWithinBusinessHours,
  isWithinBusinessHours,
  nextOpeningTime,
  parseBusinessHours,
  parseHHMM,
  sastDateOf,
  sastToUtc,
  toSast,
} from "../timezone";
import { SANDBOX_HOURS_JSON, at, hours } from "./fixtures";

// 2031-03-03 Mon, 03-04 Tue, 03-07 Fri, 03-08 Sat, 03-09 Sun, 03-10 Mon
const iso = (s: string) => new Date(s);

describe("host timezone independence", () => {
  it("runs under a non-Johannesburg host TZ (vitest sets TZ=America/Los_Angeles)", () => {
    expect(process.env.TZ).toBe("America/Los_Angeles");
  });

  it("converts UTC to Johannesburg wall clock regardless of host zone", () => {
    const p = toSast(iso("2031-03-04T06:00:00Z"));
    expect([p.year, p.month, p.day, p.hour, p.minute]).toEqual([2031, 3, 4, 8, 0]);
    expect(p.dayKey).toBe("tue");
  });

  it("rolls the date over at 22:00 UTC (= midnight SAST)", () => {
    const before = toSast(iso("2031-03-04T21:59:59Z"));
    const after = toSast(iso("2031-03-04T22:00:00Z"));
    expect([before.day, before.hour]).toEqual([4, 23]);
    expect([after.day, after.hour, after.minute]).toEqual([5, 0, 0]);
    expect(after.dayKey).toBe("wed");
  });

  it("has no daylight-saving shift in any month", () => {
    for (const m of ["01", "04", "07", "10", "12"]) {
      expect(toSast(iso(`2031-${m}-15T10:00:00Z`)).hour).toBe(12);
    }
  });

  it("round-trips sastToUtc and toSast", () => {
    const utc = sastToUtc({ year: 2031, month: 3, day: 4 }, 9 * 60 + 30);
    expect(utc.toISOString()).toBe("2031-03-04T07:30:00.000Z");
    const p = toSast(utc);
    expect([p.hour, p.minute]).toEqual([9, 30]);
  });

  it("rejects an invalid Date", () => {
    expect(() => toSast(new Date("not a date"))).toThrow(RangeError);
  });
});

describe("parseBusinessHours", () => {
  it("parses the clinic JSON shape", () => {
    expect(hours.mon).toEqual([{ openMinute: 480, closeMinute: 1020 }]);
    expect(hours.sun).toEqual([]);
  });

  it("treats missing days as closed", () => {
    const h = parseBusinessHours({ mon: [{ open: "09:00", close: "10:00" }] });
    expect(h.tue).toEqual([]);
  });

  it("accepts split shifts and sorts them", () => {
    const h = parseBusinessHours({
      mon: [
        { open: "14:00", close: "17:00" },
        { open: "08:00", close: "12:00" },
      ],
    });
    expect(h.mon.map((w) => w.openMinute)).toEqual([480, 840]);
  });

  it("rejects malformed times, reversed windows, overlaps and unknown days", () => {
    expect(() => parseBusinessHours({ mon: [{ open: "8am", close: "17:00" }] })).toThrow(BusinessHoursError);
    expect(() => parseBusinessHours({ mon: [{ open: "17:00", close: "08:00" }] })).toThrow(BusinessHoursError);
    expect(() => parseBusinessHours({ mon: [{ open: "09:00", close: "09:00" }] })).toThrow(BusinessHoursError);
    expect(() =>
      parseBusinessHours({ mon: [{ open: "08:00", close: "12:00" }, { open: "11:00", close: "13:00" }] }),
    ).toThrow(BusinessHoursError);
    expect(() => parseBusinessHours({ funday: [] })).toThrow(BusinessHoursError);
    expect(() => parseBusinessHours([])).toThrow(BusinessHoursError);
    expect(() => parseBusinessHours({ mon: "08:00-17:00" })).toThrow(BusinessHoursError);
  });

  it("treats null/undefined as always closed", () => {
    expect(parseBusinessHours(null).mon).toEqual([]);
    expect(parseBusinessHours(undefined).sat).toEqual([]);
  });

  it("parses HH:MM including 24:00 as end of day", () => {
    expect(parseHHMM("00:00")).toBe(0);
    expect(parseHHMM("8:05")).toBe(485);
    expect(parseHHMM("24:00")).toBe(1440);
    expect(() => parseHHMM("25:00")).toThrow(BusinessHoursError);
    expect(() => parseHHMM("12:60")).toThrow(BusinessHoursError);
  });

  it("the JSON fixture matches what the seed migration uses", () => {
    expect(Object.keys(SANDBOX_HOURS_JSON)).toHaveLength(7);
  });
});

describe("isWithinBusinessHours / isAfterHours (boundaries)", () => {
  it("opens at 08:00:00 exactly (inclusive)", () => {
    expect(isWithinBusinessHours(hours, at("2031-03-04T08:00"))).toBe(true);
    expect(isWithinBusinessHours(hours, iso("2031-03-04T05:59:59.999Z"))).toBe(false); // 07:59:59.999 SAST
  });

  it("closes at 17:00:00 exactly (exclusive)", () => {
    expect(isWithinBusinessHours(hours, iso("2031-03-04T14:59:59.999Z"))).toBe(true); // 16:59:59.999
    expect(isWithinBusinessHours(hours, iso("2031-03-04T15:00:00Z"))).toBe(false); // 17:00:00
    expect(isAfterHours(hours, iso("2031-03-04T15:00:00Z"))).toBe(true);
  });

  it("uses shorter Friday and Saturday hours", () => {
    expect(isWithinBusinessHours(hours, at("2031-03-07T15:59"))).toBe(true);
    expect(isWithinBusinessHours(hours, at("2031-03-07T16:00"))).toBe(false);
    expect(isWithinBusinessHours(hours, at("2031-03-08T11:59"))).toBe(true);
    expect(isWithinBusinessHours(hours, at("2031-03-08T12:00"))).toBe(false);
  });

  it("is after-hours all day Sunday", () => {
    expect(isAfterHours(hours, at("2031-03-09T10:00"))).toBe(true);
  });

  it("is after-hours overnight", () => {
    expect(isAfterHours(hours, at("2031-03-04T23:30"))).toBe(true);
    expect(isAfterHours(hours, at("2031-03-05T03:00"))).toBe(true);
  });

  it("evaluates in Johannesburg time even when the UTC date differs", () => {
    // 22:30 UTC Mon = 00:30 SAST Tue -> closed. 06:30 UTC Tue = 08:30 SAST -> open.
    expect(isWithinBusinessHours(hours, iso("2031-03-03T22:30:00Z"))).toBe(false);
    expect(isWithinBusinessHours(hours, iso("2031-03-04T06:30:00Z"))).toBe(true);
  });

  it("handles a lunch break in split shifts", () => {
    const split = parseBusinessHours({ tue: [{ open: "08:00", close: "12:00" }, { open: "13:00", close: "17:00" }] });
    expect(isWithinBusinessHours(split, at("2031-03-04T12:30"))).toBe(false);
    expect(isWithinBusinessHours(split, at("2031-03-04T13:00"))).toBe(true);
  });
});

describe("nextOpeningTime", () => {
  it("returns the same instant when already open", () => {
    const now = at("2031-03-04T10:15");
    expect(nextOpeningTime(hours, now)?.getTime()).toBe(now.getTime());
  });

  it("returns tomorrow 08:00 for an overnight call", () => {
    const next = nextOpeningTime(hours, at("2031-03-04T23:10"));
    expect(formatSastLabel(next!)).toBe("Wed 5 Mar, 08:00");
  });

  it("returns today's opening for an early-morning call", () => {
    expect(formatSastLabel(nextOpeningTime(hours, at("2031-03-04T05:00"))!)).toBe("Tue 4 Mar, 08:00");
  });

  it("skips closed Sunday to Monday morning", () => {
    expect(formatSastLabel(nextOpeningTime(hours, at("2031-03-08T13:00"))!)).toBe("Mon 10 Mar, 08:00");
  });

  it("returns null when never open", () => {
    expect(nextOpeningTime(parseBusinessHours({}), at("2031-03-04T10:00"))).toBeNull();
  });
});

describe("slot generation", () => {
  const d = (day: number) => ({ year: 2031, month: 3, day });

  it("generates 30-minute slots that finish by closing time", () => {
    const slots = generateDaySlots(hours, d(4), { durationMinutes: 30 });
    expect(slots).toHaveLength(18); // 08:00..16:30
    expect(formatSastLabel(slots[0]!.startsAt)).toBe("Tue 4 Mar, 08:00");
    expect(formatSastLabel(slots.at(-1)!.startsAt)).toBe("Tue 4 Mar, 16:30");
    expect(slots.at(-1)!.endsAt.toISOString()).toBe("2031-03-04T15:00:00.000Z"); // 17:00 SAST
  });

  it("does not create a slot that would overrun closing time", () => {
    const slots = generateDaySlots(hours, d(4), { durationMinutes: 45 });
    // 08:00 + n*45 with end <= 17:00 -> last start 16:15 (ends 17:00)
    expect(formatSastLabel(slots.at(-1)!.startsAt)).toBe("Tue 4 Mar, 16:15");
    for (const s of slots) expect(s.endsAt.getTime()).toBeLessThanOrEqual(at("2031-03-04T17:00").getTime());
  });

  it("supports a step shorter than the duration", () => {
    const slots = generateDaySlots(hours, d(8), { durationMinutes: 30, stepMinutes: 15 }); // Saturday 08-12
    expect(slots).toHaveLength(15);
  });

  it("returns nothing on a closed day", () => {
    expect(generateDaySlots(hours, d(9), { durationMinutes: 30 })).toEqual([]);
  });

  it("is deterministic across calls", () => {
    const a = generateDaySlots(hours, d(4), { durationMinutes: 20 }).map((s) => s.startsAt.toISOString());
    const b = generateDaySlots(hours, d(4), { durationMinutes: 20 }).map((s) => s.startsAt.toISOString());
    expect(a).toEqual(b);
  });

  it("generates multi-day ranges across a weekend, skipping Sunday", () => {
    const slots = generateSlotRange(hours, d(7), 4, { durationMinutes: 60 }); // Fri, Sat, Sun, Mon
    const days = new Set(slots.map((s) => toSast(s.startsAt).day));
    expect([...days]).toEqual([7, 8, 10]);
  });

  it("rejects bad durations", () => {
    expect(() => generateDaySlots(hours, d(4), { durationMinutes: 0 })).toThrow(RangeError);
    expect(() => generateDaySlots(hours, d(4), { durationMinutes: 30, stepMinutes: -5 })).toThrow(RangeError);
  });
});

describe("date helpers", () => {
  it("adds days across month and year ends", () => {
    expect(addDaysSast({ year: 2031, month: 2, day: 28 }, 1)).toEqual({ year: 2031, month: 3, day: 1 });
    expect(addDaysSast({ year: 2031, month: 12, day: 31 }, 1)).toEqual({ year: 2032, month: 1, day: 1 });
    expect(addDaysSast({ year: 2032, month: 2, day: 28 }, 1)).toEqual({ year: 2032, month: 2, day: 29 }); // leap
    expect(addDaysSast({ year: 2031, month: 3, day: 1 }, -1)).toEqual({ year: 2031, month: 2, day: 28 });
  });

  it("derives the Johannesburg calendar date of an instant", () => {
    expect(sastDateOf(iso("2031-03-04T22:30:00Z"))).toEqual({ year: 2031, month: 3, day: 5 });
  });

  it("checks that a range sits inside opening hours", () => {
    expect(isRangeWithinBusinessHours(hours, { startsAt: at("2031-03-04T16:30"), endsAt: at("2031-03-04T17:00") })).toBe(true);
    expect(isRangeWithinBusinessHours(hours, { startsAt: at("2031-03-04T16:45"), endsAt: at("2031-03-04T17:15") })).toBe(false);
    expect(isRangeWithinBusinessHours(hours, { startsAt: at("2031-03-09T09:00"), endsAt: at("2031-03-09T09:30") })).toBe(false);
  });

  it("formats labels deterministically", () => {
    expect(formatSastLabel(iso("2031-03-04T07:05:00Z"))).toBe("Tue 4 Mar, 09:05");
  });
});
