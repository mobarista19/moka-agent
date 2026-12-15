/**
 * Consulting rooms (doctor Ready button, send-in, running late, finish) and the
 * "Message patients" broadcast. Fictional sandbox demo store only.
 */

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import type { RoomRow, WalkInQueueRow } from "@/lib/supabase/types";
import { computeWhatsAppSignature } from "@/lib/webhook-auth";
import { POST as broadcastPost } from "../broadcasts/route";
import { GET as roomsGet, POST as roomsPost } from "../rooms/route";
import { PATCH as roomPatch } from "../rooms/[id]/route";
import { POST as whatsappPost } from "../webhooks/whatsapp/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const BASE = "http://localhost:3000";
const ROOM_1 = "22222222-4444-4222-8222-222222222201"; // Dr. K. Molefe, mid-consult
const ROOM_2 = "22222222-4444-4222-8222-222222222202"; // Dr. T. Ndlovu, on a break
const MOLEFE = "staff-gp-molefe";
const NDLOVU = "staff-gp-ndlovu";
const LERATO = "staff-gp-lerato";
const WA_SECRET = "test_whatsapp_app_secret_12345";

type Json = Record<string, unknown>;

function req(
  method: string,
  path: string,
  who: { id?: string; role?: string },
  body?: unknown,
): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-sandbox-clinic-id": GP,
      ...(who.role ? { "x-sandbox-role": who.role } : {}),
      ...(who.id ? { "x-sandbox-staff-id": who.id } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const owner = { id: MOLEFE, role: "owner" };
const ndlovu = { id: NDLOVU, role: "clinician" };
const reception = { id: LERATO, role: "reception" };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (roomId: string, who: { id?: string; role?: string }, body: unknown) =>
  roomPatch(req("PATCH", `/api/rooms/${roomId}`, who, body), ctx(roomId));
async function rooms(): Promise<RoomRow[]> {
  return ((await (await roomsGet(req("GET", "/api/rooms", reception))).json()) as { rooms: RoomRow[] }).rooms;
}
const room = async (id: string) => (await rooms()).find((r) => r.id === id)!;

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  process.env.WHATSAPP_APP_SECRET = WA_SECRET;
  // 09:00 SAST, so the seeded "later today" bookings (09:45, 10:30, 11:30) stay today.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T07:00:00Z"));
  getDemoRepository().reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET/POST /api/rooms", () => {
  it("lists the seeded rooms with their doctor and who is in them", async () => {
    const list = await rooms();
    expect(list.map((r) => r.name)).toEqual(["Room 1", "Room 2"]);
    expect(list[0]).toMatchObject({ clinician_member_id: MOLEFE, status: "busy" });
    expect(list[0]!.current_walk_in_id).toBeTruthy();
    expect(list[1]).toMatchObject({ clinician_member_id: NDLOVU, status: "break", current_walk_in_id: null });
  });

  it("lets only owner/admin add rooms, and rejects duplicates and non-doctors", async () => {
    const denied = await roomsPost(req("POST", "/api/rooms", reception, { name: "Room 3" }));
    expect(denied.status).toBe(403);

    const ok = await roomsPost(req("POST", "/api/rooms", owner, { name: "Room 3", clinicianMemberId: NDLOVU }));
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as { room: RoomRow }).room).toMatchObject({ name: "Room 3", status: "off" });

    const dup = await roomsPost(req("POST", "/api/rooms", owner, { name: "room 3" }));
    expect(dup.status).toBe(409);

    const receptionist = await roomsPost(req("POST", "/api/rooms", owner, { name: "Room 4", clinicianMemberId: LERATO }));
    expect(receptionist.status).toBe(400);

    const blank = await roomsPost(req("POST", "/api/rooms", owner, { name: "  " }));
    expect(blank.status).toBe(400);
  });

  it("renames a room and assigns a doctor (owner only)", async () => {
    expect((await patch(ROOM_2, reception, { name: "Rooms Two" })).status).toBe(403);
    const res = await patch(ROOM_2, owner, { name: "Consulting 2", clinicianMemberId: MOLEFE });
    expect(res.status).toBe(200);
    expect(await room(ROOM_2)).toMatchObject({ name: "Consulting 2", clinician_member_id: MOLEFE });
    expect((await patch(ROOM_2, owner, { name: "Room 1" })).status).toBe(409);
  });
});

