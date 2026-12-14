"use client";
import { OverflowMenu, StatusBadge, TrafficDot } from "@/components/ui";
import {
  type AppointmentWithService,
  type Dashboard,
  formatLocalSast,
  formatPaymentLabel,
  formatZar,
} from "./useDashboard";

const SAST_TIME = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatSastTime(iso: string): string {
  try {
    return SAST_TIME.format(new Date(iso));
  } catch {
    return iso;
  }
}

function toneFor(status: AppointmentWithService["status"]) {
  if (status === "confirmed" || status === "completed") return "green";
  if (status === "cancelled" || status === "no_show") return "red";
  return "yellow";
}

function statusLabel(status: string): string {
  return status.replace("_", "-");
}

export default function ScheduleView({ model }: { model: Dashboard }) {
  const {
    appointments,
    busyKey,
    updateAppointment,
    sendReminders,
    issueReceipt,
    defaultFee,
    pmsEnabled,
    pmsLabel,
    copyForPms,
  } = model;

  const now = Date.now();
  const byStart = (a: AppointmentWithService, b: AppointmentWithService) =>
    Date.parse(a.starts_at) - Date.parse(b.starts_at);
  const upcoming = appointments
    .filter((a) => Date.parse(a.ends_at) >= now)
    .sort(byStart);
  const past = appointments
    .filter((a) => Date.parse(a.ends_at) < now)
    .sort((a, b) => byStart(b, a));

  const renderRow = (a: AppointmentWithService) => (
    <article key={a.id} className="op-row">
      <TrafficDot tone={toneFor(a.status)} title={statusLabel(a.status)} />
      <span className="op-time">{formatSastTime(a.starts_at)}</span>
      <div className="grow">
        <div className="line">
          <strong>{a.patient_name}</strong>
          <code>{a.patient_phone_e164}</code>
        </div>
        <small>
          {formatLocalSast(a.starts_at)} SAST · {a.service_name ?? "Visit"} ·{" "}
          {a.source.replace("_", " ")}
        </small>
      </div>
      <div className="line">
        <StatusBadge
          tone={
            a.status === "confirmed" || a.status === "completed"
              ? "success"
              : a.status === "cancelled" || a.status === "no_show"
                ? "danger"
                : "warning"
          }
        >
          {statusLabel(a.status)}
        </StatusBadge>
        <StatusBadge>
          {formatPaymentLabel(a.payment_type, a.medical_aid_scheme)}
        </StatusBadge>
        {a.reminder_sent_at ? (
          <StatusBadge tone="success">Reminded</StatusBadge>
        ) : (
          a.status === "confirmed" && <StatusBadge>Reminder pending</StatusBadge>
        )}
      </div>
      <div className="actions">
        {a.status === "confirmed" && !a.reminder_sent_at && (
          <button
            type="button"
            disabled={busyKey === `remind-${a.id}`}
            onClick={() => sendReminders(a.id)}
          >
            Remind
          </button>
        )}
        {pmsEnabled && (
          <button
            type="button"
            onClick={() =>
              copyForPms({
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
            Copy for {pmsLabel}
          </button>
        )}
        <OverflowMenu>
          <button
            type="button"
            disabled={busyKey === `receipt-appt-${a.id}`}
            onClick={() =>
              issueReceipt({
                key: `receipt-appt-${a.id}`,
                patientName: a.patient_name,
                phone: a.patient_phone_e164,
                appointmentId: a.id,
              })
            }
          >
            Issue Cash Receipt ({formatZar(defaultFee)})
          </button>
          <button
            type="button"
            onClick={() => updateAppointment(a.id, "completed")}
          >
            Completed
          </button>
          <button
            type="button"
            onClick={() => updateAppointment(a.id, "no_show")}
          >
            No-show
          </button>
          <button
            type="button"
            onClick={() => updateAppointment(a.id, "cancelled")}
          >
            Cancel (frees slot)
          </button>
        </OverflowMenu>
      </div>
    </article>
  );

  return (
    <>
      <p className="info">
        Text-only WhatsApp reminders (clinic name &amp; time only — no WhatsApp
        voice notes and zero clinical details). All times SAST.
      </p>
      {!appointments.length && (
        <p className="empty">No appointments booked yet.</p>
      )}
      {upcoming.length > 0 && (
        <>
          <div className="tl-group-header">Upcoming · {upcoming.length}</div>
          {upcoming.map(renderRow)}
        </>
      )}
      {past.length > 0 && (
        <>
          <div className="tl-group-header">Past · {past.length}</div>
          {past.map(renderRow)}
        </>
      )}
    </>
  );
}
