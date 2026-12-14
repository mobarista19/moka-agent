"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { IconPlus, IconPrescription } from "@/components/icons";
import { OverflowMenu, StatusBadge, TrafficDot } from "@/components/ui";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { isClinicianRole } from "@/lib/staff/profiles";
import {
  type Dashboard,
  PRIORITY_LABELS,
  formatLocalSast,
} from "./useDashboard";

const SAST = "Africa/Johannesburg";
const CHECKLIST_LIMIT = 4;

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

const rowButtonStyle: CSSProperties = {
  width: "100%",
  justifyContent: "flex-start",
  textAlign: "left",
  whiteSpace: "normal",
  border: "none",
  borderBottom: "1px solid var(--border)",
  borderRadius: 0,
  background: "transparent",
  fontWeight: 400,
};

type ChecklistItem = {
  key: string;
  tone: "green" | "yellow" | "red";
  title: string;
  detail: string;
  target: "today" | "inbox";
};

export default function HomeView({ model }: { model: Dashboard }) {
  const {
    clinic,
    role,
    setTab,
    setActiveModal,
    callbacks,
    walkIns,
    appointments,
    checkoutHandoffs,
    busyKey,
    defaultFee,
    pmsEnabled,
    pmsLabel,
    openCallbacksCount,
    readyCheckoutCount,
    activeRoomsCount,
    updateCallback,
    sendWhatsAppFollowup,
    copyForPms,
    issueReceipt,
    completeCheckoutHandoff,
    invoiceSenderEnabled,
    sendInvoice,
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
  const topReady = readyCards[0] ?? null;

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

  const activeWalkIns = walkIns
    .filter((w) => w.status === "waiting" || w.status === "in_consult")
    .sort((a, b) => Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at));
  const upcomingAppointments = appointments
    .filter(
      (a) =>
        a.status === "confirmed" && Date.parse(a.starts_at) >= now - 60 * 60_000,
    )
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));

  // ---- checklist -----------------------------------------------------------
  const checklist: ChecklistItem[] = [];
  const overflow: { tone: ChecklistItem["tone"]; text: string; target: ChecklistItem["target"] }[] = [];

  openCallbacks.slice(0, CHECKLIST_LIMIT).forEach((cb) => {
    checklist.push({
      key: `cb-${cb.id}`,
      tone: "red",
      title: `Callback — ${cb.caller_name ?? "Unnamed Caller"}`,
      detail:
        `${cb.status === "escalated" ? "Escalated · " : cb.status === "new" ? "New · " : "Claimed · "}` +
        `${cb.request_type.replaceAll("_", " ")} · due ${formatTimeSast(cb.response_due_at)} SAST`,
      target: "inbox",
    });
  });
  if (openCallbacks.length > CHECKLIST_LIMIT)
    overflow.push({
      tone: "red",
      text: `+${openCallbacks.length - CHECKLIST_LIMIT} more open callbacks`,
      target: "inbox",
    });

  readyCards.slice(0, CHECKLIST_LIMIT).forEach((card) => {
    checklist.push({
      key: `co-${card.id}`,
      tone: "green",
      title: `Checkout — ${card.patientName}`,
      detail: `Ready for checkout · ${formatPaymentLabel(card.paymentType, card.medicalAidScheme)}`,
      target: "today",
    });
  });
  if (readyCards.length > CHECKLIST_LIMIT)
    overflow.push({
      tone: "green",
      text: `+${readyCards.length - CHECKLIST_LIMIT} more ready checkouts`,
      target: "today",
    });

  activeWalkIns.slice(0, CHECKLIST_LIMIT).forEach((w) => {
    checklist.push({
      key: `wi-${w.id}`,
      tone: "yellow",
      title: `${w.status === "in_consult" ? "In consult" : "Waiting"} — ${w.patient_name}`,
      detail: `Checked in ${formatTimeSast(w.checked_in_at)} SAST · ${PRIORITY_LABELS[w.priority]}`,
      target: "today",
    });
  });
  if (activeWalkIns.length > CHECKLIST_LIMIT)
    overflow.push({
      tone: "yellow",
      text: `+${activeWalkIns.length - CHECKLIST_LIMIT} more in the queue`,
      target: "today",
    });

  upcomingAppointments.slice(0, 3).forEach((a) => {
    checklist.push({
      key: `ap-${a.id}`,
      tone: "yellow",
      title: `Confirmed — ${a.patient_name}`,
      detail: `${a.service_name ?? "Visit"} · ${formatLocalSast(a.starts_at)} SAST`,
      target: "today",
    });
  });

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
        <section aria-label="Today's checklist">
          <h2 className="section-title">Today&apos;s checklist</h2>
          {checklist.length === 0 ? (
            <p>Nothing needs attention right now.</p>
          ) : (
            <div className="checklist-list">
              {checklist.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="checklist-row"
                  style={rowButtonStyle}
                  onClick={() => setTab(item.target)}
                >
                  <TrafficDot tone={item.tone} />
                  <span className="grow">
                    <span>{item.title}</span>
                    <small>{item.detail}</small>
                  </span>
                </button>
              ))}
              {overflow.map((item) => (
                <button
                  key={item.text}
                  type="button"
                  className="checklist-row"
                  style={rowButtonStyle}
                  onClick={() => setTab(item.target)}
                >
                  <TrafficDot tone={item.tone} size="sm" />
                  <span className="grow">
                    <small style={{ margin: 0 }}>{item.text}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <aside className="quick-actions-col" aria-label="Quick actions">
          {topReady && (
            <div
              className="quick-card"
              style={{ flexDirection: "column", alignItems: "stretch" }}
            >
              <div className="line">
                <TrafficDot tone="green" />
                <strong>Ready for checkout</strong>
                {readyCards.length > 1 && (
                  <small style={{ margin: 0 }}>
                    +{readyCards.length - 1} more
                  </small>
                )}
              </div>
              <div>
                <div>{topReady.patientName}</div>
                <small>
                  {topReady.clinicianName}
                  {topReady.clinicianHpcsa ? ` · HPCSA ${topReady.clinicianHpcsa}` : ""}
                </small>
              </div>
              {(topReady.sickNoteStatus !== "none" ||
                topReady.scriptStatus !== "none") && (
                <div className="line">
                  {topReady.sickNoteStatus !== "none" && (
                    <StatusBadge tone="success">
                      {topReady.sickNoteStatus === "printed"
                        ? "Sick note printed"
                        : "Sick note signed"}
                    </StatusBadge>
                  )}
                  {topReady.scriptStatus !== "none" && (
                    <StatusBadge tone="warning">
                      {topReady.scriptStatus === "printed_wet_sign"
                        ? "Script printed"
                        : "Script ready to sign"}
                    </StatusBadge>
                  )}
                </div>
              )}
              <div className="actions">
                <button
                  type="button"
                  onClick={() => void completeCheckoutHandoff(topReady.id)}
                >
                  Complete Checkout
                </button>
                {pmsEnabled && (
                  <button
                    type="button"
                    onClick={() =>
                      copyForPms({
                        patientName: topReady.patientName,
                        phoneE164: topReady.patientPhoneE164,
                        paymentType: topReady.paymentType,
                        medicalAidScheme: topReady.medicalAidScheme,
                        visitLabel: "Checkout handoff",
                        slotLabelSast: formatLocalSast(topReady.createdAt),
                        source: "checkout_handoff",
                        tariffCode: topReady.tariffCode,
                        icd10Code: topReady.icd10Code,
                        sickNoteStatus: topReady.sickNoteStatus,
                        scriptStatus: topReady.scriptStatus,
                        followUpNote: topReady.followUpReminder,
                      })
                    }
                  >
                    {`Copy for ${pmsLabel}`}
                  </button>
                )}
                <OverflowMenu>
                  <button
                    type="button"
                    disabled={busyKey === `receipt-handoff-${topReady.id}`}
                    onClick={() =>
                      issueReceipt({
                        key: `receipt-handoff-${topReady.id}`,
                        patientName: topReady.patientName,
                        phone: topReady.patientPhoneE164,
                        amountZar: topReady.amountZar ?? defaultFee,
                      })
                    }
                  >
                    Issue Receipt
                  </button>
                  {invoiceSenderEnabled && (
                    <button
                      type="button"
                      disabled={busyKey === `invoice-handoff-${topReady.id}`}
                      onClick={() =>
                        void sendInvoice({
                          key: `invoice-handoff-${topReady.id}`,
                          patientName: topReady.patientName,
                          patientPhoneE164: topReady.patientPhoneE164,
                          amountZar: topReady.amountZar ?? defaultFee,
                          paymentMethod:
                            topReady.paymentType === "cash"
                              ? "Cash"
                              : topReady.paymentType === "medical_aid"
                                ? "Medical aid"
                                : null,
                          tariffCode: topReady.tariffCode,
                        })
                      }
                    >
                      Send Invoice
                    </button>
                  )}
                </OverflowMenu>
              </div>
            </div>
          )}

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
                <button
                  type="button"
                  onClick={() => void sendWhatsAppFollowup(topCallback.id)}
                >
                  Neutral WhatsApp
                </button>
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
