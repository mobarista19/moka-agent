"use client";

import { useMemo, useState } from "react";
import { Button, Dialog, Input, SegmentedControl, Select, Textarea, Toggle } from "@/components/ui";
import {
  BROADCAST_DELAY_OPTIONS,
  BROADCAST_REASONS,
  buildBroadcastMessage,
  computeRecipients,
  formatClock,
  firstNameOf,
  shiftIso,
  type BroadcastReason,
} from "@/lib/broadcast/messages";
import { isClinicianRole } from "@/lib/staff/profiles";
import type { Dashboard } from "./useDashboard";

const DELAY_LABEL: Record<number, string> = { 15: "15 min", 30: "30 min", 45: "45 min", 60: "1 hour" };

/** "Message today's patients": who, why, and what they will see on WhatsApp. */
export default function BroadcastDialog({ model }: { model: Dashboard }) {
  const {
    clinic,
    staffProfiles,
    appointments,
    patients,
    walkIns,
    broadcastPreset,
    setActiveModal,
    setError,
    error,
    busyKey,
    sendBroadcast,
  } = model;

  const doctors = staffProfiles.filter((p) => p.isActive && isClinicianRole(p.role));
  const [reason, setReason] = useState<BroadcastReason>(broadcastPreset?.reason ?? "running_late");
  const [doctorId, setDoctorId] = useState<string>(broadcastPreset?.doctorId ?? doctors[0]?.id ?? "");
  const [delay, setDelay] = useState<number>(broadcastPreset?.delayMinutes ?? 30);
  const [ownText, setOwnText] = useState("");
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [shiftTimes, setShiftTimes] = useState(true);
  const [repliesToInbox, setRepliesToInbox] = useState(true);
  // Fixed when the dialog opens so the list does not shuffle while staff read it.
  const [openedAt] = useState(() => new Date());

  const doctor = doctors.find((d) => d.id === doctorId);
  const needsDoctor = reason === "running_late" || reason === "doctor_away";
  const recipients = useMemo(
    () =>
      computeRecipients({
        appointments,
        patients,
        walkIns,
        doctorMemberId: needsDoctor ? doctorId || null : null,
        now: openedAt,
      }),
    [appointments, patients, walkIns, needsDoctor, doctorId, openedAt],
  );
  const chosen = recipients.filter((r) => r.canMessage && !unticked.has(r.appointmentId));
  const first = chosen[0] ?? recipients.find((r) => r.canMessage) ?? null;
  const clinicName = clinic?.name ?? "the practice";
  const doctorName = doctor?.name ?? "";
  const ownMissing = reason === "own" && ownText.trim().length < 3;

  const preview = first
    ? buildBroadcastMessage({
        reason,
        patientName: first.patientName,
        clinicName,
        doctorName,
        delayMinutes: delay,
        startsAt: first.startsAt,
        ownText,
      })
    : null;

  function toggle(id: string, on: boolean) {
    setUnticked((cur) => {
      const next = new Set(cur);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const close = () => {
    setActiveModal(null);
    setError(null);
  };

  async function send() {
    await sendBroadcast({
      reason,
      clinicianMemberId: needsDoctor ? doctorId || null : null,
      delayMinutes: reason === "running_late" ? delay : 0,
      appointmentIds: chosen.map((r) => r.appointmentId),
      shiftTimes: reason === "running_late" && shiftTimes,
      repliesToInbox,
      ownText: reason === "own" ? ownText.trim() : undefined,
    });
  }

  return (
    <Dialog error={error} close={close} wide>
      <div className="broadcast">
        <h2>Message today&apos;s patients</h2>

        <div className="broadcast-cols">
          <div className="stack">
            <div>
              <span className="broadcast-label">What&apos;s happening?</span>
              <div className="chip-row" role="group" aria-label="Reason">
                {BROADCAST_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="chip-btn"
                    aria-pressed={reason === r.id}
                    onClick={() => setReason(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {reason === "own" && (
              <div>
                <label htmlFor="bc-own">Your message</label>
                <Textarea
                  id="bc-own"
                  rows={3}
                  maxLength={300}
                  value={ownText}
                  onChange={(e) => setOwnText(e.target.value)}
                  placeholder="e.g. The practice phones are down. Please WhatsApp us instead."
                />
                <small>Each message starts with &quot;Hi {"{first name}"}, it&apos;s {clinicName.replace(/\s*\(Sandbox\)\s*$/i, "")}.&quot; Never include medical details.</small>
              </div>
            )}

            {needsDoctor && (
              <div className="broadcast-row">
                <div>
                  <label htmlFor="bc-doctor">Which doctor</label>
                  <Select id="bc-doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                    {doctors.length === 0 && <option value="">No doctors on the team</option>}
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                {reason === "running_late" && (
                  <div>
                    <span className="broadcast-label">How late</span>
                    <SegmentedControl
                      label="How late"
                      value={String(delay)}
                      onChange={(v) => setDelay(Number(v))}
                      options={BROADCAST_DELAY_OPTIONS.map((m) => [String(m), DELAY_LABEL[m] ?? `${m} min`] as const)}
                    />
                  </div>
                )}
              </div>
            )}

            <div>
              <span className="broadcast-label">
                Who gets it{needsDoctor && doctor ? ` · ${doctor.name}'s patients not here yet` : " · today's patients not here yet"}
              </span>
              <div className="broadcast-list">
                {recipients.length === 0 && <p className="broadcast-empty">No one else is booked for the rest of today.</p>}
                {recipients.map((r) => (
                  <label key={r.appointmentId} className={r.canMessage ? "" : "is-off"}>
                    <Input
                      type="checkbox"
                      disabled={!r.canMessage}
                      checked={r.canMessage && !unticked.has(r.appointmentId)}
                      onChange={(e) => toggle(r.appointmentId, e.target.checked)}
                    />
                    <span className="broadcast-time">{formatClock(r.startsAt)}</span>
                    <span className="grow">{r.patientName.replace(/\s*\([^)]*\)/g, "")}</span>
                    <small>{r.note}</small>
                  </label>
                ))}
              </div>
              <small>Patients already in the waiting room are left out. Their new time shows on the board instead.</small>
            </div>
          </div>

          <aside className="broadcast-preview" aria-label="Message preview">
            <span className="broadcast-label">
              {first ? `What ${firstNameOf(first.patientName)} will see on WhatsApp` : "WhatsApp preview"}
            </span>
            <div className="broadcast-bubble">
              {preview ?? "Pick at least one patient with WhatsApp to see the message."}
            </div>
            <small>Each patient gets their own name and new time. No medical details are sent.</small>
            {reason === "running_late" && (
              <label className="check">
                <Toggle checked={shiftTimes} onChange={(e) => setShiftTimes(e.target.checked)} />
                Move their times on the schedule by {delay} min
                {first && shiftTimes && (
                  <small>
                    {" "}
                    ({formatClock(first.startsAt)} → {formatClock(shiftIso(first.startsAt, delay))})
                  </small>
                )}
              </label>
            )}
            <label className="check">
              <Toggle checked={repliesToInbox} onChange={(e) => setRepliesToInbox(e.target.checked)} />
              Replies of &quot;2&quot; go to the Inbox to rebook
            </label>
          </aside>
        </div>

        <footer className="broadcast-foot">
          <small className="grow">
            {chosen.length} WhatsApp message{chosen.length === 1 ? "" : "s"} · sent now
            {clinic?.is_sandbox ? " (sandbox: nothing is really sent)" : ""}
          </small>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={chosen.length === 0 || ownMissing || (needsDoctor && !doctorId) || busyKey === "broadcast"}
            onClick={() => void send()}
          >
            Send to {chosen.length} patient{chosen.length === 1 ? "" : "s"}
          </Button>
        </footer>
      </div>
    </Dialog>
  );
}
