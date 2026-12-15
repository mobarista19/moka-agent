"use client";

import { useEffect, useState } from "react";
import { Button, OverflowMenu, StatusBadge, TrafficDot } from "@/components/ui";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import { formatFollowUpWeeks } from "@/lib/clinical/follow-up";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { isClinicianRole } from "@/lib/staff/profiles";
import { formatSastLabel } from "@/lib/timezone";
import DischargePanel from "./DischargePanel";
import RoomControl from "./RoomControl";
import { RoomCards } from "./RoomCards";
import {
  type AppointmentWithService,
  type Dashboard,
  formatLocalSast,
  formatZar,
} from "./useDashboard";

const SAST = "Africa/Johannesburg";

/** Hour of day (0–23) in SAST, or null when the date is invalid. */
function sastHour(date: Date): number | null {
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return Number.isFinite(hour) ? hour % 24 : null;
}

function greetingFor(date: Date): string {
  const hour = sastHour(date);
  if (hour === null) return "Good day";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function formatTimeSast(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function sastDateKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SAST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function minutesAgoLabel(iso: string, now: number): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(mins)) return "";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ago`;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export default function HomeView({ model }: { model: Dashboard }) {
  const {
    clinic,
    role,
    setTab,
    callbacks,
    checkoutHandoffs,
    walkIns,
    appointments,
    busyKey,
    pmsEnabled,
    pmsLabel,
    copyForPms,
    issueReceipt,
    updateCallback,
    updateWalkIn,
    confirmWalkInId,
    updateAppointment,
    sendWhatsAppFollowup,
    openPatientInTab,
    patients,
  } = model;

  const [greeting, setGreeting] = useState("Good day");
  const [now, setNow] = useState(() => Date.now());
  const [dischargeId, setDischargeId] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => {
      setGreeting(greetingFor(new Date()));
      setNow(Date.now());
    };
    tick();
    const id = window.setInterval(tick, 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const clinicName = clinic?.name.replace(/\s*\(Sandbox\)\s*$/i, "").trim();
  const clinician = isClinicianRole(role);
  const todayKey = sastDateKey(new Date(now).toISOString());

  // ---- lanes ---------------------------------------------------------------
  const waitingWalkIns = walkIns
    .filter((w) => w.status === "waiting")
    .sort((a, b) => {
      if ((a.priority === "urgent_triage") !== (b.priority === "urgent_triage"))
        return a.priority === "urgent_triage" ? -1 : 1;
      return Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at);
    });
  // Patients in a room show on that room's card; only unassigned ones need their own card.
  const roomPatientIds = new Set(
    model.rooms.flatMap((r) => (r.current_walk_in_id ? [r.current_walk_in_id] : [])),
  );
  const inConsult = walkIns
    .filter((w) => w.status === "in_consult")
    .sort((a, b) => Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at));
  const unassignedInConsult = inConsult.filter((w) => !roomPatientIds.has(w.id));
  // A booked patient who has since been checked in as a walk-in is already on the board.
  const activePhones = new Set(
    walkIns
      .filter((w) => w.status === "waiting" || w.status === "in_consult")
      .map((w) => w.patient_phone_e164),
  );
  const bookedToday = appointments
    .filter(
      (a) =>
        a.status === "confirmed" &&
        sastDateKey(a.starts_at) === todayKey &&
        !activePhones.has(a.patient_phone_e164),
    )
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const arrivedCount = waitingWalkIns.length + bookedToday.length;

  const readyCards = checkoutHandoffs
    .filter((h) => h.status === "ready")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const dischargedToday = checkoutHandoffs.filter(
    (h) => h.status === "completed" && sastDateKey(h.completedAt) === todayKey,
  ).length;
  const dischargeCard = readyCards.find((c) => c.id === dischargeId) ?? null;

  const openCallbacks = callbacks
    .filter(
      (c) =>
        c.status === "new" || c.status === "claimed" || c.status === "escalated",
    )
    .sort((a, b) => {
      const rank = (s: string) => (s === "escalated" ? 0 : s === "new" ? 1 : 2);
      const byRank = rank(a.status) - rank(b.status);
      if (byRank !== 0) return byRank;
      const dueA = a.response_due_at ? Date.parse(a.response_due_at) : Infinity;
      const dueB = b.response_due_at ? Date.parse(b.response_due_at) : Infinity;
      return dueA - dueB;
    });
  const topCallback = openCallbacks[0] ?? null;
  const escalatedCount = openCallbacks.filter((c) => c.status === "escalated").length;

  const openScripts = (patientId: string | null | undefined, phone: string) => {
    const patient =
      (patientId ? patients.find((p) => p.id === patientId) : undefined) ??
      patients.find((p) => p.phone_e164 === phone);
    if (patient) openPatientInTab(patient, "scripts");
    else setTab("scripts");
  };

  const subtitle = [
    plural(arrivedCount + inConsult.length, "patient") + " in the practice",
    `${readyCards.length} ready to leave`,
    escalatedCount > 0 ? `${plural(escalatedCount, "callback")} overdue` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const appointmentCard = (a: AppointmentWithService) => (
    <article key={`ap-${a.id}`} className="lane-card is-booked">
      <div className="lane-card-head">
        <strong>{a.patient_name}</strong>
        <small>booked {formatTimeSast(a.starts_at)}</small>
      </div>
      <div className="lane-chips">
        <StatusBadge>
          {a.source === "voice_ai" || a.source === "whatsapp" ? "Booked by Moka" : "Booked"}
        </StatusBadge>
        <StatusBadge>{a.service_name ?? "Visit"}</StatusBadge>
        <StatusBadge>{formatPaymentLabel(a.payment_type, a.medical_aid_scheme)}</StatusBadge>
      </div>
      <div className="actions">
        <span className="grow">
          <small>Not arrived yet</small>
        </span>
        <OverflowMenu>
          <button type="button" onClick={() => void updateAppointment(a.id, "completed")}>
            Completed
          </button>
          <button type="button" onClick={() => void updateAppointment(a.id, "no_show")}>
            No-show
          </button>
          {pmsEnabled && (
            <button
              type="button"
              onClick={() =>
                void copyForPms({
                  patientName: a.patient_name,
                  phoneE164: a.patient_phone_e164,
                  paymentType: a.payment_type,
                  medicalAidScheme: a.medical_aid_scheme,
                  visitLabel: a.service_name ?? "Visit",
                  slotLabelSast: formatLocalSast(a.starts_at),
                  source: a.source,
                })
              }
            >
              {`Copy for ${pmsLabel}`}
            </button>
          )}
          <button
            type="button"
            disabled={busyKey === `receipt-appt-${a.id}`}
            onClick={() =>
              void issueReceipt({
                key: `receipt-appt-${a.id}`,
                patientName: a.patient_name,
                phone: a.patient_phone_e164,
                appointmentId: a.id,
              })
            }
          >
            Issue Receipt
          </button>
          {clinician && a.source !== "voice_ai" && (
            <button type="button" onClick={() => openScripts(a.patient_id, a.patient_phone_e164)}>
              Script / Cert
            </button>
          )}
        </OverflowMenu>
      </div>
    </article>
  );

  const walkInCard = (w: (typeof walkIns)[number], lane: "arrived" | "consult") => (
    <article key={`wi-${w.id}`} className="lane-card">
      <div className="lane-card-head">
        <strong>{w.patient_name}</strong>
        <small>
          {lane === "arrived"
            ? `waiting ${minutesAgoLabel(w.checked_in_at, now).replace(" ago", "")}`
            : `in consult ${minutesAgoLabel(w.called_at ?? w.checked_in_at, now).replace(" ago", "")}`}
        </small>
      </div>
      <div className="lane-chips">
        <StatusBadge>Walk-in</StatusBadge>
        {w.source === "self_checkin" && <StatusBadge tone="success">Self check-in</StatusBadge>}
        {lane === "arrived" && w.source === "self_checkin" && !w.id_checked_at && (
          <StatusBadge tone="warning">ID not yet checked</StatusBadge>
        )}
        <StatusBadge>{formatPaymentLabel(w.payment_type, w.medical_aid_scheme)}</StatusBadge>
        {w.priority === "urgent_triage" && <StatusBadge tone="danger">Urgent</StatusBadge>}
        {w.priority === "priority_child_elderly" && <StatusBadge tone="warning">Priority</StatusBadge>}
      </div>
      <div className="actions">
        {lane === "arrived" && w.source === "self_checkin" && !w.id_checked_at && (
          <Button variant="outline" onClick={() => void confirmWalkInId(w.id)}>
            Confirm ID
          </Button>
        )}
        {lane === "arrived" ? (
          <Button variant="outline" onClick={() => void updateWalkIn(w.id, "in_consult")}>
            Start consult
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void updateWalkIn(w.id, "done")}>
            Done
          </Button>
        )}
        <OverflowMenu>
          <button type="button" onClick={() => void updateWalkIn(w.id, "left")}>
            Left
          </button>
          {clinician && (
            <button type="button" onClick={() => openScripts(w.patient_id, w.patient_phone_e164)}>
              Script / Cert
            </button>
          )}
        </OverflowMenu>
      </div>
    </article>
  );

  return (
    <div>
      {clinician && <RoomControl model={model} />}
      <header>
        <h1 className="editorial-greeting">
          {greeting}
          {clinicName ? (
            <>
              , <em>{clinicName}</em>
            </>
          ) : null}
          .
        </h1>
        <p className="home-sub">{subtitle}</p>
      </header>

      {topCallback && (
        <section className="needs-you" aria-label="Needs you">
          <TrafficDot tone="red" size="sm" />
          <strong>Needs you</strong>
          <span className="grow">
            {topCallback.caller_name ?? "Unnamed Caller"} ·{" "}
            {topCallback.request_type.replaceAll("_", " ")} · due{" "}
            {formatTimeSast(topCallback.response_due_at)} SAST
            {topCallback.status === "escalated" && " · SLA overdue"}
            {topCallback.is_after_hours && " · after hours"}
            {openCallbacks.length > 1 && (
              <small> +{openCallbacks.length - 1} more</small>
            )}
          </span>
          <div className="actions">
            {topCallback.status === "new" || topCallback.status === "escalated" ? (
              <button
                type="button"
                onClick={() =>
                  void updateCallback(topCallback.id, { claim: true, status: "claimed" })
                }
              >
                Claim
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void updateCallback(topCallback.id, { status: "contacted" })}
              >
                Contacted
              </button>
            )}
            {topCallback.source !== "voice_ai" &&
              topCallback.urgency_flag !== "medication_staff_only" && (
                <button type="button" onClick={() => void sendWhatsAppFollowup(topCallback.id)}>
                  WhatsApp
                </button>
              )}
            <button type="button" className="lane-link" onClick={() => setTab("inbox")}>
              Open inbox
            </button>
          </div>
        </section>
      )}

      <div className="board">
        <section className="lane" aria-label="Arrived">
          <div className="lane-head">
            <span className="lane-num">1</span>
            <h2>Arrived</h2>
            <small className="lane-count">{arrivedCount}</small>
          </div>
          <p className="lane-hint">
            Checked in or booked for today. Start the consult when a doctor is free.
          </p>
          {arrivedCount === 0 && <p className="lane-empty">No one is waiting.</p>}
          {waitingWalkIns.map((w) => walkInCard(w, "arrived"))}
          {bookedToday.map(appointmentCard)}
        </section>

        <section className="lane" aria-label="With the doctor">
          <div className="lane-head">
            <span className="lane-num">2</span>
            <h2>With the doctor</h2>
            <small className="lane-count">{inConsult.length}</small>
          </div>
          <p className="lane-hint">
            One card per room. When a doctor is ready, send the next patient in.
          </p>
          {inConsult.length === 0 && model.rooms.length === 0 && (
            <p className="lane-empty">No one is in consult.</p>
          )}
          <RoomCards model={model} />
          {unassignedInConsult.map((w) => walkInCard(w, "consult"))}
        </section>

        <section className="lane" aria-label="Billing and discharge">
          <div className="lane-head">
            <span className="lane-num is-aqua">3</span>
            <h2>Billing &amp; discharge</h2>
            <small className="lane-count">{readyCards.length}</small>
          </div>
          <p className="lane-hint">
            Hand over papers, book the follow-up, bill, then discharge.
          </p>
          {readyCards.length === 0 && (
            <p className="lane-empty">
              No one is waiting here. Cards appear as soon as the doctor sends a patient through.
            </p>
          )}
          {readyCards.map((card) => (
            <BillingCard
              key={card.id}
              card={card}
              model={model}
              now={now}
              onDischarge={() => setDischargeId(card.id)}
            />
          ))}
          <button type="button" className="lane-link" onClick={() => setTab("today")}>
            {dischargedToday} discharged today
          </button>
        </section>
      </div>

      {dischargeCard && (
        <DischargePanel
          key={dischargeCard.id}
          card={dischargeCard}
          model={model}
          onClose={() => setDischargeId(null)}
        />
      )}
    </div>
  );
}

/** One patient the doctor has sent through: a compact checklist and one way forward. */
function BillingCard({
  card,
  model,
  now,
  onDischarge,
}: {
  card: CheckoutHandoffCard;
  model: Dashboard;
  now: number;
  onDischarge: () => void;
}) {
  const { defaultFee } = model;
  const hasFollowUp = Boolean(card.followUpWeeks || card.followUpReminder);
  const followUpStartsAt =
    card.followUpAppointmentId && card.followUpStartsAt ? card.followUpStartsAt : null;
  const amount = card.amountZar ?? defaultFee;

  return (
    <article className="lane-card" aria-label={`Billing and discharge for ${card.patientName}`}>
      <div className="lane-card-head">
        <strong>{card.patientName}</strong>
        <small>sent {minutesAgoLabel(card.createdAt, now)}</small>
      </div>
      <div className="lane-chips">
        <StatusBadge>{card.clinicianName}</StatusBadge>
        <StatusBadge>{formatPaymentLabel(card.paymentType, card.medicalAidScheme)}</StatusBadge>
      </div>
      <div className="lane-checks">
        {card.sickNoteStatus !== "none" && (
          <div>
            <TrafficDot tone="green" size="sm" />
            <span className="grow">
              {card.sickNoteStatus === "printed" ? "Sick note printed" : "Sick note signed"}
            </span>
          </div>
        )}
        {card.scriptStatus !== "none" && (
          <div>
            <TrafficDot
              tone={card.scriptStatus === "printed_wet_sign" ? "green" : "yellow"}
              size="sm"
            />
            <span className="grow">
              {card.scriptStatus === "printed_wet_sign" ? "Script printed" : "Script ready to sign"}
            </span>
          </div>
        )}
        {hasFollowUp && (
          <div>
            <TrafficDot tone={followUpStartsAt ? "green" : "yellow"} size="sm" />
            <span className="grow">
              {followUpStartsAt
                ? `Follow-up ${formatSastLabel(new Date(followUpStartsAt))}`
                : card.followUpWeeks
                  ? `Follow-up in ${formatFollowUpWeeks(card.followUpWeeks)}, not booked`
                  : "Follow-up not booked"}
            </span>
          </div>
        )}
        <div>
          <TrafficDot tone="aqua" size="sm" />
          <span className="grow">Amount {formatZar(amount)}</span>
        </div>
      </div>
      <Button onClick={onDischarge}>Discharge →</Button>
    </article>
  );
}