describe("doctor room control", () => {
  it("lets a doctor mark their own room ready, but not someone else's", async () => {
    const res = await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    expect(res.status).toBe(200);
    expect((await room(ROOM_2)).status).toBe("ready");

    const other = await patch(ROOM_1, ndlovu, { action: "set_status", status: "break" });
    expect(other.status).toBe(403);
    expect((await patch(ROOM_2, ndlovu, { action: "set_status", status: "asleep" })).status).toBe(400);
    expect((await patch(ROOM_2, reception, { action: "set_status", status: "ready" })).status).toBe(403);
  });

  it("will not mark a room ready while a patient is in it", async () => {
    const res = await patch(ROOM_1, owner, { action: "set_status", status: "ready" });
    expect(res.status).toBe(409);
  });

  it("adds running-late minutes, caps them, and clears them", async () => {
    await patch(ROOM_2, ndlovu, { action: "running_late", addMinutes: 15 });
    await patch(ROOM_2, ndlovu, { action: "running_late", addMinutes: 30 });
    expect((await room(ROOM_2)).running_late_minutes).toBe(45);
    expect((await room(ROOM_2)).running_late_set_at).toBeTruthy();

    for (let i = 0; i < 5; i++) await patch(ROOM_2, ndlovu, { action: "running_late", addMinutes: 120 });
    expect((await room(ROOM_2)).running_late_minutes).toBe(240);

    expect((await patch(ROOM_2, ndlovu, { action: "running_late", addMinutes: 0 })).status).toBe(400);
    await patch(ROOM_2, ndlovu, { action: "running_late", clear: true });
    expect(await room(ROOM_2)).toMatchObject({ running_late_minutes: 0, running_late_set_at: null });
  });

  it("finishes a consult: walk-in done, billing card created once, room between patients", async () => {
    const repo = getDemoRepository();
    const before = (await repo.listCheckoutHandoffs(GP)).length;
    const res = await patch(ROOM_1, owner, { action: "finish" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { handoffCreated: boolean }).handoffCreated).toBe(true);

    const after = await repo.listCheckoutHandoffs(GP);
    expect(after).toHaveLength(before + 1);
    expect(after.find((h) => h.patientName.startsWith("Mpho Radebe"))).toMatchObject({
      status: "ready",
      clinicianName: "Dr. K. Molefe",
      sickNoteStatus: "none",
    });
    const walkIns = await repo.listWalkIns(GP);
    expect(walkIns.find((w) => w.patient_name.startsWith("Mpho"))?.status).toBe("done");
    expect(await room(ROOM_1)).toMatchObject({ status: "busy", current_walk_in_id: null });

    expect((await patch(ROOM_1, owner, { action: "finish" })).status).toBe(409);
  });

  it("does not duplicate a billing card the doctor already pushed from Scripts & Certs", async () => {
    const repo = getDemoRepository();
    await repo.createCheckoutHandoff(GP, {
      patientName: "Mpho Radebe (Sandbox Walk-in)",
      patientPhoneE164: "+27110002031",
      clinicianName: "Dr. K. Molefe",
      scriptStatus: "ready_wet_sign",
    });
    const before = (await repo.listCheckoutHandoffs(GP)).length;
    const res = await patch(ROOM_1, owner, { action: "finish" });
    expect(((await res.json()) as { handoffCreated: boolean }).handoffCreated).toBe(false);
    expect(await repo.listCheckoutHandoffs(GP)).toHaveLength(before);
  });
});

