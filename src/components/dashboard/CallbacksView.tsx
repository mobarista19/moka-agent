import { OverflowMenu, StatusBadge } from "@/components/ui";
import {
  type Dashboard,
  formatLocalSast,
  formatPaymentLabel,
} from "./useDashboard";
export default function CallbacksView({ model }: { model: Dashboard }) {
  const { callbacks, updateCallback, sendWhatsAppFollowup, copyForVericlaim } =
    model;
  return (
    <>
      {callbacks.length === 0 ? (
        <p className="empty">
          No callback requests yet. Run a test in the simulator to create one.
        </p>
      ) : (
        callbacks.map((cb) => {
          const claim = cb.status === "new" || cb.status === "escalated";
          return (
            <article key={cb.id}>
              <div>
                <div className="line">
                  <h3>{cb.caller_name ?? "Unnamed Caller"}</h3>
                  <code>{cb.caller_phone_e164}</code>
                  <StatusBadge
                    tone={cb.status === "confirmed_visit" ? "success" : ""}
                  >
                    {cb.status.replaceAll("_", " ")}
                  </StatusBadge>
                  <StatusBadge>
                    {formatPaymentLabel(cb.payment_type, cb.medical_aid_scheme)}
                  </StatusBadge>
                  {cb.urgency_flag === "medication_staff_only" && (
                    <StatusBadge tone="warning">
                      Medication — Staff Only
                    </StatusBadge>
                  )}
                  {cb.status === "escalated" && (
                    <StatusBadge tone="danger">SLA Overdue</StatusBadge>
                  )}
                  {cb.is_after_hours && <StatusBadge>After Hours</StatusBadge>}
                </div>
                <p>
                  {cb.request_type.replaceAll("_", " ")} ·{" "}
                  {cb.preferred_window ?? "Any time"} · {cb.preferred_language}{" "}
                  · {cb.source} · Due {formatLocalSast(cb.response_due_at)} SAST
                </p>
              </div>
              <div className="actions">
                {claim ? (
                  <button
                    type="button"
                    onClick={() =>
                      updateCallback(cb.id, { claim: true, status: "claimed" })
                    }
                  >
                    Claim
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      updateCallback(cb.id, { status: "contacted" })
                    }
                  >
                    Contacted
                  </button>
                )}{" "}
                <button
                  type="button"
                  onClick={() =>
                    copyForVericlaim({
                      patientName: cb.caller_name ?? "Unnamed Caller",
                      phoneE164: cb.caller_phone_e164,
                      paymentType: cb.payment_type,
                      medicalAidScheme: cb.medical_aid_scheme,
                      visitLabel: `Callback — ${cb.request_type.replace(/_/g, " ")}`,
                      slotLabelSast: cb.preferred_window,
                      source: cb.source,
                    })
                  }
                >
                  Copy for VeriClaim
                </button>
                <OverflowMenu>
                  {claim && (
                    <button
                      type="button"
                      onClick={() =>
                        updateCallback(cb.id, { status: "contacted" })
                      }
                    >
                      Contacted
                    </button>
                  )}{" "}
                  <button
                    type="button"
                    onClick={() =>
                      updateCallback(cb.id, { status: "confirmed_visit" })
                    }
                  >
                    Confirmed Visit
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWhatsAppFollowup(cb.id)}
                  >
                    Neutral WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCallback(cb.id, { status: "closed" })}
                  >
                    Close
                  </button>
                </OverflowMenu>
              </div>
            </article>
          );
        })
      )}
    </>
  );
}
