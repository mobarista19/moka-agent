import { describe, expect, it } from "vitest";
import {
  bookedTodayNotHere,
  minutesBetween,
  newlyLateRooms,
  newlyReadyRooms,
  nextInLine,
  roomPhase,
  sortWaiting,
} from "../rooms/rooms";
import type { AppointmentRow, RoomRow, WalkInQueueRow } from "../supabase/types";

function room(over: Partial<RoomRow> = {}): RoomRow {
  return {
    id: "r1",
    clinic_id: "c",
    name: "Room 1",
    clinician_member_id: "d1",
    status: "busy",
    status_changed_at: "2026-12-15T07:00:00Z",
    running_late_minutes: 0,
    running_late_set_at: null,
    current_walk_in_id: null,
    current_appointment_id: null,
    created_at: "2026-12-15T05:00:00Z",
    ...over,
  };
}

function walkIn(id: string, over: Partial<WalkInQueueRow> = {}): WalkInQueueRow {
  return {
    id,
    clinic_id: "c",
    patient_id: null,
    patient_name: id,
    patient_phone_e164: `+2711${id}`,
    payment_type: "cash",
    medical_aid_scheme: null,
    priority: "standard",
    status: "waiting",
    checked_in_at: "2026-12-15T07:00:00Z",
    called_at: null,
    completed_at: null,
    created_at: "2026-12-15T07:00:00Z",
    ...over,
  };
}

describe("roomPhase", () => {
  it("splits busy into in-consult and between patients", () => {
    expect(roomPhase(room({ current_walk_in_id: "w" }))).toBe("in_consult");
    expect(roomPhase(room({ current_appointment_id: "a" }))).toBe("in_consult");
    expect(roomPhase(room())).toBe("between");
    expect(roomPhase(room({ status: "ready" }))).toBe("ready");
    expect(roomPhase(room({ status: "break" }))).toBe("break");
    expect(roomPhase(room({ status: "off" }))).toBe("off");
  });
});

describe("change detection between refreshes", () => {
  it("flags only rooms that newly turned ready", () => {
    const before = [room({ id: "a" }), room({ id: "b", status: "ready" }), room({ id: "c" })];
    const after = [room({ id: "a", status: "ready" }), room({ id: "b", status: "ready" }), room({ id: "c" })];
    expect(newlyReadyRooms(before, after).map((r) => r.id)).toEqual(["a"]);
  });

  it("never notifies on the first load or for a room that just appeared", () => {
    expect(newlyReadyRooms(null, [room({ status: "ready" })])).toEqual([]);
    expect(newlyReadyRooms([], [room({ status: "ready" })])).toEqual([]);
    expect(newlyLateRooms(null, [room({ running_late_minutes: 15 })])).toEqual([]);
  });

  it("flags rooms whose running-late grew, not ones that were cleared", () => {
    const before = [room({ id: "a", running_late_minutes: 15 }), room({ id: "b", running_late_minutes: 30 })];
    const after = [room({ id: "a", running_late_minutes: 45 }), room({ id: "b", running_late_minutes: 0 })];
    expect(newlyLateRooms(before, after).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("who is next", () => {
  it("orders urgent triage first, then longest waiting", () => {
    const list = [
      walkIn("b", { checked_in_at: "2026-12-15T07:05:00Z" }),
      walkIn("a", { checked_in_at: "2026-12-15T07:00:00Z" }),
      walkIn("u", { priority: "urgent_triage", checked_in_at: "2026-12-15T07:30:00Z" }),
    ];
    expect(sortWaiting(list).map((w) => w.id)).toEqual(["u", "a", "b"]);
  });

  it("falls back to a booked patient who is not checked in", () => {
    const appt = {
      id: "ap1",
      status: "confirmed",
      patient_name: "Booked",
      patient_phone_e164: "+27110000001",
      starts_at: "2026-12-15T09:00:00Z",
    } as AppointmentRow;
    const now = new Date("2026-12-15T07:00:00Z");
    expect(nextInLine([], [appt], now)).toMatchObject({ kind: "appointment", target: { appointmentId: "ap1" } });
    expect(nextInLine([walkIn("w1")], [appt], now)).toMatchObject({ kind: "walk_in", target: { walkInId: "w1" } });
    // Already checked in as a walk-in: not offered twice.
    expect(
      bookedTodayNotHere([appt], [{ patient_phone_e164: "+27110000001", status: "waiting" }], now),
    ).toEqual([]);
    expect(nextInLine([], [], now)).toBeNull();
  });
});

describe("minutesBetween", () => {
  it("rounds to whole minutes and never goes negative", () => {
    const now = Date.parse("2026-12-15T07:10:20Z");
    expect(minutesBetween("2026-12-15T07:00:00Z", now)).toBe(10);
    expect(minutesBetween("2026-12-15T08:00:00Z", now)).toBe(0);
    expect(minutesBetween(null, now)).toBe(0);
  });
});
