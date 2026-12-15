"use client";

import { Button } from "@/components/ui";
import {
  BROADCAST_DELAY_OPTIONS,
  computeRecipients,
  firstNameOf,
  formatClock,
} from "@/lib/broadcast/messages";
import { nextInLine } from "@/lib/rooms/rooms";
import { doctorNameFor, StatusDot, useNow } from "./RoomCards";
import type { Dashboard } from "./useDashboard";

/** Nearest preset in the Message patients dialog (15 / 30 / 45 / 60). */
function nearestDelay(minutes: number): number {
  return BROADCAST_DELAY_OPTIONS.reduce((best, m) =>
    Math.abs(m - minutes) < Math.abs(best - minutes) ? m : best,
  );
}

/**
 * Bottom-right pop-ups for reception: "Dr. X is ready" and "Dr. X is running
 * N min late". The doctor never sees their own pop-up.
 */
export default function RoomToasts({ model }: { model: Dashboard }) {
  const {
    role,
    rooms,
    roomToasts,
    dismissRoomToast,
    walkIns,
    appointments,
    patients,
    busyKey,
    sendRoomIn,
    setPickerRoomId,
    openBroadcast,
    activeStaffId,
  } = model;
  const now = useNow(30_000);
  if (role === "clinician") return null;

  const visible = roomToasts.flatMap((toast) => {
    const room = rooms.find((r) => r.id === toast.roomId);
    if (!room) return [];
    if (room.clinician_member_id && room.clinician_member_id === activeStaffId) return [];
    if (toast.kind === "ready" && room.status !== "ready") return [];
    return [{ toast, room }];
  });
  if (visible.length === 0) return null;

  return (
    <div className="room-toasts" aria-live="polite">
      {visible.map(({ toast, room }) => {
        const doctor = doctorNameFor(model, room) ?? "A doctor";
        if (toast.kind === "ready") {
          const next = nextInLine(walkIns, appointments, new Date(now));
          return (
            <div key={toast.key} className="room-toast" role="status">
              <div className="line">
                <StatusDot phase="ready" />
                <strong className="grow">{doctor} is ready</strong>
                <small>{room.name} · now</small>
              </div>
              <span className="room-toast-sub">
                {next
                  ? `Next in line: ${next.name.replace(/\s*\([^)]*\)/g, "")}, ${next.kind === "walk_in" ? "arrived" : "booked"} ${formatClock(next.at)}`
                  : "No one is waiting yet."}
              </span>
              <div className="line">
                {next && (
                  <Button
                    className="toast-primary"
                    disabled={busyKey === `room-${room.id}`}
                    onClick={() => void sendRoomIn(room.id, next.target)}
                  >
                    Send {firstNameOf(next.name)} in
                  </Button>
                )}
                <Button className="toast-secondary" variant="outline" onClick={() => setPickerRoomId(room.id)}>
                  Someone else
                </Button>
                <Button className="toast-dismiss" variant="ghost" aria-label="Dismiss" onClick={() => dismissRoomToast(toast.key)}>
                  ✕
                </Button>
              </div>
            </div>
          );
        }
        const recipients = computeRecipients({
          appointments,
          patients,
          walkIns,
          doctorMemberId: room.clinician_member_id,
          now: new Date(now),
        });
        const reachable = recipients.filter((r) => r.canMessage).length;
        return (
          <div key={toast.key} className="room-toast is-late" role="status">
            <div className="line">
              <StatusDot phase="between" />
              <strong className="grow">
                {doctor} is running {toast.minutes} min late
              </strong>
              <small>{room.name}</small>
            </div>
            <span className="room-toast-sub">
              {reachable > 0
                ? `Message the ${reachable} patient${reachable === 1 ? "" : "s"} still to arrive?`
                : "No patients with WhatsApp are still to arrive."}
            </span>
            <div className="line">
              {reachable > 0 && (
                <Button
                  className="toast-primary"
                  onClick={() => {
                    dismissRoomToast(toast.key);
                    openBroadcast({
                      reason: "running_late",
                      doctorId: room.clinician_member_id,
                      delayMinutes: nearestDelay(toast.minutes),
                    });
                  }}
                >
                  Message patients
                </Button>
              )}
              <Button className="toast-secondary" variant="outline" onClick={() => dismissRoomToast(toast.key)}>
                Not now
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
