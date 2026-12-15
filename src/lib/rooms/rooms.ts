/**
 * Consulting-room logic shared by the dashboard and the room API routes.
 *
 * A room is "busy" whenever the doctor is not available. We split that into
 * two things reception cares about: in a consult (a patient is assigned) and
 * between patients (busy, nobody assigned: finishing paperwork).
 */

import { sastDay } from "../broadcast/messages";
import type { AppointmentRow, RoomRow, RoomStatus, WalkInQueueRow } from "../supabase/types";
import type { MokaRepository, StaffIdentity } from "../repo/types";
import { RepoError } from "../repo/types";

export const ROOM_STATUSES: readonly RoomStatus[] = ["busy", "ready", "break", "off"];
/** Running-late presets offered on the doctor's control. */
export const RUNNING_LATE_STEP_MINUTES: readonly number[] = [15, 30];
export const MAX_RUNNING_LATE_MINUTES = 240;

export type RoomPhase = "in_consult" | "between" | "ready" | "break" | "off";

export function roomPhase(room: Pick<RoomRow, "status" | "current_walk_in_id" | "current_appointment_id">): RoomPhase {
  if (room.status === "ready") return "ready";
  if (room.status === "break") return "break";
  if (room.status === "off") return "off";
  return room.current_walk_in_id || room.current_appointment_id ? "in_consult" : "between";
}

export const ROOM_PHASE_LABEL: Record<RoomPhase, string> = {
  in_consult: "Busy",
  between: "Between patients",
  ready: "Ready",
  break: "On a break",
  off: "Off",
};

/** Waiting walk-ins in the order the desk should call them: urgent first, then longest waiting. */
export function sortWaiting<T extends Pick<WalkInQueueRow, "priority" | "checked_in_at">>(walkIns: readonly T[]): T[] {
  return [...walkIns].sort((a, b) => {
    const aUrgent = a.priority === "urgent_triage";
    const bUrgent = b.priority === "urgent_triage";
    if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;
    return Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at);
  });
}

export function nextWaitingWalkIn(walkIns: readonly WalkInQueueRow[]): WalkInQueueRow | null {
  return sortWaiting(walkIns.filter((w) => w.status === "waiting"))[0] ?? null;
}

/** Today's confirmed bookings whose patient has not been checked in yet, soonest first. */
export function bookedTodayNotHere(
  appointments: readonly AppointmentRow[],
  walkIns: readonly Pick<WalkInQueueRow, "patient_phone_e164" | "status">[],
  now: Date,
): AppointmentRow[] {
  const today = sastDay(now);
  const here = new Set(
    walkIns.filter((w) => w.status === "waiting" || w.status === "in_consult").map((w) => w.patient_phone_e164),
  );
  return appointments
    .filter((a) => a.status === "confirmed" && sastDay(a.starts_at) === today && !here.has(a.patient_phone_e164))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

export interface NextInLine {
  /** Passed to the send_in action. */
  target: SendInTarget;
  name: string;
  /** ISO time the patient arrived (walk-in) or is booked for (appointment). */
  at: string;
  kind: "walk_in" | "appointment";
}

/** Who reception should send in next: longest-waiting walk-in, else the next booked patient. */
export function nextInLine(
  walkIns: readonly WalkInQueueRow[],
  appointments: readonly AppointmentRow[],
  now: Date,
): NextInLine | null {
  const walkIn = nextWaitingWalkIn(walkIns);
  if (walkIn) {
    return { target: { walkInId: walkIn.id }, name: walkIn.patient_name, at: walkIn.checked_in_at, kind: "walk_in" };
  }
  const appt = bookedTodayNotHere(appointments, walkIns, now)[0];
  if (appt) {
    return { target: { appointmentId: appt.id }, name: appt.patient_name, at: appt.starts_at, kind: "appointment" };
  }
  return null;
}

export function minutesBetween(fromIso: string | null | undefined, now: number): number {
  if (!fromIso) return 0;
  const ms = now - Date.parse(fromIso);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 60_000)) : 0;
}

/** Rooms that flipped to "ready" between two snapshots. First load (prev = null) never notifies. */
export function newlyReadyRooms(prev: readonly RoomRow[] | null, next: readonly RoomRow[]): RoomRow[] {
  if (!prev) return [];
  const before = new Map(prev.map((r) => [r.id, r]));
  return next.filter((r) => {
    const old = before.get(r.id);
    return r.status === "ready" && old !== undefined && old.status !== "ready";
  });
}

/** Rooms whose running-late value went up (a doctor pressed +15 / +30). */
export function newlyLateRooms(prev: readonly RoomRow[] | null, next: readonly RoomRow[]): RoomRow[] {
  if (!prev) return [];
  const before = new Map(prev.map((r) => [r.id, r]));
  return next.filter((r) => {
    const old = before.get(r.id);
    return old !== undefined && r.running_late_minutes > old.running_late_minutes;
  });
}

// ---------------------------------------------------------------------------
// Actions (used by PATCH /api/rooms/[id])
// ---------------------------------------------------------------------------