describe("reception sends the next patient in", () => {
  async function addWalkIn(name: string, phone: string, priority?: string) {
    return getDemoRepository().createWalkIn({
      clinicId: GP,
      patientName: name,
      patientPhoneE164: phone,
      priority: priority as WalkInQueueRow["priority"],
    });
  }

  it("sends the longest-waiting walk-in into a ready room", async () => {
    const repo = getDemoRepository();
    // The seeded "Boitumelo" walk-in has waited since the seed; add a later one.
    vi.setSystemTime(new Date("2026-12-15T07:10:00Z"));
    await addWalkIn("Later Patient", "+27110009991");
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });

    const res = await patch(ROOM_2, reception, { action: "send_in" });
    expect(res.status).toBe(200);
    const { room: r, walkIn } = (await res.json()) as { room: RoomRow; walkIn: WalkInQueueRow };
    expect(walkIn.patient_name).toContain("Boitumelo");
    expect(walkIn).toMatchObject({ status: "in_consult", room_id: ROOM_2, clinician_member_id: NDLOVU });
    expect(r).toMatchObject({ status: "busy", current_walk_in_id: walkIn.id });
    expect((await repo.listWalkIns(GP)).find((w) => w.patient_name === "Later Patient")?.status).toBe("waiting");
  });

  it("puts urgent triage patients first, and honours a chosen patient", async () => {
    const urgent = await addWalkIn("Urgent One", "+27110009992", "urgent_triage");
    const chosen = await addWalkIn("Chosen One", "+27110009993");
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    const first = await patch(ROOM_2, reception, { action: "send_in" });
    expect(((await first.json()) as { walkIn: WalkInQueueRow }).walkIn.id).toBe(urgent.id);

    await patch(ROOM_2, owner, { action: "finish" });
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    const second = await patch(ROOM_2, reception, { action: "send_in", walkInId: chosen.id });
    expect(((await second.json()) as { walkIn: WalkInQueueRow }).walkIn.id).toBe(chosen.id);
  });

  it("refuses a room that already has a patient, an unavailable patient and an empty queue", async () => {
    expect((await patch(ROOM_1, reception, { action: "send_in" })).status).toBe(409);
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    expect((await patch(ROOM_2, reception, { action: "send_in", walkInId: "nope" })).status).toBe(409);

    const repo = getDemoRepository();
    for (const w of await repo.listWalkIns(GP)) {
      if (w.status === "waiting") await repo.updateWalkInStatus(GP, w.id, "left");
    }
    // Nobody checked in: send_in with no target is a clear error (booked patients are picked by id).
    expect((await patch(ROOM_2, reception, { action: "send_in" })).status).toBe(409);
  });

  it("can send in a booked patient who has not been checked in", async () => {
    const repo = getDemoRepository();
    const appt = (await repo.listAppointments(GP)).find((a) => a.patient_name.startsWith("Thabo"))!;
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    const res = await patch(ROOM_2, reception, { action: "send_in", appointmentId: appt.id });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { room: RoomRow; walkIn: WalkInQueueRow };
    expect(body.walkIn.patient_name).toContain("Thabo");
    expect(body.room.current_appointment_id).toBe(appt.id);

    await patch(ROOM_2, owner, { action: "finish" });
    expect((await repo.listAppointments(GP)).find((a) => a.id === appt.id)?.status).toBe("completed");
  });
});

describe("audit trail stays zero-PII", () => {
  it("records ids, enums and counts only", async () => {
    await patch(ROOM_2, ndlovu, { action: "set_status", status: "ready" });
    await patch(ROOM_2, reception, { action: "send_in" });
    await patch(ROOM_1, owner, { action: "finish" });
    const events = (await getDemoRepository().listAuditEvents(GP, 50)).filter((e) => e.event_type.startsWith("room."));
    expect(events.map((e) => e.event_type)).toEqual(
      expect.arrayContaining(["room.status_changed", "room.patient_sent_in", "room.consult_finished"]),
    );
    const text = JSON.stringify(events);
    expect(text).not.toMatch(/Boitumelo|Mpho|Ndlovu|Molefe|\+27/);
  });
});

