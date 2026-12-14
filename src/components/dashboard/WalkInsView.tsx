import {
  Input,
  Select,
  Button,
  PaymentPicker,
  Dialog,
  OverflowMenu,
  StatusBadge,
} from "@/components/ui";
import {
  type Dashboard,
  PRIORITY_LABELS,
  formatLocalSast,
  formatZar,
  formatPaymentLabel,
  type WalkInPriority,
} from "./useDashboard";
export default function WalkInsView({ model }: { model: Dashboard }) {
  const {
    modal,
    setModal,
    walkIns,
    error,
    setError,
    busyKey,
    wiName,
    setWiName,
    wiPhone,
    setWiPhone,
    wiPay,
    setWiPay,
    wiScheme,
    setWiScheme,
    wiPriority,
    setWiPriority,
    copyForVericlaim,
    issueReceipt,
    submitWalkIn,
    updateWalkIn,
    defaultFee,
  } = model;
  return (
    <>
      {modal && (
        <Dialog
          error={error}
          close={() => {
            setModal(false);
            setError(null);
          }}
        >
          {" "}
          <form onSubmit={submitWalkIn}>
            <h2>Quick Walk-In Check-In</h2>
            <div>
              <label htmlFor="wi-name">Name</label>
              <Input
                id="wi-name"
                required
                type="text"
                value={wiName}
                onChange={(e) => setWiName(e.target.value)}
                placeholder="e.g. Thandi Mokoena"
              />
            </div>
            <div>
              <label htmlFor="wi-phone">Phone (international format)</label>
              <Input
                id="wi-phone"
                required
                type="tel"
                value={wiPhone}
                onChange={(e) => setWiPhone(e.target.value)}
                placeholder="+27821234567"
              />
            </div>
            <PaymentPicker
              idPrefix="wi"
              type={wiPay}
              scheme={wiScheme}
              onType={setWiPay}
              onScheme={setWiScheme}
            />
            <div>
              <label htmlFor="wi-priority">Priority</label>
              <Select
                id="wi-priority"
                value={wiPriority}
                onChange={(e) =>
                  setWiPriority(e.target.value as WalkInPriority)
                }
              >
                <option value="standard">Standard</option>
                <option value="priority_child_elderly">Child or Elderly</option>
                <option value="urgent_triage">Urgent Triage</option>
              </Select>
            </div>
            <Button type="submit">Check In</Button>
          </form>
        </Dialog>
      )}
      {!walkIns.length && (
        <p className="empty">
          No walk-ins yet. Check in a patient to start the queue.
        </p>
      )}
      {walkIns.map((w) => (
        <article
          key={w.id}
          className={["done", "left"].includes(w.status) ? "opacity-60" : ""}
        >
          <div>
            <div className="line">
              <h3>{w.patient_name}</h3>
              <code>{w.patient_phone_e164}</code>
              <StatusBadge
                tone={
                  w.status === "waiting"
                    ? "warning"
                    : w.status === "done"
                      ? "success"
                      : ""
                }
              >
                {w.status.replace("_", " ")}
              </StatusBadge>
              <StatusBadge
                tone={w.priority === "urgent_triage" ? "danger" : ""}
              >
                {PRIORITY_LABELS[w.priority]}
              </StatusBadge>
              <StatusBadge>
                {formatPaymentLabel(w.payment_type, w.medical_aid_scheme)}
              </StatusBadge>
            </div>
            <p>Checked in {formatLocalSast(w.checked_in_at)} SAST</p>
          </div>
          <div className="actions">
            {" "}
            {w.status === "waiting" && (
              <button
                type="button"
                onClick={() => updateWalkIn(w.id, "in_consult")}
              >
                Start Consult
              </button>
            )}
            <OverflowMenu>
              {" "}
              {(w.status === "waiting" || w.status === "in_consult") && (
                <>
                  <button
                    type="button"
                    onClick={() => updateWalkIn(w.id, "done")}
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => updateWalkIn(w.id, "left")}
                  >
                    Left
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  copyForVericlaim({
                    patientName: w.patient_name,
                    phoneE164: w.patient_phone_e164,
                    paymentType: w.payment_type,
                    medicalAidScheme: w.medical_aid_scheme,
                    visitLabel: `Walk-in (${PRIORITY_LABELS[w.priority]})`,
                    slotLabelSast: formatLocalSast(w.checked_in_at),
                    source: "walk_in",
                  })
                }
              >
                Copy for VeriClaim
              </button>
              <button
                type="button"
                disabled={busyKey === `receipt-walk-${w.id}`}
                onClick={() =>
                  issueReceipt({
                    key: `receipt-walk-${w.id}`,
                    patientName: w.patient_name,
                    phone: w.patient_phone_e164,
                    walkInId: w.id,
                  })
                }
              >
                Issue Cash Receipt ({formatZar(defaultFee)})
              </button>
            </OverflowMenu>
          </div>
        </article>
      ))}
    </>
  );
}
