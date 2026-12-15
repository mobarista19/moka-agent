import { describe, expect, it } from "vitest";
import {
  BROADCAST_TEMPLATES_APPROVED,
  buildBroadcastMessage,
  computeRecipients,
  doctorSurname,
  firstNameOf,
  formatClock,
  isValidE164,
  NO_WHATSAPP_NOTE,
} from "../broadcast/messages";
import { broadcastTag, parseBroadcastReply, parseBroadcastTag } from "../broadcast/reply";
import type { AppointmentRow, PatientRow } from "../supabase/types";

// 17:30 SAST = 15:30 UTC.
const T1730 = "2026-12-15T15:30:00Z";

describe("message text", () => {
  it("builds the running-late message with the new time", () => {
    const text = buildBroadcastMessage({
      reason: "running_late",
      patientName: "Thabo Nkosi (Sandbox)",
      clinicName: "Soweto Family GP (Sandbox)",
      doctorName: "Dr. K. Molefe",
      delayMinutes: 30,
      startsAt: T1730,
    });
    expect(text).toBe(
      "Hi Thabo, it's Soweto Family GP. Dr. Molefe is running about 30 minutes late today. Your 17:30 appointment will now be around 18:00. Reply 1 to keep it, or 2 to move to another day.",
    );
  });

  it("covers the other reasons and never mentions medical details", () => {
    const base = {
      patientName: "Ayanda Zulu",
      clinicName: "Soweto Family GP",
      doctorName: "Dr. T. Ndlovu",
      delayMinutes: 0,
      startsAt: T1730,
    };
    const away = buildBroadcastMessage({ ...base, reason: "doctor_away" });
    expect(away).toContain("Dr. Ndlovu is away today");
    expect(away).toContain("Reply 2");
    expect(buildBroadcastMessage({ ...base, reason: "closing_early" })).toContain("closing early today");
    expect(buildBroadcastMessage({ ...base, reason: "own", ownText: "  Phones are down.  " })).toBe(
      "Hi Ayanda, it's Soweto Family GP. Phones are down.",
    );
  });

  it("derives short names and clock times", () => {
    expect(firstNameOf("Mpho Radebe (Sandbox Walk-in)")).toBe("Mpho");
    expect(firstNameOf("")).toBe("there");
    expect(doctorSurname("Dr. K. Molefe")).toBe("Dr. Molefe");
    expect(doctorSurname("Dr T Ndlovu")).toBe("Dr. Ndlovu");
    expect(formatClock(T1730)).toBe("17:30");
  });

  it("keeps template names as unapproved placeholders", () => {
    expect(BROADCAST_TEMPLATES_APPROVED).toBe(false);
  });
});

describe("recipients", () => {
  const now = new Date("2026-12-15T13:00:00Z"); // 15:00 SAST
  function appt(id: string, startsAt: string, over: Partial<AppointmentRow> = {}): AppointmentRow {
    return {
      id,
      clinic_id: "c",
      service_type_id: null,
      patient_id: `p-${id}`,
      call_log_id: null,
      idempotency_key: id,
      patient_name: `Patient ${id}`,
      patient_phone_e164: `+2711000000${id}`,
      starts_at: startsAt,
      ends_at: new Date(Date.parse(startsAt) + 20 * 60_000).toISOString(),
      status: "confirmed",
      source: "staff",
      payment_type: "cash",
      medical_aid_scheme: null,
      reminder_sent_at: null,
      created_at: startsAt,
      updated_at: startsAt,
      ...over,
    };
  }
  const patient = (id: string, optIn: boolean): Pick<PatientRow, "id" | "phone_e164" | "whatsapp_opt_in"> => ({
    id: `p-${id}`,
    phone_e164: `+2711000000${id}`,
    whatsapp_opt_in: optIn,
  });

  it("lists today's not-yet-arrived bookings for the doctor, soonest first", () => {
    const list = computeRecipients({
      appointments: [
        appt("2", "2026-12-15T15:30:00Z", { clinician_member_id: "d1" }),
        appt("1", "2026-12-15T14:00:00Z", { clinician_member_id: "d1" }),
        appt("3", "2026-12-15T15:00:00Z", { clinician_member_id: "d2" }),
        appt("4", "2026-12-16T09:00:00Z", { clinician_member_id: "d1" }),
        appt("5", "2026-12-15T14:30:00Z", { clinician_member_id: "d1", status: "cancelled" }),
        appt("6", "2026-12-15T14:45:00Z", { clinician_member_id: "d1" }),
        appt("7", "2026-12-15T10:00:00Z", { clinician_member_id: "d1" }),
      ],
      patients: ["1", "2", "3", "4", "5", "6", "7"].map((id) => patient(id, true)),
      walkIns: [{ patient_phone_e164: "+27110000006", status: "waiting" }],
      doctorMemberId: "d1",
      now,
    });
    // 3 is another doctor, 4 is tomorrow, 5 is cancelled, 6 is already here, 7 was hours ago.
    expect(list.map((r) => r.appointmentId)).toEqual(["1", "2"]);
  });

  it("treats a booking with no doctor as belonging to any doctor", () => {
    const list = computeRecipients({
      appointments: [appt("1", "2026-12-15T14:00:00Z")],
      patients: [patient("1", true)],
      walkIns: [],
      doctorMemberId: "d9",
      now,
    });
    expect(list).toHaveLength(1);
  });

  it("unticks anyone without WhatsApp opt-in or a valid number", () => {
    const list = computeRecipients({
      appointments: [
        appt("1", "2026-12-15T14:00:00Z"),
        appt("2", "2026-12-15T14:30:00Z"),
        appt("3", "2026-12-15T15:00:00Z", { patient_phone_e164: "0821234567" }),
        appt("4", "2026-12-15T15:30:00Z", { patient_id: null, patient_phone_e164: "+27110009999" }),
      ],
      patients: [patient("1", true), patient("2", false), patient("3", true)],
      walkIns: [],
      doctorMemberId: null,
      now,
    });
    expect(list.map((r) => r.canMessage)).toEqual([true, false, false, false]);
    expect(list[1]!.note).toBe(NO_WHATSAPP_NOTE);
  });

  it("validates E.164 numbers", () => {
    expect(isValidE164("+27821234567")).toBe(true);
    expect(isValidE164("0821234567")).toBe(false);
    expect(isValidE164("+27 82 123")).toBe(false);
    expect(isValidE164(null)).toBe(false);
  });
});

describe("replies", () => {
  it("tags and parses outbound broadcasts", () => {
    expect(broadcastTag("running_late", true)).toBe("broadcast_running_late_inbox");
    expect(parseBroadcastTag("broadcast_running_late_inbox")).toEqual({ reason: "running_late", repliesToInbox: true });
    expect(parseBroadcastTag("broadcast_own")).toEqual({ reason: "own", repliesToInbox: false });
    expect(parseBroadcastTag("appointment_reminder_neutral")).toBeNull();
    expect(parseBroadcastTag(null)).toBeNull();
  });

  it("only treats a bare 1 or 2 as a reply", () => {
    expect(parseBroadcastReply("1")).toBe("keep");
    expect(parseBroadcastReply(" 2. ")).toBe("move");
    expect(parseBroadcastReply("2 please")).toBeNull();
    expect(parseBroadcastReply("12")).toBeNull();
    expect(parseBroadcastReply("")).toBeNull();
  });
});