describe("POST /api/broadcasts", () => {
  async function todayAppointments() {
    const list = await getDemoRepository().listAppointments(GP);
    const byName = (n: string) => list.find((a) => a.patient_name.startsWith(n))!;
    return { thabo: byName("Thabo"), ayanda: byName("Ayanda"), sizwe: byName("Sizwe") };
  }
  const send = (who: { id?: string; role?: string }, body: unknown) =>
    broadcastPost(req("POST", "/api/broadcasts", who, body));

  it("messages opted-in patients, skips the one without WhatsApp, and shifts their times", async () => {
    const { thabo, ayanda, sizwe } = await todayAppointments();
    const res = await send(reception, {
      reason: "running_late",
      clinicianMemberId: MOLEFE,
      delayMinutes: 30,
      appointmentIds: [thabo.id, ayanda.id, sizwe.id],
      shiftTimes: true,
      repliesToInbox: true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      sentCount: 2,
      skippedNoWhatsApp: 1,
      shiftedCount: 2,
      shiftFailedCount: 0,
      dryRun: true,
    });

    const after = await getDemoRepository().listAppointments(GP);
    const moved = after.find((a) => a.id === thabo.id)!;
    expect(Date.parse(moved.starts_at) - Date.parse(thabo.starts_at)).toBe(30 * 60_000);
    expect(Date.parse(moved.ends_at) - Date.parse(thabo.ends_at)).toBe(30 * 60_000);
    expect(after.find((a) => a.id === sizwe.id)!.starts_at).toBe(sizwe.starts_at);

    const messages = await getDemoRepository().listWhatsAppMessages(GP, 20);
    expect(messages.filter((m) => m.template_name === "broadcast_running_late_inbox")).toHaveLength(2);
  });

  it("leaves times alone when the shift option is off", async () => {
    const { thabo } = await todayAppointments();
    await send(reception, {
      reason: "running_late",
      clinicianMemberId: MOLEFE,
      delayMinutes: 15,
      appointmentIds: [thabo.id],
      shiftTimes: false,
      repliesToInbox: false,
    });
    const after = (await getDemoRepository().listAppointments(GP)).find((a) => a.id === thabo.id)!;
    expect(after.starts_at).toBe(thabo.starts_at);
  });

  it("records one audit event with counts only", async () => {
    const { thabo, ayanda } = await todayAppointments();
    await send(owner, {
      reason: "running_late",
      clinicianMemberId: MOLEFE,
      delayMinutes: 30,
      appointmentIds: [thabo.id, ayanda.id],
      shiftTimes: true,
      repliesToInbox: true,
    });
    const events = (await getDemoRepository().listAuditEvents(GP, 50)).filter((e) =>
      e.event_type.startsWith("broadcast."),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.event_type).toBe("broadcast.simulated");
    expect(events[0]!.metadata_no_pii).toMatchObject({
      reason: "running_late",
      delay_minutes: 30,
      sent: 2,
      times_shifted: 2,
      template_approved: false,
    });
    expect(JSON.stringify(events)).not.toMatch(/Thabo|Ayanda|Molefe|\+27|Hi /);
  });

  it("validates the request", async () => {
    const { thabo } = await todayAppointments();
    expect((await send(owner, { reason: "nope", appointmentIds: [thabo.id] })).status).toBe(400);
    expect((await send(owner, { reason: "closing_early", appointmentIds: [] })).status).toBe(400);
    expect(
      (await send(owner, { reason: "running_late", delayMinutes: 7, clinicianMemberId: MOLEFE, appointmentIds: [thabo.id] }))
        .status,
    ).toBe(400);
    expect(
      (await send(owner, { reason: "running_late", delayMinutes: 30, appointmentIds: [thabo.id] })).status,
    ).toBe(400);
    expect((await send(owner, { reason: "own", ownText: "", appointmentIds: [thabo.id] })).status).toBe(400);
  });

  it("skips cancelled, unknown and other-day bookings", async () => {
    const { thabo, ayanda } = await todayAppointments();
    await getDemoRepository().updateAppointmentStatus(GP, ayanda.id, "cancelled");
    const tomorrow = (await getDemoRepository().listAppointments(GP)).find((a) => a.patient_name.startsWith("Lerato"))!;
    const res = await send(owner, {
      reason: "closing_early",
      appointmentIds: [thabo.id, ayanda.id, tomorrow.id, "ghost"],
    });
    expect(await res.json()).toMatchObject({ sentCount: 1, skippedUnavailable: 3 });
  });

  it("sends a closing-early or own message without moving anything", async () => {
    const { thabo } = await todayAppointments();
    const res = await send(owner, {
      reason: "own",
      ownText: "Our phones are down. Please WhatsApp us.",
      appointmentIds: [thabo.id],
      shiftTimes: true,
    });
    expect(await res.json()).toMatchObject({ sentCount: 1, shiftedCount: 0 });
  });
});