export class RoomActionError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "RoomActionError";
  }
}

export type SendInTarget = { walkInId?: string; appointmentId?: string };

/**
 * Sends a patient into a room: the chosen walk-in, else the next waiting walk-in,
 * else the chosen booked appointment (checked in as a walk-in on the spot).
 */
export async function sendPatientIn(
  repo: MokaRepository,
  clinicId: string,
  room: RoomRow,
  target: SendInTarget,
): Promise<{ room: RoomRow; walkIn: WalkInQueueRow }> {
  if (roomPhase(room) === "in_consult") {
    throw new RoomActionError("That room already has a patient in it.", 409);
  }
  if (room.status === "off") {
    throw new RoomActionError("That room is not in use.", 409);
  }
  const assignment = { roomId: room.id, clinicianMemberId: room.clinician_member_id };
  const walkIns = await repo.listWalkIns(clinicId);
  let walkIn: WalkInQueueRow | null = null;
  let appointmentId: string | null = null;

  if (target.walkInId) {
    walkIn = walkIns.find((w) => w.id === target.walkInId) ?? null;
    if (!walkIn || walkIn.status !== "waiting") {
      throw new RoomActionError("That patient is no longer waiting.", 409);
    }
  } else if (target.appointmentId) {
    const appt = (await repo.listAppointments(clinicId)).find((a) => a.id === target.appointmentId);
    if (!appt || appt.status !== "confirmed") {
      throw new RoomActionError("That booking is no longer available.", 409);
    }
    walkIn = await repo.createWalkIn({
      clinicId,
      patientName: appt.patient_name,
      patientPhoneE164: appt.patient_phone_e164,
      paymentType: appt.payment_type,
      medicalAidScheme: appt.medical_aid_scheme,
    });
    appointmentId = appt.id;
  } else {
    walkIn = nextWaitingWalkIn(walkIns);
    if (!walkIn) throw new RoomActionError("No one is waiting.", 409);
  }

  const started = await repo.updateWalkInStatus(clinicId, walkIn.id, "in_consult", assignment);
  if (!started) throw new RoomActionError("Walk-in entry not found.", 404);
  const updated = await repo.updateRoom(clinicId, room.id, {
    status: "busy",
    currentWalkInId: started.id,
    currentAppointmentId: appointmentId,
  });
  if (!updated) throw new RoomActionError("Room not found.", 404);
  return { room: updated, walkIn: started };
}

/**
 * Doctor finishes the consult: the patient goes to billing as a checkout card
 * (unless a fuller one was already pushed from Scripts & Certs), the walk-in is
 * marked done, and the room is "between patients" until the doctor is ready.
 */
export async function finishConsult(
  repo: MokaRepository,
  staff: Pick<StaffIdentity, "clinicId" | "memberId" | "displayName">,
  room: RoomRow,
): Promise<{ room: RoomRow; handoffCreated: boolean }> {
  const clinicId = staff.clinicId;
  let handoffCreated = false;
  if (room.current_walk_in_id) {
    const walkIns = await repo.listWalkIns(clinicId);
    const walkIn = walkIns.find((w) => w.id === room.current_walk_in_id);
    if (walkIn) {
      const handoffs = await repo.listCheckoutHandoffs(clinicId);
      const since = Date.parse(walkIn.called_at ?? walkIn.checked_in_at);
      const alreadySent = handoffs.some(
        (h) => h.patientPhoneE164 === walkIn.patient_phone_e164 && Date.parse(h.createdAt) >= since,
      );
      if (!alreadySent) {
        const profiles = await repo.listStaffProfiles(clinicId);
        const doctorId = room.clinician_member_id ?? staff.memberId;
        const doctor = profiles.find((p) => p.id === doctorId);
        await repo.createCheckoutHandoff(clinicId, {
          patientId: walkIn.patient_id,
          patientName: walkIn.patient_name,
          patientPhoneE164: walkIn.patient_phone_e164,
          paymentType: walkIn.payment_type,
          medicalAidScheme: walkIn.medical_aid_scheme,
          clinicianMemberId: doctor?.id ?? doctorId,
          clinicianName: doctor?.name ?? staff.displayName,
          clinicianHpcsa: doctor?.hpcsaNumber ?? null,
          clinicianBhf: doctor?.bhfNumber ?? null,
        });
        handoffCreated = true;
      }
      await repo.updateWalkInStatus(clinicId, walkIn.id, "done");
    }
  }
  if (room.current_appointment_id) {
    await repo.updateAppointmentStatus(clinicId, room.current_appointment_id, "completed");
  }
  const updated = await repo.updateRoom(clinicId, room.id, {
    status: "busy",
    currentWalkInId: null,
    currentAppointmentId: null,
  });
  if (!updated) throw new RoomActionError("Room not found.", 404);
  return { room: updated, handoffCreated };
}

export function isRoomNameConflict(err: unknown): boolean {
  return err instanceof RepoError && err.code === "23505";
}
