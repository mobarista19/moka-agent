"use client";

import { useEffect, useState } from "react";
import { Button, StatusBadge } from "@/components/ui";
import { firstNameOf, formatClock } from "@/lib/broadcast/messages";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import {
  bookedTodayNotHere,
  minutesBetween,
  nextInLine,
  roomPhase,
  ROOM_PHASE_LABEL,
  sortWaiting,
  type RoomPhase,
} from "@/lib/rooms/rooms";
import type { RoomRow } from "@/lib/supabase/types";
import type { Dashboard } from "./useDashboard";

/** Re-renders on an interval so "in consult 18 min" stays current. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function doctorNameFor(model: Dashboard, room: Pick<RoomRow, "clinician_member_id">): string | null {
  if (!room.clinician_member_id) return null;
  return model.staffProfiles.find((p) => p.id === room.clinician_member_id)?.name ?? null;
}

const PHASE_TONE: Record<RoomPhase, "green" | "yellow" | "grey"> = {
  in_consult: "yellow",
  between: "yellow",
  ready: "green",
  break: "grey",
  off: "grey",
};

export function StatusDot({ phase }: { phase: RoomPhase }) {
  return <span className={`room-dot is-${PHASE_TONE[phase]}`} aria-hidden="true" />;
}

/** "Lane 2": one card per room (doctor, status, who is with them). */
export function RoomCards({ model }: { model: Dashboard }) {
  const { rooms } = model;
  if (rooms.length === 0) return null;
  return (
    <>
      {rooms.map((room) => (
        <RoomCard key={room.id} room={room} model={model} />
      ))}
    </>
  );
}

function RoomCard({ room, model }: { room: RoomRow; model: Dashboard }) {
  const { walkIns, appointments, busyKey, sendRoomIn, setPickerRoomId } = model;
  const now = useNow();
  const phase = roomPhase(room);
  const doctor = doctorNameFor(model, room);
  const patient = room.current_walk_in_id
    ? walkIns.find((w) => w.id === room.current_walk_in_id)
    : undefined;
  const next = phase === "ready" ? nextInLine(walkIns, appointments, new Date(now)) : null;
  const busy = busyKey === `room-${room.id}`;

  return (
    <article
      className={`lane-card room-card${phase === "ready" ? " is-ready" : ""}`}
      aria-label={`${room.name}${doctor ? `, ${doctor}` : ""}`}
    >
      <div className="lane-card-head">
        <strong>{room.name}</strong>
        <small className="room-status">
          <StatusDot phase={phase} /> {ROOM_PHASE_LABEL[phase]}
        </small>
      </div>
      <div className="lane-chips">
        <StatusBadge>{doctor ?? "No doctor assigned"}</StatusBadge>
        {room.running_late_minutes > 0 && (
          <StatusBadge tone="warning">Running {room.running_late_minutes} min late</StatusBadge>
        )}
      </div>

      {phase === "in_consult" && (
        <p className="room-line">
          <strong>With {patient ? firstNameOf(patient.patient_name) : "a patient"}</strong>
          <small>
            {minutesBetween(patient?.called_at ?? room.status_changed_at, now)} min
            {patient ? ` · ${patient.priority === "urgent_triage" ? "urgent" : "walk-in"} · ${formatPaymentLabel(patient.payment_type, patient.medical_aid_scheme)}` : ""}
          </small>
        </p>
      )}
      {phase === "between" && (
        <p className="room-line">
          <strong>Between patients</strong>
          <small>The doctor will mark the room ready.</small>
        </p>
      )}
      {phase === "break" && (
        <p className="room-line">
          <strong>On a break</strong>
          <small>{minutesBetween(room.status_changed_at, now)} min so far</small>
        </p>
      )}
      {phase === "off" && (
        <p className="room-line">
          <small>Not in use right now.</small>
        </p>
      )}
      {phase === "ready" && (
        <>
          <p className="room-line">
            <strong>Ready for the next patient</strong>
            <small>for {minutesBetween(room.status_changed_at, now)} min</small>
          </p>
          <div className="actions">
            {next ? (
              <Button disabled={busy} onClick={() => void sendRoomIn(room.id, next.target)}>
                Send {firstNameOf(next.name)} in
              </Button>
            ) : (
              <small className="grow">No one is waiting yet.</small>
            )}
            <button type="button" className="lane-link" onClick={() => setPickerRoomId(room.id)}>
              Someone else
            </button>
          </div>
        </>
      )}
    </article>
  );
}

/** Modal-free picker: choose which waiting or booked patient goes into a room. */
export function SendInPicker({ model }: { model: Dashboard }) {
  const { pickerRoomId, setPickerRoomId, rooms, walkIns, appointments, sendRoomIn, busyKey } = model;
  const now = useNow(60_000);
  const room = rooms.find((r) => r.id === pickerRoomId);
  if (!room) return null;
  const waiting = sortWaiting(walkIns.filter((w) => w.status === "waiting"));
  const booked = bookedTodayNotHere(appointments, walkIns, new Date(now));
  const doctor = doctorNameFor(model, room);
  const busy = busyKey === `room-${room.id}`;
  return (
    <div className="send-in-picker glass shadow-float" role="dialog" aria-label={`Send someone in to ${room.name}`}>
      <div className="line">
        <strong className="grow">
          Send in to {room.name}
          {doctor ? ` · ${doctor}` : ""}
        </strong>
        <Button variant="ghost" size="xs" aria-label="Close" onClick={() => setPickerRoomId(null)}>
          ✕
        </Button>
      </div>
      {waiting.length === 0 && booked.length === 0 && <p>No one is waiting or booked for today.</p>}
      <ul>
        {waiting.map((w) => (
          <li key={w.id}>
            <button type="button" disabled={busy} onClick={() => void sendRoomIn(room.id, { walkInId: w.id })}>
              <span className="grow">{w.patient_name}</span>
              <small>
                {w.priority === "urgent_triage" ? "urgent · " : ""}waiting {minutesBetween(w.checked_in_at, now)} min
              </small>
            </button>
          </li>
        ))}
        {booked.map((a) => (
          <li key={a.id}>
            <button type="button" disabled={busy} onClick={() => void sendRoomIn(room.id, { appointmentId: a.id })}>
              <span className="grow">{a.patient_name}</span>
              <small>booked {formatClock(a.starts_at)}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
