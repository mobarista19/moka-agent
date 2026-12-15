"use client";

import { useEffect, useState } from "react";
import { IconCheck, IconPlus, IconPrescription } from "@/components/icons";
import { Button, OverflowMenu, StatusBadge, TrafficDot } from "@/components/ui";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import { formatFollowUpWeeks, formatIsoDateShort } from "@/lib/clinical/follow-up";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { isClinicianRole } from "@/lib/staff/profiles";
import { formatSastLabel } from "@/lib/timezone";
import FollowUpBooker from "./FollowUpBooker";
import { type Dashboard, formatLocalSast, formatZar } from "./useDashboard";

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

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export default function HomeView({ model }: { model: Dashboard }) {
  const {
    clinic,
    role,
    setTab,
    setActiveModal,
    callbacks,
    checkoutHandoffs,
    openCallbacksCount,
    readyCheckoutCount,
    activeRoomsCount,
    updateCallback,
    sendWhatsAppFollowup,
  } = model;

  const [greeting, setGreeting] = useState("Good day");
  const [now, setNow] = useState(() => Date.now());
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

  // ---- derived operational data -------------------------------------------
  const readyCards = checkoutHandoffs
    .filter((h) => h.status === "ready")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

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
  const escalatedCount = openCallbacks.filter(
    (c) => c.status === "escalated",
  ).length;

  // ---- briefing ------------------------------------------------------------
  const allClear =
    readyCheckoutCount === 0 &&
    activeRoomsCount === 0 &&
    openCallbacksCount === 0;
  const nextStep =
    escalatedCount > 0
      ? `${plural(escalatedCount, "callback")} past SLA — start in the Inbox.`
      : openCallbacksCount > 0
        ? "Clear the open callbacks before they reach SLA."
        : readyCheckoutCount > 0
          ? "Close out the ready checkouts first."
          : activeRoomsCount > 0
            ? "Keep the queue moving."
            : "";

  const showScripts = isClinicianRole(role);

  return (
    <div>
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
        <section className="briefing-card" aria-label="Front-desk briefing">
          <p className="eyebrow">Front-desk briefing</p>
          {allClear ? (
            <p>
              The desk is clear — no checkouts, patients in the queue or open
              callbacks right now.
            </p>
          ) : (
            <p>
              {plural(readyCheckoutCount, "patient")} ready for checkout,{" "}
              {plural(activeRoomsCount, "patient")} waiting or in consult, and{" "}
              {plural(openCallbacksCount, "open callback")}. {nextStep}
            </p>
          )}
          <div className="line" style={{ marginTop: 12 }}>
            <span className="line">
              <TrafficDot tone="green" size="sm" />
              <small style={{ margin: 0 }}>{readyCheckoutCount} ready</small>
            </span>
            <span className="line">
              <TrafficDot tone="yellow" size="sm" />
              <small style={{ margin: 0 }}>{activeRoomsCount} active</small>
            </span>
            <span className="line">
              <TrafficDot tone="red" size="sm" />
              <small style={{ margin: 0 }}>{openCallbacksCount} callbacks</small>
            </span>
          </div>
        </section>
      </header>

      <div className="home-grid" style={{ padding: "28px 0 48px", maxWidth: "none" }}>
        <section aria-label="Ready for checkout">
          <div className="line">
            <TrafficDot tone="green" />
            <h2 className="section-title">Ready for checkout</h2>
            {readyCards.length > 0 && (
              <small style={{ margin: 0 }}>{readyCards.length}</small>
            )}
          </div>
          {readyCards.length === 0 ? (
            <p style={{ marginTop: 12 }}>
              No one is waiting to check out. Cards appear here as soon as the
              doctor sends a patient through.
            </p>
          ) : (
            <div className="checkout-stack">
              {readyCards.map((card) => (
                <CheckoutCard key={card.id} card={card} model={model} now={now} />
              ))}
            </div>
          )}
        </section>

        <aside className="quick-actions-col" aria-label="Quick actions">
          {topCallback && (
            <div
              className="quick-card"
              style={{ flexDirection: "column", alignItems: "stretch" }}
            >
              <div className="line">
                <TrafficDot tone="red" />
                <strong>
                  {topCallback.status === "escalated"
                    ? "Escalated callback"
                    : "Open callback"}
                </strong>
                {openCallbacks.length > 1 && (
                  <small style={{ margin: 0 }}>
                    +{openCallbacks.length - 1} more
                  </small>
                )}
              </div>
              <div>
                <div>{topCallback.caller_name ?? "Unnamed Caller"}</div>
                <small>
                  {topCallback.request_type.replaceAll("_", " ")} · due{" "}
                  {formatTimeSast(topCallback.response_due_at)} SAST
                </small>
              </div>
              <div className="line">
                {topCallback.status === "escalated" && (
                  <StatusBadge tone="danger">SLA Overdue</StatusBadge>
                )}
                {topCallback.is_after_hours && (
                  <StatusBadge>After Hours</StatusBadge>
                )}
              </div>
              <div className="actions">
                {topCallback.status === "new" ||
                topCallback.status === "escalated" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void updateCallback(topCallback.id, {
                        claim: true,
                        status: "claimed",
                      })
                    }
                  >
                    Claim
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void updateCallback(topCallback.id, {
                        status: "contacted",
                      })
                    }
                  >
                    Contacted
                  </button>
                )}
                {topCallback.source !== "voice_ai" && topCallback.urgency_flag !== "medication_staff_only" && (
                  <button type="button" onClick={() => void sendWhatsAppFollowup(topCallback.id)}>
                    Neutral WhatsApp
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            className="quick-card"
            onClick={() => setActiveModal("walkin")}
          >
            <IconPlus size={18} />
            <span>
              <span>Check In Walk-In</span>
              <small>Add a patient to the queue</small>
            </span>
          </button>

          {showScripts && (
            <button
              type="button"
              className="quick-card"
              onClick={() => setTab("scripts")}
            >
              <IconPrescription size={18} />
              <span>
                <span>Scripts &amp; Certs</span>
                <small>Prepare scripts and sick notes</small>
              </span>
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}

function minutesAgoLabel(iso: string, now: number): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(mins)) return "";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ago`;
}

/**
 * One patient the doctor has sent through: what to hand over, what to bill,
 * and the follow-up to book while they are still at the desk.
 */
function CheckoutCard({
  card,
  model,
  now,
}: {
  card: CheckoutHandoffCard;
  model: Dashboard;
  now: number;
}) {
  const {
    busyKey,
    defaultFee,
    pmsEnabled,
    pmsLabel,
    copyForPms,
    issueReceipt,
    completeCheckoutHandoff,
    invoiceSenderEnabled,
    sendInvoice,
  } = model;
  const [booking, setBooking] = useState(false);

  const hasFollowUp = Boolean(card.followUpWeeks || card.followUpReminder);
  const followUpStartsAt =
    card.followUpAppointmentId && card.followUpStartsAt ? card.followUpStartsAt : null;
  const amount = card.amountZar ?? defaultFee;
  const billParts = [
    amount ? formatZar(amount) : null,
    card.tariffCode ? `Tariff ${card.tariffCode}` : null,
    card.icd10Code ? `ICD-10 ${card.icd10Code}` : null,
  ].filter(Boolean);
  const followUpNote = followUpStartsAt
    ? `Follow-up booked ${formatSastLabel(new Date(followUpStartsAt))}`
    : card.followUpWeeks
      ? `Follow-up in ${formatFollowUpWeeks(card.followUpWeeks)}${card.followUpReminder ? ` (${card.followUpReminder})` : ""}`
      : card.followUpReminder;

  return (
    <article className="checkout-card" aria-label={`Checkout for ${card.patientName}`}>
      <div className="checkout-card-head">
        <div className="grow">
          <div className="checkout-card-name">{card.patientName}</div>
          <small>
            {card.clinicianName}
            {card.clinicianHpcsa ? ` · HPCSA ${card.clinicianHpcsa}` : ""}
          </small>
        </div>
        <div style={{ textAlign: "right" }}>
          <StatusBadge>{formatPaymentLabel(card.paymentType, card.medicalAidScheme)}</StatusBadge>
          <small>Sent {minutesAgoLabel(card.createdAt, now)}</small>
        </div>
      </div>

      <div className="checkout-todo">
        {card.sickNoteStatus !== "none" && (
          <div>
            <TrafficDot tone="green" size="sm" />
            <span className="grow">
              {card.sickNoteStatus === "printed" ? "Sick note printed" : "Sick note signed"}
              {card.sickNoteDates && <small>{card.sickNoteDates}</small>}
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
              {card.followUpWeeks
                ? `Follow-up in ${formatFollowUpWeeks(card.followUpWeeks)}`
                : "Follow-up"}
              {card.followUpDueDate && !followUpStartsAt && (
                <small>Due around {formatIsoDateShort(card.followUpDueDate)}</small>
              )}
              {card.followUpReminder && <small>{card.followUpReminder}</small>}
            </span>
            {followUpStartsAt ? (
              <StatusBadge tone="success">
                <IconCheck size={12} /> {formatSastLabel(new Date(followUpStartsAt))}
              </StatusBadge>
            ) : (
              <Button
                size="sm"
                variant={booking ? "secondary" : "outline"}
                onClick={() => setBooking((b) => !b)}
              >
                {booking ? "Hide calendar" : "Book follow-up"}
              </Button>
            )}
          </div>
        )}
        {billParts.length > 0 && (
          <div>
            <TrafficDot tone="aqua" size="sm" />
            <span className="grow">
              Bill <small>{billParts.join(" · ")}</small>
            </span>
          </div>
        )}
      </div>

      {booking && !followUpStartsAt && (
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
          onBooked={() => setBooking(false)}
          onClose={() => setBooking(false)}
        />
      )}

      <div className="actions">
        <button type="button" onClick={() => void completeCheckoutHandoff(card.id)}>
          Complete Checkout
        </button>
        {pmsEnabled && (
          <button
            type="button"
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
        <OverflowMenu>
          <button
            type="button"
            disabled={busyKey === `receipt-handoff-${card.id}`}
            onClick={() =>
              issueReceipt({
                key: `receipt-handoff-${card.id}`,
                patientName: card.patientName,
                phone: card.patientPhoneE164,
                amountZar: amount,
              })
            }
          >
            Issue Receipt
          </button>
          {invoiceSenderEnabled && (
            <button
              type="button"
              disabled={busyKey === `invoice-handoff-${card.id}`}
              onClick={() =>
                void sendInvoice({
                  key: `invoice-handoff-${card.id}`,
                  patientName: card.patientName,
                  patientPhoneE164: card.patientPhoneE164,
                  amountZar: amount,
                  paymentMethod:
                    card.paymentType === "cash"
                      ? "Cash"
                      : card.paymentType === "medical_aid"
                        ? "Medical aid"
                        : null,
                  tariffCode: card.tariffCode,
                })
              }
            >
              Send Invoice
            </button>
          )}
        </OverflowMenu>
      </div>
    </article>
  );
}
