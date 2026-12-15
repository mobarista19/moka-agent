"use client";

import { Button } from "@/components/ui";
import { firstNameOf, formatClock } from "@/lib/broadcast/messages";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { minutesBetween, nextInLine, roomPhase, ROOM_PHASE_LABEL, RUNNING_LATE_STEP_MINUTES } from "@/lib/rooms/rooms";
import { StatusDot, useNow } from "./RoomCards";
import type { Dashboard } from "./useDashboard";

/**
 * The doctor's side of the rooms: one compact card pinned to the top of the
 * clinician pages. Each tap updates the room card on the front desk board; "Ready"
 * also raises a pop-up for reception.
 */
export default function RoomControl({ model }: { model: Dashboard }) {
  const {
    role,
    rooms,
    activeStaffId,
    activeStaff,
    walkIns,
    appointments,
    busyKey,
    setRoomStatus,
    addRunningLate,
    clearRunningLate,
    finishRoomConsult,
  } = model;
  const now = useNow();
  const room = rooms.find((r) => r.clinician_member_id === activeStaffId);

  if (role !== "clinician" && role !== "owner") return null;
  if (!room) {
    // Only nag clinicians; the owner may simply not use rooms.
    if (role !== "clinician" || rooms.length === 0) return null;
    return (
      <section className="room-control" aria-label="Your room">
        <small>No room is assigned to you yet. Ask the practice owner to assign one in Settings.</small>
      </section>
    );
  }

  const phase = roomPhase(room);
  const busy = busyKey === `room-${room.id}`;
  const patient = room.current_walk_in_id ? walkIns.find((w) => w.id === room.current_walk_in_id) : undefined;
  const next = nextInLine(walkIns, appointments, new Date(now));
  const doctor = activeStaff?.name ?? "";

  return (
    <section className={`room-control is-${phase}`} aria-label="Your room">
      <div className="room-control-head">
        <span className="grow">
          {room.name}
          {doctor ? ` · ${doctor}` : ""}
        </span>
        <StatusDot phase={phase} />
        <span>{ROOM_PHASE_LABEL[phase]}</span>
      </div>

      {phase === "in_consult" && (
        <>
          <div className="room-control-body">
            <strong>With {patient ? patient.patient_name.replace(/\s*\([^)]*\)/g, "") : "a patient"}</strong>
            <small>
              {minutesBetween(patient?.called_at ?? room.status_changed_at, now)} min
              {patient ? ` · walk-in · ${formatPaymentLabel(patient.payment_type, patient.medical_aid_scheme)}` : ""}
            </small>
          </div>
          <Button disabled={busy} onClick={() => void finishRoomConsult(room.id)}>
            Finish &amp; send to billing
          </Button>
        </>
      )}

      {phase === "between" && (
        <>
          <div className="room-control-body">
            <strong>Between patients</strong>
            <small>
              {next
                ? `Next in your queue: ${next.name.replace(/\s*\([^)]*\)/g, "")} (${formatClock(next.at)})`
                : "No one is waiting right now."}
            </small>
          </div>
          <button type="button" className="ready-btn" disabled={busy} onClick={() => void setRoomStatus(room.id, "ready")}>
            I&apos;m ready for the next patient
          </button>
          <small>
            Or{" "}
            <button type="button" className="lane-link" onClick={() => void setRoomStatus(room.id, "break")}>
              take a break
            </button>
            . Reception sees &quot;On a break&quot;.
          </small>
        </>
      )}

      {phase === "ready" && (
        <>
          <div className="room-control-body">
            <strong>You are marked ready</strong>
            <small>
              Reception has been told.{" "}
              {next ? `Next in line: ${firstNameOf(next.name)}.` : "No one is waiting yet."}
            </small>
          </div>
          <Button variant="outline" disabled={busy} onClick={() => void setRoomStatus(room.id, "busy")}>
            Not ready yet
          </Button>
        </>
      )}

      {phase === "break" && (
        <>
          <div className="room-control-body">
            <strong>On a break</strong>
            <small>{minutesBetween(room.status_changed_at, now)} min so far</small>
          </div>
          <button type="button" className="ready-btn" disabled={busy} onClick={() => void setRoomStatus(room.id, "ready")}>
            I&apos;m back and ready
          </button>
        </>
      )}

      {phase === "off" && (
        <>
          <div className="room-control-body">
            <strong>Room not in use</strong>
            <small>Open it when you start seeing patients.</small>
          </div>
          <Button disabled={busy} onClick={() => void setRoomStatus(room.id, "busy")}>
            Open my room
          </Button>
        </>
      )}

      {phase !== "off" && (
        <div className="room-control-late">
          <span className="grow">
            {room.running_late_minutes > 0
              ? `Running ${room.running_late_minutes} min late`
              : "Running behind?"}
          </span>
          {RUNNING_LATE_STEP_MINUTES.map((m) => (
            <Button key={m} size="sm" variant="outline" onClick={() => void addRunningLate(room.id, m)}>
              +{m} min
            </Button>
          ))}
          {room.running_late_minutes > 0 && (
            <Button size="sm" variant="ghost" onClick={() => void clearRunningLate(room.id)}>
              On time
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