describe("patient replies to a broadcast", () => {
  function reply(id: string, from: string, text: string) {
    const raw = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "wa_sandbox_soweto_gp" },
                messages: [{ id, from, type: "text", text: { body: text } }],
              },
            },
          ],
        },
      ],
    });
    return whatsappPost(
      new NextRequest(`${BASE}/api/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hub-signature-256": computeWhatsAppSignature(WA_SECRET, raw) },
        body: raw,
      }),
    );
  }
  async function broadcastTo(name: string, repliesToInbox: boolean) {
    const appt = (await getDemoRepository().listAppointments(GP)).find((a) => a.patient_name.startsWith(name))!;
    await broadcastPost(
      req("POST", "/api/broadcasts", owner, {
        reason: "running_late",
        clinicianMemberId: MOLEFE,
        delayMinutes: 30,
        appointmentIds: [appt.id],
        shiftTimes: false,
        repliesToInbox,
      }),
    );
    return appt;
  }
  type Processed = { processed: Array<{ kind: string; replyText: string; callbackId?: string }> };

  it('turns a "2" into an Inbox reschedule request', async () => {
    const appt = await broadcastTo("Thabo", true);
    const res = await reply("wamid.bc_two", appt.patient_phone_e164.slice(1), "2");
    const out = ((await res.json()) as Processed).processed[0]!;
    expect(out.kind).toBe("broadcast_move");
    expect(out.callbackId).toBeTruthy();
    const cb = (await getDemoRepository().listCallbacks(GP)).find((c) => c.id === out.callbackId)!;
    expect(cb).toMatchObject({ request_type: "reschedule", source: "whatsapp", status: "new" });
    expect(cb.staff_note).not.toMatch(/\+27/);
  });

  it('answers a "1" without creating a callback', async () => {
    const appt = await broadcastTo("Thabo", true);
    const before = (await getDemoRepository().listCallbacks(GP)).length;
    const out = ((await (await reply("wamid.bc_one", appt.patient_phone_e164.slice(1), "1")).json()) as Processed)
      .processed[0]!;
    expect(out.kind).toBe("broadcast_keep");
    expect(await getDemoRepository().listCallbacks(GP)).toHaveLength(before);
  });

  it('ignores a "2" from someone who was not messaged', async () => {
    const out = ((await (await reply("wamid.bc_none", "27110009999", "2")).json()) as Processed).processed[0]!;
    expect(out.kind).not.toMatch(/^broadcast_/);
  });

  it('leaves a "2" to the normal agent when replies were not routed to the Inbox', async () => {
    const appt = await broadcastTo("Ayanda", false);
    const out = ((await (await reply("wamid.bc_noinbox", appt.patient_phone_e164.slice(1), "2")).json()) as Processed)
      .processed[0]!;
    expect(out.kind).not.toBe("broadcast_move");
  });
});
