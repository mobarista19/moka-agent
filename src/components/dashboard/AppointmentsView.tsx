import { OverflowMenu, StatusBadge } from "@/components/ui";
import {
  type Dashboard,
  formatLocalSast,
  formatZar,
  formatPaymentLabel,
} from "./useDashboard";
export default function AppointmentsView({ model }: { model: Dashboard }) {
  const {
    clinic,
    appointments,
    busyKey,
    updateAppointment,
    sendReminders,
    copyForVericlaim,
    issueReceipt,
    defaultFee,
  } = model;
  return (
    <>
      <p className="info">
        Neutral WhatsApp reminders include only the clinic name and time for
        upcoming confirmed appointments. All times SAST.
      </p>
      {!appointments.length && (
        <p className="empty">No appointments booked yet.</p>
      )}
      {appointments.map((a) => (
        <article key={a.id}>
          <div>
            <div className="line">
              <h3>{formatLocalSast(a.starts_at)}</h3>
              <StatusBadge
                tone={
                  ["confirmed", "completed"].includes(a.status) ? "success" : ""
                }
              >
                {a.status}
              </StatusBadge>
              <StatusBadge>
                {formatPaymentLabel(a.payment_type, a.medical_aid_scheme)}
              </StatusBadge>
              {a.reminder_sent_at && <StatusBadge>Reminded</StatusBadge>}
            </div>
            <p>
              {a.patient_name} · <code>{a.patient_phone_e164}</code> ·{" "}
              {a.service_name ?? "Visit"} · {a.source}
            </p>
          </div>
          <div className="actions">
            {" "}
            {a.status === "confirmed" && !a.reminder_sent_at && (
              <button
                type="button"
                disabled={busyKey === `remind-${a.id}`}
                onClick={() => sendReminders(a.id)}
              >
                Remind
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                copyForVericlaim({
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
              Copy for VeriClaim
            </button>
            <OverflowMenu>
              {" "}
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
      ))}
    </>
  );
}
