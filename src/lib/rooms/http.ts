import { NextResponse } from "next/server";
import { RepoError } from "../repo/types";
import { StaffAuthError } from "../staff-auth";
import { isRoomNameConflict, RoomActionError } from "./rooms";

/** Maps room errors to JSON responses (shared by the /api/rooms routes). */
export function roomErrorResponse(err: unknown, fallback: string) {
  if (err instanceof StaffAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (err instanceof RoomActionError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (isRoomNameConflict(err)) {
    return NextResponse.json({ error: "A room with that name already exists." }, { status: 409 });
  }
  if (err instanceof RepoError && err.code === "23514") {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}
