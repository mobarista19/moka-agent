/**
 * GET & POST /api/rooms: consulting rooms and who is in them.
 *
 * GET is open to every clinic member. POST (add a room) is owner/admin only.
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { roomErrorResponse } from "@/lib/rooms/http";
import { requireStaffIdentity } from "@/lib/staff-auth";

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);
    const rooms = await repo.listRooms(staff.clinicId);
    return NextResponse.json({ clinicId: staff.clinicId, rooms });
  } catch (err) {
    return roomErrorResponse(err, "Failed to load rooms");
  }
}

export async function POST(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request, ["owner", "admin"]);
    let body: { name?: unknown; clinicianMemberId?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 60) {
      return NextResponse.json({ error: "Room name must be 1 to 60 characters." }, { status: 400 });
    }
    const repo = getStaffRepository(staff.accessToken);
    let clinicianMemberId: string | null = null;
    if (typeof body.clinicianMemberId === "string" && body.clinicianMemberId) {
      const profiles = await repo.listStaffProfiles(staff.clinicId);
      const doctor = profiles.find(
        (p) => p.id === body.clinicianMemberId && p.isActive && (p.role === "owner" || p.role === "clinician"),
      );
      if (!doctor) return NextResponse.json({ error: "Pick an active doctor." }, { status: 400 });
      clinicianMemberId = doctor.id;
    }
    const room = await repo.createRoom(staff.clinicId, { name, clinicianMemberId });
    await repo.recordAuditEvent({
      clinicId: staff.clinicId,
      actorUserId: staff.userId,
      eventType: "room.created",
      entityType: "room",
      entityId: room.id,
      metadata: { has_clinician: clinicianMemberId !== null, acted_by_member_id: staff.memberId },
    });
    return NextResponse.json({ room }, { status: 201 });
  } catch (err) {
    return roomErrorResponse(err, "Failed to add room");
  }
}
