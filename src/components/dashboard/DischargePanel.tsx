"use client";

import { useEffect, useRef, useState } from "react";
import { IconCheck } from "@/components/icons";
import { Button, SegmentedControl, StatusBadge, TrafficDot } from "@/components/ui";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import { formatFollowUpWeeks, formatIsoDateShort } from "@/lib/clinical/follow-up";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { formatSastLabel } from "@/lib/timezone";
import FollowUpBooker from "./FollowUpBooker";
import { type Dashboard, formatLocalSast, formatZar } from "./useDashboard";

type PaidBy = "cash" | "card" | "eft" | "medical_aid";

const PAID_BY_OPTIONS = [
  ["cash", "Cash"],
  ["card", "Card"],
  ["eft", "EFT"],
  ["medical_aid", "Medical aid"],
] as const satisfies readonly (readonly [PaidBy, string])[];

const PAID_BY_LABEL: Record<PaidBy, string> = {
  cash: "Cash",
  card: "Card",
  eft: "EFT",
  medical_aid: "Medical aid",
};

/** Patient email from the card, or the patient directory, once either carries one. */
function emailOnFile(card: CheckoutHandoffCard, model: Dashboard): string | null {
  const fromCard = (card as CheckoutHandoffCard & { patientEmail?: string | null }).patientEmail;
  if (fromCard?.trim()) return fromCard.trim();
  const patient =
    model.patients.find((p) => card.patientId && p.id === card.patientId) ??
    model.patients.find((p) => p.phone_e164 === card.patientPhoneE164);
  const fromPatient = (patient as (typeof patient & { email?: string | null }) | undefined)?.email;
  return fromPatient?.trim() || null;
}

