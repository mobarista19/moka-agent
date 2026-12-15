import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as remind } from "@/app/api/appointments/reminders/route";
import { PATCH as update } from "@/app/api/callbacks/[id]/route";
import { POST as followup } from "@/app/api/callbacks/[id]/whatsapp-followup/route";
import { GET, POST } from "@/app/api/sandbox/reception/route";
import { getDemoRepository, SANDBOX_CLINIC_IDS, SANDBOX_SERVICE_IDS } from "@/lib/repo";
import type { AppointmentRow, CallLogRow } from "@/lib/supabase/types";
import { receptionMetrics, slaOutcome, type ReceptionTicket } from "./dashboard";

const { gp, dental } = SANDBOX_CLINIC_IDS;
const repo = getDemoRepository();
const route = "http://localhost/api/sandbox/reception";
const start = "2027-02-08T10:00:00+02:00";
const due = "2027-02-08T10:45:00+02:00";
function request(method: string, clinic: string, body?: unknown) {
  return new NextRequest(route, {
    method,
    headers: {
      "x-sandbox-clinic-id": clinic,
      "x-sandbox-staff-id": clinic === gp ? "staff-gp-lerato" : "staff-dental-kagiso",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function ticket() {
  const { callback } = await repo.createCallback({
    clinicId: gp, source: "voice_ai", idempotencyKey: "test-voice",
    requestType: "medication_enquiry", urgencyFlag: "medication_staff_only",
    callerName: null, callerPhoneE164: "+27110000099", preferredWindow: null,
    isAfterHours: false, responseDueAt: due, staffNote: "Staff only · phone only",
  });
  return callback.id;
}

async function snapshot(clinic: string) {
  const response = await GET(request("GET", clinic));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json() as Promise<{
    callbacks: ReceptionTicket[]; appointments: AppointmentRow[]; callLogs: CallLogRow[];
  }>;
}

describe("Sandbox reception desk", () => {
  beforeEach(() => {
    vi.stubEnv("MOKA_DEMO_MODE", "true");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(start));
    repo.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("20. Claims one callback, alerts its local backup once at the deadline and closes it", async () => {
    const id = await ticket();
    const patch = (status: string) => update(request("PATCH", gp, { status }), params(id));
    expect((await patch("claimed")).status).toBe(200);
    expect((await snapshot(dental)).callbacks.some((c) => c.id === id)).toBe(false);
    vi.setSystemTime(new Date("2027-02-08T10:46:00+02:00"));
    await POST(request("POST", dental, {}));
    expect((await repo.getCallback(gp, id))?.status).toBe("claimed");
    await POST(request("POST", gp, {}));
    const rows = (await snapshot(gp)).callbacks.filter((c) => c.id === id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "escalated", assigned_to_member_id: "staff-gp-lerato",
      backup_member_id: "staff-gp-thandi", urgency_flag: "medication_staff_only",
      simulated_overdue: false, response_due_at: due,
    });
    expect(await (await POST(request("POST", gp, {}))).json()).toEqual({ escalatedCount: 0, backupAlerts: 0 });
    await patch("contacted");
    await patch("closed");
    const closed = (await snapshot(gp)).callbacks.find((c) => c.id === id)!;
    expect(closed).toMatchObject({ status: "closed", backup_member_id: "staff-gp-thandi" });
    expect(slaOutcome(closed)).toBe("missed");
    const events = (await repo.listAuditEvents(gp)).filter((e) => e.entity_id === id);
    expect(events.filter((e) => e.event_type === "callback.sla_escalated")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(closed.caller_phone_e164);
  });

  it("simulates a missed target only on the selected claimed request", async () => {
    const id = await ticket();
    const escalate = async () =>
      (await POST(request("POST", gp, { simulateTicketId: id }))).json();
    expect((await escalate()).escalatedCount).toBe(0);
    await update(request("PATCH", gp, { status: "claimed" }), params(id));
    expect(await escalate()).toEqual({ escalatedCount: 1, backupAlerts: 1 });
    expect(await repo.getCallback(gp, id)).toMatchObject({
      status: "escalated", simulated_overdue: true, response_due_at: due,
    });
    expect((await GET(new NextRequest(route))).status).toBe(403);
  });

  it("counts first contact independently of closing, bookings, answered and abandoned calls", async () => {
    const id = await ticket();
    await update(request("PATCH", gp, { status: "contacted" }), params(id));
    vi.setSystemTime(new Date("2027-02-08T12:00:00+02:00"));
    await update(request("PATCH", gp, { status: "closed" }), params(id));
    const ready = (await snapshot(gp)).callbacks.find((c) => c.id === id)!;
    expect(slaOutcome(ready)).toBe("met");
    expect(slaOutcome({ ...ready, first_contact_at: undefined })).toBeNull();
    const answered = await repo.upsertCallLog({ clinicId: gp, channel: "voice_ai", externalCallId: "answer" });
    const abandoned = await repo.upsertCallLog({
      clinicId: gp, channel: "voice_ai", outcome: "dropped", externalCallId: "abandoned",
    });
    const rows = [ready, { ...ready, status: "new" as const, first_contact_at: undefined, closed_at: null }];
    expect(receptionMetrics([], rows, [answered, abandoned], Date.now())).toEqual({
      bookings: 0, voiceBookings: 0, unresolved: 1, onTime: 1, measured: 1, overdue: 1, abandoned: 1,
    });
  });

  it("returns a voice booking once only in its own diary and excludes calls from WhatsApp follow-ups", async () => {
    const id = await ticket();
    expect((await followup(request("POST", gp), params(id))).status).toBe(403);
    const { appointment } = await repo.createAppointment({
      clinicId: gp, serviceTypeId: SANDBOX_SERVICE_IDS.gpConsult, source: "voice_ai",
      idempotencyKey: "demo-diary", patientName: "Demo Tester", patientPhoneE164: "+27110000099",
      startsAt: "2027-02-09T10:20:00+02:00", endsAt: "2027-02-09T10:40:00+02:00",
    });
    const result = await remind(request("POST", gp, { appointmentId: appointment.id }));
    expect((await result.json()).sentCount).toBe(0);
    const diary = (await snapshot(gp)).appointments.filter((a) => a.id === appointment.id);
    expect(diary).toHaveLength(1);
    expect(diary[0]).toMatchObject({ service_name: "GP Consultation", reminder_sent_at: null });
    expect((await snapshot(dental)).appointments.some((a) => a.id === appointment.id)).toBe(false);
    expect(receptionMetrics(diary, [], [], Date.now()).voiceBookings).toBe(1);
  });
});
