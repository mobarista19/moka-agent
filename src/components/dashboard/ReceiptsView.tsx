import { Input, Select, Button, Dialog, StatusBadge } from "@/components/ui";
import {
  type Dashboard,
  RECEIPT_METHODS,
  formatLocalSast,
  formatZar,
  type ReceiptPaymentMethod,
} from "./useDashboard";
export default function ReceiptsView({ model }: { model: Dashboard }) {
  const {
    modal,
    setModal,
    receipts,
    error,
    setError,
    busyKey,
    rcName,
    setRcName,
    rcPhone,
    setRcPhone,
    rcDescription,
    setRcDescription,
    rcAmount,
    setRcAmount,
    rcMethod,
    setRcMethod,
    submitReceiptForm,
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
          <form onSubmit={submitReceiptForm}>
            <h2>Cash / Card / SnapScan Receipt</h2>
            <div>
              <label htmlFor="rc-name">Patient name</label>
              <Input
                id="rc-name"
                required
                value={rcName}
                onChange={(e) => setRcName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="rc-phone">Phone (optional)</label>
              <Input
                id="rc-phone"
                type="tel"
                value={rcPhone}
                onChange={(e) => setRcPhone(e.target.value)}
                placeholder="+27821234567"
              />
            </div>
            <div>
              <label htmlFor="rc-desc">Description</label>
              <Input
                id="rc-desc"
                value={rcDescription}
                onChange={(e) => setRcDescription(e.target.value)}
              />
            </div>
            <div>
              <div>
                <label htmlFor="rc-amount">Amount (ZAR)</label>
                <Input
                  id="rc-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={rcAmount ?? String(defaultFee)}
                  onChange={(e) => setRcAmount(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="rc-method">Method</label>
                <Select
                  id="rc-method"
                  value={rcMethod}
                  onChange={(e) =>
                    setRcMethod(e.target.value as ReceiptPaymentMethod)
                  }
                >
                  {RECEIPT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <Button type="submit" disabled={busyKey === "receipt-form"}>
              Issue Receipt
            </Button>
          </form>
        </Dialog>
      )}
      {!receipts.length && <p className="empty">No receipts issued yet.</p>}
      {receipts.map((r) => (
        <article key={r.id}>
          <div>
            <code>{r.receipt_number}</code> · <strong>{r.patient_name}</strong>
            <p>
              {r.description} · {formatLocalSast(r.issued_at)} SAST
            </p>
          </div>
          <div className="line">
            <StatusBadge tone="success">{r.payment_method}</StatusBadge>
            <strong className="text-right min-w-24">
              {formatZar(r.amount_zar)}
            </strong>
          </div>
        </article>
      ))}
    </>
  );
}