export default function DischargePanel({
  card,
  model,
  onClose,
}: {
  card: CheckoutHandoffCard;
  model: Dashboard;
  onClose: () => void;
}) {
  const {
    defaultFee,
    pmsEnabled,
    pmsLabel,
    copyForPms,
    issueReceipt,
    completeCheckoutHandoff,
    invoiceSenderEnabled,
    sendInvoice,
  } = model;

  const closeRef = useRef<HTMLButtonElement>(null);
  const email = emailOnFile(card, model);
  const hasPhone = /^\+\d{9,15}$/.test(card.patientPhoneE164.trim());
  const canWhatsApp = invoiceSenderEnabled && hasPhone;
  const canEmail = invoiceSenderEnabled && Boolean(email);

  const [paidBy, setPaidBy] = useState<PaidBy>(
    card.paymentType === "medical_aid" ? "medical_aid" : "cash",
  );
  const [sendWhatsApp, setSendWhatsApp] = useState(canWhatsApp);
  const [sendEmail, setSendEmail] = useState(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const firstName = card.patientName.trim().split(/\s+/)[0] || card.patientName;
  const amount = card.amountZar ?? defaultFee;
  const hasFollowUp = Boolean(card.followUpWeeks || card.followUpReminder);
  const followUpStartsAt =
    card.followUpAppointmentId && card.followUpStartsAt ? card.followUpStartsAt : null;
  const followUpNote = followUpStartsAt
    ? `Follow-up booked ${formatSastLabel(new Date(followUpStartsAt))}`
    : card.followUpWeeks
      ? `Follow-up in ${formatFollowUpWeeks(card.followUpWeeks)}${card.followUpReminder ? ` (${card.followUpReminder})` : ""}`
      : card.followUpReminder;
  const billLine = [
    "Consultation",
    card.tariffCode ? `tariff ${card.tariffCode}` : null,
    card.icd10Code ? `ICD-10 ${card.icd10Code}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const papersDone = card.scriptStatus !== "ready_wet_sign";
  const followUpDone = !hasFollowUp || Boolean(followUpStartsAt);
  const channels = [sendWhatsApp ? "WhatsApps" : null, sendEmail && email ? "emails" : null].filter(
    (c): c is string => c !== null,
  );

  const summary = [
    followUpStartsAt ? `Follow-up ${formatSastLabel(new Date(followUpStartsAt))}` : null,
    channels.length > 0
      ? `${channels.join(" and ")} the invoice${paidBy === "cash" ? " + receipt" : ""}`
      : "No invoice will be sent",
  ]
    .filter(Boolean)
    .join(" · ");

  async function discharge() {
    setWorking(true);
    const base = {
      key: `invoice-handoff-${card.id}`,
      patientName: card.patientName,
      patientPhoneE164: card.patientPhoneE164,
      amountZar: amount,
      paymentMethod: PAID_BY_LABEL[paidBy],
      tariffCode: card.tariffCode,
    };
    let ok = true;
    if (sendWhatsApp) ok = await sendInvoice({ ...base, channel: "whatsapp" });
    if (ok && sendEmail && email) {
      ok = await sendInvoice({ ...base, patientEmail: email, channel: "email" });
    }
    if (ok && paidBy === "cash" && channels.length > 0) {
      await issueReceipt({
        key: `receipt-handoff-${card.id}`,
        patientName: card.patientName,
        phone: card.patientPhoneE164,
        amountZar: amount,
      });
    }
    if (ok && (await completeCheckoutHandoff(card.id))) {
      onClose();
      return;
    }
    setWorking(false);
  }

  return (
    <>
      <div className="discharge-scrim" onClick={onClose} aria-hidden="true" />
      <aside className="discharge-panel" aria-label={`Discharge ${card.patientName}`}>
        <header className="discharge-head">
          <div className="line">
            <p className="eyebrow">Billing &amp; discharge</p>
            <button
              ref={closeRef}
              type="button"
              className="focus-ring"
              aria-label="Close"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
          <h1 className="discharge-name">{card.patientName}</h1>
          <div className="discharge-meta">
            <span>Seen by {card.clinicianName}</span>
            <span>{formatPaymentLabel(card.paymentType, card.medicalAidScheme)}</span>
            <span>{card.patientPhoneE164}</span>
          </div>
          <ol className="discharge-steps">
            <li className={papersDone ? "is-done" : ""}>
              <strong>1</strong> Papers {papersDone && <IconCheck size={12} />}
            </li>
            <li className={followUpDone ? "is-done" : ""}>
              <strong>2</strong> Follow-up {followUpDone && <IconCheck size={12} />}
            </li>
            <li>
              <strong>3</strong> Bill &amp; send
            </li>
          </ol>
        </header>

        <div className="discharge-body">
          <section className="discharge-step" aria-label="Hand over papers">
            <h2>1 · Hand over papers</h2>
            {card.sickNoteStatus === "none" && card.scriptStatus === "none" && (
              <p>No sick note or script to hand over.</p>
            )}
            {card.sickNoteStatus !== "none" && (
              <div className="line">
                <TrafficDot tone="green" size="sm" />
                <span className="grow">
                  Sick note
                  {card.sickNoteDates ? ` · ${card.sickNoteDates}` : ""}{" "}
                  <small>
                    · {card.sickNoteStatus === "printed" ? "printed" : "signed, ready to print"}
                  </small>
                </span>
              </div>
            )}
            {card.scriptStatus !== "none" && (
              <div className="line">
                <TrafficDot
                  tone={card.scriptStatus === "printed_wet_sign" ? "green" : "yellow"}
                  size="sm"
                />
                <span className="grow">
                  Script{card.scriptSummary ? ` · ${card.scriptSummary}` : ""}{" "}
                  <small>
                    ·{" "}
                    {card.scriptStatus === "printed_wet_sign"
                      ? "printed"
                      : `waiting for ${card.clinicianName} to sign`}
                  </small>
                </span>
              </div>
            )}
          </section>

          <section className="discharge-step" aria-label="Book the follow-up">
            <h2>2 · Book the follow-up</h2>
            {!hasFollowUp ? (
              <p>No follow-up needed.</p>
            ) : followUpStartsAt ? (
              <StatusBadge tone="success">
                <IconCheck size={12} /> Booked {formatSastLabel(new Date(followUpStartsAt))}
              </StatusBadge>
            ) : (
              <>
                <p>
                  {card.followUpWeeks
                    ? `Doctor asked for ${formatFollowUpWeeks(card.followUpWeeks)}`
                    : "Doctor asked for a follow-up"}
                  {card.followUpDueDate
                    ? ` · due around ${formatIsoDateShort(card.followUpDueDate)}`
                    : ""}
                  {card.followUpReminder ? ` · ${card.followUpReminder}` : ""}
                </p>
                <FollowUpBooker
                  model={model}
                  patient={{
                    name: card.patientName,
                    phoneE164: card.patientPhoneE164,
                    paymentType: card.paymentType,
                    medicalAidScheme: card.medicalAidScheme,
                  }}
                  dueDate={card.followUpDueDate ?? null}
                  checkoutHandoffId={card.id}
                />
              </>
            )}
          </section>

          <section className="discharge-step" aria-label="Bill and send">
            <h2>3 · Bill &amp; send</h2>
            <div className="discharge-bill">
              <div>
                <span className="grow">{billLine}</span>
                <span>{formatZar(amount)}</span>
              </div>
              <div>
                <span className="grow">To pay</span>
                <span>{formatZar(amount)}</span>
              </div>
            </div>
            <div className="discharge-row">
              <span className="label">Paid by</span>
              <SegmentedControl
                label="Paid by"
                value={paidBy}
                onChange={setPaidBy}
                options={PAID_BY_OPTIONS}
              />
            </div>
            <div className="discharge-row">
              <span className="label">Send invoice and receipt to</span>
              <div className="discharge-send">
                <label>
                  <input
                    type="checkbox"
                    checked={sendWhatsApp}
                    disabled={!canWhatsApp}
                    onChange={(e) => setSendWhatsApp(e.target.checked)}
                  />
                  WhatsApp · {card.patientPhoneE164}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={sendEmail}
                    disabled={!canEmail}
                    onChange={(e) => setSendEmail(e.target.checked)}
                  />
                  Email{email ? ` · ${email}` : ""}
                </label>
                {!email && <small>No email on file yet</small>}
                {!invoiceSenderEnabled && (
                  <small>Invoice sending is not switched on for this clinic.</small>
                )}
                <small>Messages never mention the diagnosis.</small>
              </div>
            </div>
          </section>
        </div>

        <footer className="discharge-foot">
          <span className="grow">{summary}</span>
          {pmsEnabled && (
            <button
              type="button"
              className="lane-link"
              onClick={() =>
                copyForPms({
                  patientName: card.patientName,
                  phoneE164: card.patientPhoneE164,
                  paymentType: card.paymentType,
                  medicalAidScheme: card.medicalAidScheme,
                  visitLabel: "Checkout handoff",
                  slotLabelSast: formatLocalSast(card.createdAt),
                  source: "checkout_handoff",
                  tariffCode: card.tariffCode,
                  icd10Code: card.icd10Code,
                  sickNoteStatus: card.sickNoteStatus,
                  scriptStatus: card.scriptStatus,
                  followUpNote,
                })
              }
            >
              {`Copy for ${pmsLabel}`}
            </button>
          )}
          <Button disabled={working} onClick={() => void discharge()}>
            {`Discharge ${firstName}`}
          </Button>
        </footer>
      </aside>
    </>
  );
}
