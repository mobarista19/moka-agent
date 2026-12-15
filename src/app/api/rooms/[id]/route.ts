/**
 * PATCH /api/rooms/[id]: one endpoint for everything that changes a room.
 *
 *   (no action)  { name?, clinicianMemberId? }   rename / assign doctor (owner/admin)
 *   set_status   { status }                      doctor: ready / busy / break / off
 *   running_late { addMinutes } | { clear:true } doctor: "+15 min", "+30 min"
 *   send_in      { walkInId? | appointmentId? }  reception: send the next patient in
 *   finish       {}                              doctor: finish consult, send to billing
 *
 * Doctor actions need owner or clinician. A clinician can only act on the room
 * they are assigned to. Audit events carry ids, enums and counts only.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import type { MokaRepository, StaffIdentity } from "@/lib/repo/types";
import { roomErrorResponse } from "@/lib/rooms/http";
import {
  finishConsult,
  MAX_RUNNING_LATE_MINUTES,
  roomPhase,
  ROOM_STATUSES,
  RoomActionError,
  sendPatientIn,
} from "@/lib/rooms/rooms";
import { requireStaffIdentity } from "@/lib/staff-auth";
import type { RoomRow, RoomStatus } from "@/lib/supabase/types";

interface PatchBody {
  action?: "set_status" | "running_late" | "send_in" | "finish";
  name?: unknown;
  clinicianMemberId?: unknown;
  status?: unknown;
  addMinutes?: unknown;
  clear?: unknown;
  walkInId?: unknown;
  appointmentId?: unknown;
}

function assertDoctorOfRoom(staff: StaffIdentity, room: RoomRow) {
  if (staff.role === "clinician" && room.clinician_member_id !== staff.memberId) {
    throw new RoomActionError("That is not your room.", 403);
  }
}

async function audit(
  repo: MokaRepository,
  staff: StaffIdentity,
  eventType: string,
  roomId: string,
  metadata: Record<string, string | number | boolean | null>,
) {
  await repo.recordAuditEvent({
    clinicId: staff.clinicId,
    actorUserId: staff.userId,
    eventType,
    entityType: "room",
    entityId: roomId,
    metadata: { ...metadata, acted_by_member_id: staff.memberId },
  });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    let body: PatchBody;
    try {
      body = (await request.json()) as PatchBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const action = body.action;
    const allowedRoles: Array<StaffIdentity["role"]> | undefined =
      action === "send_in"
        ? undefined
        : action === undefined
          ? ["owner", "admin"]
          : ["owner", "clinician"];
    const staff = await requireStaffIdentity(request, allowedRoles);
    const repo = getStaffRepository(staff.accessToken);
    const room = (await repo.listRooms(staff.clinicId)).find((r) => r.id === id);
    if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });

    // ---- manage: rename / assign doctor -------------------------------------
    if (action === undefined) {
      const patch: { name?: string; clinicianMemberId?: string | null } = {};
      if (body.name !== undefined) {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (name.length < 1 || name.length > 60) {
          return NextResponse.json({ error: "Room name must be 1 to 60 characters." }, { status: 400 });
        }
        patch.name = name;
      }
      if (body.clinicianMemberId !== undefined) {
        if (body.clinicianMemberId === null || body.clinicianMemberId === "") {
          patch.clinicianMemberId = null;
        } else {
          const profiles = await repo.listStaffProfiles(staff.clinicId);
          const doctor = profiles.find(
            (p) => p.id === body.clinicianMemberId && p.isActive && (p.role === "owner" || p.role === "clinician"),
          );
          if (!doctor) return NextResponse.json({ error: "Pick an active doctor." }, { status: 400 });
          patch.clinicianMemberId = doctor.id;
        }
      }
      if (Object.keys(patch).length === 0) {
        return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
      }
      const updated = await repo.updateRoom(staff.clinicId, id, patch);
      if (!updated) return NextResponse.json({ error: "Room not found" }, { status: 404 });
      await audit(repo, staff, "room.updated", id, {
        renamed: patch.name !== undefined,
        clinician_changed: patch.clinicianMemberId !== undefined,
        has_clinician: updated.clinician_member_id !== null,
      });
      return NextResponse.json({ room: updated });
    }

    // ---- doctor: set status ---------------------------------------------------
    if (action === "set_status") {
      assertDoctorOfRoom(staff, room);
      const status = body.status as RoomStatus;
      if (!ROOM_STATUSES.includes(status)) {
        return NextResponse.json({ error: "Invalid room status" }, { status: 400 });
      }
      if (status === "ready" && roomPhase(room) === "in_consult") {
        throw new RoomActionError("Finish the consult before you mark the room ready.", 409);
      }
      const updated = await repo.updateRoom(staff.clinicId, id, { status });
      if (!updated) return NextResponse.json({ error: "Room not found" }, { status: 404 });
      if (status !== room.status) await audit(repo, staff, "room.status_changed", id, { status });
      return NextResponse.json({ room: updated });
    }

    // ---- doctor: running late -------------------------------------------------
    if (action === "running_late") {
      assertDoctorOfRoom(staff, room);
      let minutes: number;
      if (body.clear === true) {
        minutes = 0;
      } else {
        const add = Number(body.addMinutes);
        if (!Number.isInteger(add) || add < 1 || add > 120) {
          return NextResponse.json({ error: "addMinutes must be a whole number from 1 to 120" }, { status: 400 });
        }
        minutes = Math.min(room.running_late_minutes + add, MAX_RUNNING_LATE_MINUTES);
      }
      const updated = await repo.updateRoom(staff.clinicId, id, { runningLateMinutes: minutes });
      if (!updated) return NextResponse.json({ error: "Room not found" }, { status: 404 });
      await audit(repo, staff, "room.running_late", id, { minutes });
      return NextResponse.json({ room: updated });
    }

    // ---- reception: send the next patient in -------------------------------------
    if (action === "send_in") {
      const walkInId = typeof body.walkInId === "string" && body.walkInId ? body.walkInId : undefined;
      const appointmentId =
        typeof body.appointmentId === "string" && body.appointmentId ? body.appointmentId : undefined;
      const result = await sendPatientIn(repo, staff.clinicId, room, { walkInId, appointmentId });
      await audit(repo, staff, "room.patient_sent_in", id, {
        source: appointmentId ? "appointment" : "walk_in",
        picked_manually: Boolean(walkInId || appointmentId),
      });
      return NextResponse.json(result);
    }

    // ---- doctor: finish consult --------------------------------------------------
    if (action === "finish") {
      assertDoctorOfRoom(staff, room);
      if (roomPhase(room) !== "in_consult") {
        throw new RoomActionError("There is no consult to finish.", 409);
      }
      const result = await finishConsult(repo, staff, room);
      await audit(repo, staff, "room.consult_finished", id, { handoff_created: result.handoffCreated });
      return NextResponse.json({ room: result.room, handoffCreated: result.handoffCreated });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    return roomErrorResponse(err, "Failed to update room");
  }
}
