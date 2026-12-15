"use client";

import { useEffect, useState } from "react";
import { OverflowMenu, SegmentedControl, StatusBadge, TrafficDot } from "@/components/ui";
import type {
  CheckoutHandoffCard,
  ScriptCheckoutStatus,
  SickNoteCheckoutStatus,
} from "@/lib/clinical/checkout-handoff";
import {
  buildPharmacyDispatchPayload,
  type PharmacyDispatchPayload,
  type PreferredPharmacy,
} from "@/lib/clinical/sa-pharmacies";
import { formatPaymentLabel } from "@/lib/pms/adapter";
import { isClinicianRole } from "@/lib/staff/profiles";
import {
  type AppointmentWithService,
  type Dashboard,
  type PatientItem,
  PRIORITY_LABELS,
  formatLocalSast,
  formatZar,
} from "./useDashboard";

const SAST = "Africa/Johannesburg";
const FIRST_HOUR = 8;
const LAST_HOUR = 17;
const CHART_LABEL_HOURS = [8, 11, 14, 17] as const;

type Filter = "all" | "checkout" | "waiting" | "callbacks";
type RailMode = "breakdown" | "ai_calls";

const FILTERS: readonly (readonly [Filter, string])[] = [
  ["all", "All"],
  ["checkout", "Checkout"],
  ["waiting", "Waiting & Rooms"],
  ["callbacks", "Callbacks"],
];

// ---- time helpers (all SAST) ---------------------------------------------

type SastParts = { dateKey: string; hour: number; time: string };

function sastParts(iso: string | null | undefined): SastParts | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SAST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(get("hour")) % 24;
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    hour,
    time: `${String(hour).padStart(2, "0")}:${get("minute")}`,
  };
}

function formatTimeSast(iso: string | null | undefined): string {
  return sastParts(iso)?.time ?? "—";
}

/** Counts ISO timestamps that fall on `todayKey` into hourly SAST buckets 08:00–17:59. */
function hourlyBuckets(
  isoValues: readonly (string | null | undefined)[],
  todayKey: string,
): number[] {
  const buckets = new Array<number>(LAST_HOUR - FIRST_HOUR + 1).fill(0);
  for (const iso of isoValues) {
    const p = sastParts(iso);
    if (!p || p.dateKey !== todayKey) continue;
    if (p.hour < FIRST_HOUR || p.hour > LAST_HOUR) continue;
    const index = p.hour - FIRST_HOUR;
    buckets[index] = (buckets[index] ?? 0) + 1;
  }
  return buckets;
}

function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

// ---- label helpers -----------------------------------------------------------

function sickNoteBadge(status: SickNoteCheckoutStatus): string | null {
  if (status === "signed_ready") return "Sick note signed";
  if (status === "printed") return "Sick note printed";
  return null;
}

function scriptBadge(status: ScriptCheckoutStatus): string | null {
  if (status === "ready_wet_sign") return "Script ready to sign";
  if (status === "printed_wet_sign") return "Script printed";
  return null;
}

function toPharmacy(
  name: string | null | undefined,
  email: string | null | undefined,
  phone: string | null | undefined,
): PreferredPharmacy | null {
  const n = name?.trim();
  const e = email?.trim();
  if (!n || !e) return null;
  return { name: n, email: e, phone: phone?.trim() || null };
}

function titleCase(value: string): string {
  return value.replaceAll("_", " ");
}

// ---- flow-curve + rings ------------------------------------------------------

type Pt = { x: number; y: number };

/** Catmull-Rom → cubic Bézier path through every point. */
function smoothPath(points: readonly Pt[], minY: number, maxY: number): string {
  if (points.length === 0) return "";
  const at = (i: number): Pt =>
    points[Math.min(Math.max(i, 0), points.length - 1)] as Pt;
  const clampY = (y: number) => Math.min(Math.max(y, minY), maxY);
  const first = at(0);
  let d = `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

function FlowChart({ counts, label }: { counts: readonly number[]; label: string }) {
  const W = 280;
  const H = 116;
  const PX = 18;
  const PT = 10;
  const PB = 24;
  const innerW = W - PX * 2;
  const innerH = H - PT - PB;
  const baseline = PT + innerH;
  const max = Math.max(1, ...counts);
  const steps = Math.max(1, counts.length - 1);
  const points: Pt[] = counts.map((count, i) => ({
    x: PX + (innerW * i) / steps,
    y: PT + innerH * (1 - count / max),
  }));
  const curve = smoothPath(points, PT, baseline);
  const first = points[0];
  const last = points[points.length - 1];
  const area =
    first && last
      ? `${curve} L${last.x.toFixed(1)},${baseline} L${first.x.toFixed(1)},${baseline} Z`
      : "";
  const total = counts.reduce((sum, n) => sum + n, 0);

  return (
    <div className="flow-chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${label}: ${total} between 08:00 and 17:00 SAST`}
      >
        {[0, 0.5, 1].map((t) => (
          <line
            key={t}
            className="chart-grid"
            x1={PX}
            x2={W - PX}
            y1={PT + innerH * t}
            y2={PT + innerH * t}
            strokeWidth={1}
            strokeDasharray="2 4"
          />
        ))}
        <path className="chart-area" d={area} />
        <path className="chart-curve" d={curve} strokeLinecap="round" />
        {CHART_LABEL_HOURS.map((hour) => (
          <text
            key={hour}
            x={PX + (innerW * (hour - FIRST_HOUR)) / steps}
            y={H - 6}
            textAnchor="middle"
          >
            {String(hour).padStart(2, "0")}:00
          </text>
        ))}
      </svg>
      <small style={{ marginTop: 6 }}>
        {label} · {total} today (08:00–17:00 SAST)
      </small>
    </div>
  );
}

function Ring({ label, value, total }: { label: string; value: number; total: number }) {
  const r = 18;
  const circumference = 2 * Math.PI * r;
  const ratio = total > 0 ? Math.min(value / total, 1) : 0;
  const percent = Math.round(ratio * 100);
  return (
    <div className="ring-card">
      <svg
        width={48}
        height={48}
        viewBox="0 0 48 48"
        role="img"
        aria-label={`${label}: ${percent}% (${value} of ${total})`}
      >
        <circle
          className="ring-track"
          cx={24}
          cy={24}
          r={r}
          fill="none"
          strokeWidth={4}
        />
        <circle
          className="ring-value"
          cx={24}
          cy={24}
          r={r}
          fill="none"
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={`${(circumference * ratio).toFixed(2)} ${circumference.toFixed(2)}`}
          transform="rotate(-90 24 24)"
        />
        <text
          x={24}
          y={27}
          textAnchor="middle"
          fontSize={10}
          fontWeight={500}
          fill="var(--foreground)"
        >
          {percent}%
        </text>
      </svg>
      <small>{label}</small>
      <small>
        {value} of {total}
      </small>
    </div>
  );
}

// ---- Phase 1 pharmacy dispatch -----------------------------------------------

/**
 * Resolves the preferred pharmacy + dispatch payload for an S0–S4 script.
 * Returns null for S5/S6 (legal notices live in Scripts & Certs), blocked
 * payloads, or when no pharmacy is on file.
 */
function resolvePharmacyDispatch(
  card: CheckoutHandoffCard,
  patient: PatientItem | null,
  clinicName: string,
  practicePhone: string | null,
): { pharmacy: PreferredPharmacy; payload: Extract<PharmacyDispatchPayload, { blocked: false }> } | null {
  if (card.scriptStatus === "none") return null;
  const schedule = card.highestSchedule ?? null;
  if (schedule === "S5" || schedule === "S6") return null;

  const pharmacy =
    toPharmacy(
      card.preferredPharmacyName,
      card.preferredPharmacyEmail,
      card.preferredPharmacyPhone,
    ) ??
    toPharmacy(
      patient?.preferred_pharmacy_name,
      patient?.preferred_pharmacy_email,
      patient?.preferred_pharmacy_phone,
    );
  if (!pharmacy) return null;

  const payload = buildPharmacyDispatchPayload({
    pharmacy,
    clinicName,
    practicePhone,
    clinicianName: card.clinicianName,
    clinicianHpcsa: card.clinicianHpcsa,
    clinicianBhf: card.clinicianBhf,
    patientName: card.patientName,
    highestSchedule: schedule ?? "S0",
    itemCount: card.scriptItemCount ?? undefined,
    scriptDateSast: new Intl.DateTimeFormat("en-ZA", {
      timeZone: SAST,
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(card.createdAt)),
  });
  if (payload.blocked) return null;
  return { pharmacy, payload };
}

// ---- view ------------------------------------------------------------------------

export default function TodayView({ model }: { model: Dashboard }) {
  const {
    clinic,
    role,
    setTab,
    checkoutHandoffs,
    walkIns,
    appointments,
    callbacks,
    callLogs,
    patients,
    staffProfiles,
    busyKey,
    defaultFee,
    pmsEnabled,
    pmsLabel,
    openCallbacksCount,
    activeRoomsCount,
    todaySeenCount,
    copyForPms,
    copyText,
    issueReceipt,
    completeCheckoutHandoff,
    invoiceSenderEnabled,
    activeInvoiceChannel,
    sendInvoice,
    updateCallback,
    updateAppointment,
    updateWalkIn,
    sendWhatsAppFollowup,
    openPatientInTab,
  } = model;

  const [filter, setFilter] = useState<Filter>("all");
  const [railMode, setRailMode] = useState<RailMode>("breakdown");
  const now = useNow();
  const todayKey = sastParts(new Date(now).toISOString())?.dateKey ?? "";
  const clinician = isClinicianRole(role);
  const clinicName =
    clinic?.name.replace(/\s*\(Sandbox\)\s*$/i, "").trim() || "Moka Clinic";
  const practicePhone = clinic?.direct_transfer_number_e164 ?? null;

  const readyCards = checkoutHandoffs
    .filter((h) => h.status === "ready")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const activeWalkIns = walkIns
    .filter((w) => w.status === "waiting" || w.status === "in_consult")
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "in_consult" ? -1 : 1;
      if ((a.priority === "urgent_triage") !== (b.priority === "urgent_triage"))
        return a.priority === "urgent_triage" ? -1 : 1;
      return Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at);
    });
  const confirmedAppointments = appointments
    .filter((a) => a.status === "confirmed")
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
    .slice(0, 8);

  const openCallbacks = callbacks
    .filter(
      (c) =>
        c.status === "new" || c.status === "claimed" || c.status === "escalated",
    )
    .sort((a, b) => {
      const dueA = a.response_due_at ? Date.parse(a.response_due_at) : Infinity;
      const dueB = b.response_due_at ? Date.parse(b.response_due_at) : Infinity;
      return dueA - dueB;
    });

  const patientFor = (
    patientId: string | null | undefined,
    phone: string,
  ): PatientItem | null =>
    (patientId ? patients.find((p) => p.id === patientId) : undefined) ??
    patients.find((p) => p.phone_e164 === phone) ??
    null;

  const staffName = (memberId: string | null): string | null =>
    memberId ? (staffProfiles.find((p) => p.id === memberId)?.name ?? null) : null;

  const openScripts = (patient: PatientItem | null) => {
    if (patient) openPatientInTab(patient, "scripts");
    else setTab("scripts");
  };

  // ---- rail data -----------------------------------------------------------------

  const breakdownCounts = hourlyBuckets(
    [
      ...appointments
        .filter((a) => a.status !== "cancelled")
        .map((a) => a.starts_at),
      ...walkIns.map((w) => w.checked_in_at),
      ...checkoutHandoffs.map((h) => h.createdAt),
    ],
    todayKey,
  );
  const aiCallCounts = hourlyBuckets(
    [
      ...callLogs.map((c) => c.started_at ?? c.created_at),
      ...callbacks.map((c) => c.created_at),
    ],
    todayKey,
  );

  const todaysAppointments = appointments.filter(
    (a) =>
      a.status !== "cancelled" && sastParts(a.starts_at)?.dateKey === todayKey,
  );
  const todaysWalkIns = walkIns.filter(
    (w) => sastParts(w.checked_in_at)?.dateKey === todayKey,
  );
  const visitsTotal = todaysAppointments.length + todaysWalkIns.length;
  const medicalAidVisits =
    todaysAppointments.filter((a) => a.payment_type === "medical_aid").length +
    todaysWalkIns.filter((w) => w.payment_type === "medical_aid").length;
  const cashVisits =
    todaysAppointments.filter((a) => a.payment_type === "cash").length +
    todaysWalkIns.filter((w) => w.payment_type === "cash").length;
  const aiBooked = todaysAppointments.filter(
    (a) => a.source === "voice_ai" || a.source === "whatsapp",
  ).length;

  const afterHoursCalls = callLogs.filter((c) => c.is_after_hours).length;
  const emergencyReferrals = callLogs.filter(
    (c) => c.outcome === "emergency_referred" || c.emergency_triggered,
  ).length;
  const abandoned = callLogs.filter((c) => c.channel === "voice_ai" && c.outcome === "dropped").length;
  const recentCalls = [...callLogs]
    .sort(
      (a, b) =>
        Date.parse(b.started_at ?? b.created_at) -
        Date.parse(a.started_at ?? a.created_at),
    )
    .slice(0, 6);

  const show = (group: Exclude<Filter, "all">) => filter === "all" || filter === group;

  const appointmentRow = (a: AppointmentWithService) => {
    const parts = sastParts(a.starts_at);
    const isToday = parts?.dateKey === todayKey;
    // A voice booking has no verified link to a clinical file, even when a
    // number happens to match the directory (including shared family phones).
    const patient = a.source === "voice_ai" ? null : patientFor(a.patient_id, a.patient_phone_e164);
    return (
      <div key={`ap-${a.id}`} className="op-row" style={{ flexWrap: "wrap" }}>
        <span className="op-time">{parts?.time ?? "—"}</span>
        <div className="grow">
          <div className="line">
            <strong>{a.patient_name}</strong>
            <StatusBadge>Appointment</StatusBadge>
          </div>
          <small>
            {a.patient_phone_e164} · {a.service_name ?? "Visit"} ·{" "}
            {formatPaymentLabel(a.payment_type, a.medical_aid_scheme)}
            {isToday ? "" : ` · ${formatLocalSast(a.starts_at)}`}
          </small>
        </div>
        <div className="actions">
          <button type="button" onClick={() => void updateAppointment(a.id, "completed")}>
            Completed
          </button>
          <OverflowMenu>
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
              <button type="button" onClick={() => openScripts(patient)}>
                Script / Cert
              </button>
            )}
          </OverflowMenu>
        </div>
      </div>
    );
  };

  return (
    <div className="today-layout">
      <div className="today-main">
        <div className="filter-pills" role="group" aria-label="Today filter">
          {FILTERS.map(([key, name]) => (
            <button
              key={key}
              type="button"
              className="filter-pill"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {name}
            </button>
          ))}
        </div>

        {/* ── Ready for Checkout ── */}
        {show("checkout") && (
          <section aria-label="Ready for Checkout">
            <div className="tl-group-header">
              <TrafficDot tone="green" />
              <span>Ready for Checkout</span>
              <span style={{ marginLeft: "auto" }}>{readyCards.length}</span>
            </div>
            {readyCards.length === 0 && (
              <p style={{ padding: "10px 6px" }}>No checkouts waiting.</p>
            )}
            {readyCards.map((card) => {
              const sick = sickNoteBadge(card.sickNoteStatus);
              const script = scriptBadge(card.scriptStatus);
              const patient = patientFor(card.patientId, card.patientPhoneE164);
              const dispatch = resolvePharmacyDispatch(
                card,
                patient,
                clinicName,
                practicePhone,
              );
              const invoicePayload = (channel?: "email") => ({
                key: `invoice-handoff-${card.id}`,
                patientName: card.patientName,
                patientPhoneE164: card.patientPhoneE164,
                amountZar: card.amountZar ?? defaultFee,
                paymentMethod:
                  card.paymentType === "cash"
                    ? "Cash"
                    : card.paymentType === "medical_aid"
                      ? "Medical aid"
                      : null,
                tariffCode: card.tariffCode,
                ...(channel ? { channel } : {}),
              });
              return (
                <div key={card.id} className="op-row" style={{ flexWrap: "wrap" }}>
                  <div className="grow">
                    <div className="line">
                      <strong>{card.patientName}</strong>
                      {sick && <StatusBadge tone="success">{sick}</StatusBadge>}
                      {script && <StatusBadge tone="warning">{script}</StatusBadge>}
                    </div>
                    <small>
                      {card.clinicianName}
                      {card.clinicianHpcsa ? ` · HPCSA ${card.clinicianHpcsa}` : ""}
                    </small>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      onClick={() => void completeCheckoutHandoff(card.id)}
                    >
                      Complete Checkout
                    </button>
                    {pmsEnabled && (
                      <button
                        type="button"
                        onClick={() =>
                          void copyForPms({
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
                            followUpNote: card.followUpReminder,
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
                        title={`Issues a cash receipt (${formatZar(card.amountZar ?? defaultFee)})`}
                        onClick={() =>
                          void issueReceipt({
                            key: `receipt-handoff-${card.id}`,
                            patientName: card.patientName,
                            phone: card.patientPhoneE164,
                            amountZar: card.amountZar ?? defaultFee,
                          })
                        }
                      >
                        Issue Receipt
                      </button>
                      {invoiceSenderEnabled && (
                        <button
                          type="button"
                          disabled={busyKey === `invoice-handoff-${card.id}`}
                          title="Sends a neutral billing statement — no clinical details"
                          onClick={() => void sendInvoice(invoicePayload())}
                        >
                          Send Invoice
                        </button>
                      )}
                      {invoiceSenderEnabled && activeInvoiceChannel === "both" && (
                        <button
                          type="button"
                          disabled={busyKey === `invoice-handoff-${card.id}`}
                          onClick={() => void sendInvoice(invoicePayload("email"))}
                        >
                          Email Invoice
                        </button>
                      )}
                      {dispatch && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              window.location.href = dispatch.payload.mailtoUrl;
                            }}
                          >
                            Send to {dispatch.pharmacy.name}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                dispatch.payload.copyHeaderText,
                                "Dispatch header copied.",
                              )
                            }
                          >
                            Copy Dispatch Header
                          </button>
                        </>
                      )}
                    </OverflowMenu>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* ── In Consult & Waiting ── */}
        {show("waiting") && (
          <section aria-label="In Consult and Waiting">
            <div className="tl-group-header">
              <TrafficDot tone="yellow" />
              <span>In Consult &amp; Waiting</span>
              <span style={{ marginLeft: "auto" }}>
                {activeWalkIns.length + confirmedAppointments.length}
              </span>
            </div>
            {activeWalkIns.length + confirmedAppointments.length === 0 && (
              <p style={{ padding: "10px 6px" }}>
                No one waiting and no confirmed appointments.
              </p>
            )}
            {activeWalkIns.map((w) => {
              const patient = patientFor(w.patient_id, w.patient_phone_e164);
              return (
                <div key={`wi-${w.id}`} className="op-row" style={{ flexWrap: "wrap" }}>
                  <span className="op-time">{formatTimeSast(w.checked_in_at)}</span>
                  <div className="grow">
                    <div className="line">
                      <strong>{w.patient_name}</strong>
                      <StatusBadge tone={w.status === "waiting" ? "warning" : ""}>
                        {titleCase(w.status)}
                      </StatusBadge>
                      {w.priority === "urgent_triage" && (
                        <StatusBadge tone="danger">{PRIORITY_LABELS[w.priority]}</StatusBadge>
                      )}
                    </div>
                    <small>
                      {w.patient_phone_e164} · Walk-in ·{" "}
                      {formatPaymentLabel(w.payment_type, w.medical_aid_scheme)}
                    </small>
                  </div>
                  <div className="actions">
                    {w.status === "waiting" ? (
                      <button type="button" onClick={() => void updateWalkIn(w.id, "in_consult")}>
                        Start Consult
                      </button>
                    ) : (
                      <button type="button" onClick={() => void updateWalkIn(w.id, "done")}>
                        Done
                      </button>
                    )}
                    <OverflowMenu>
                      <button type="button" onClick={() => void updateWalkIn(w.id, "left")}>
                        Left
                      </button>
                      {pmsEnabled && (
                        <button
                          type="button"
                          onClick={() =>
                            void copyForPms({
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
                          {`Copy for ${pmsLabel}`}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyKey === `receipt-walk-${w.id}`}
                        onClick={() =>
                          void issueReceipt({
                            key: `receipt-walk-${w.id}`,
                            patientName: w.patient_name,
                            phone: w.patient_phone_e164,
                            walkInId: w.id,
                          })
                        }
                      >
                        Issue Receipt
                      </button>
                      {clinician && (
                        <button type="button" onClick={() => openScripts(patient)}>
                          Script / Cert
                        </button>
                      )}
                    </OverflowMenu>
                  </div>
                </div>
              );
            })}
            {confirmedAppointments.map(appointmentRow)}
          </section>
        )}

        {/* ── Callbacks ── */}
        {show("callbacks") && (
          <section aria-label="Callbacks">
            <div className="tl-group-header">
              <TrafficDot tone="red" />
              <span>Callbacks</span>
              <span style={{ marginLeft: "auto" }}>{openCallbacks.length}</span>
            </div>
            {openCallbacks.length === 0 && (
              <p style={{ padding: "10px 6px" }}>No open callbacks.</p>
            )}
            {openCallbacks.map((cb) => {
              const claim = cb.status === "new" || cb.status === "escalated";
              const assignee = staffName(cb.assigned_to_member_id);
              const medication = cb.urgency_flag === "medication_staff_only";
              const overdue =
                cb.status === "escalated" ||
                (cb.response_due_at !== null && Date.parse(cb.response_due_at) < now);
              return (
                <div key={cb.id} className="op-row" style={{ flexWrap: "wrap" }}>
                  <span className="op-time">{formatTimeSast(cb.response_due_at)}</span>
                  <div className="grow">
                    <div className="line">
                      <strong>{cb.caller_name ?? "Unnamed Caller"}</strong>
                      <StatusBadge tone={cb.status === "escalated" ? "danger" : ""}>
                        {titleCase(cb.status)}
                      </StatusBadge>
                      {overdue && <StatusBadge tone="danger">SLA Overdue</StatusBadge>}
                      {medication && <StatusBadge tone="warning">Staff only</StatusBadge>}
                    </div>
                    <small>
                      {cb.caller_phone_e164} · {titleCase(cb.request_type)} · Due{" "}
                      {formatLocalSast(cb.response_due_at)} SAST
                      {assignee ? ` · Assigned to ${assignee}` : ""}
                    </small>
                  </div>
                  <div className="actions">
                    {claim ? (
                      <button
                        type="button"
                        onClick={() =>
                          void updateCallback(cb.id, { claim: true, status: "claimed" })
                        }
                      >
                        Claim
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void updateCallback(cb.id, { status: "contacted" })}
                      >
                        Contacted
                      </button>
                    )}
                    <OverflowMenu>
                      {!medication && cb.source !== "voice_ai" && (
                        <button type="button" onClick={() => void sendWhatsAppFollowup(cb.id)}>
                          Neutral WhatsApp
                        </button>
                      )}
                      {!medication && pmsEnabled && (
                        <button
                          type="button"
                          onClick={() =>
                            void copyForPms({
                              patientName: cb.caller_name ?? "Unnamed Caller",
                              phoneE164: cb.caller_phone_e164,
                              paymentType: cb.payment_type,
                              medicalAidScheme: cb.medical_aid_scheme,
                              visitLabel: `Callback — ${titleCase(cb.request_type)}`,
                              slotLabelSast: cb.preferred_window,
                              source: cb.source,
                            })
                          }
                        >
                          {`Copy for ${pmsLabel}`}
                        </button>
                      )}
                      {!medication && (
                        <button type="button" onClick={() => void updateCallback(cb.id, { status: "confirmed_visit" })}>
                          Confirmed Visit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void updateCallback(cb.id, { status: "closed" })}
                      >
                        Close
                      </button>
                    </OverflowMenu>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>

      {/* ── Today's Flow rail ── */}
      <aside className="today-rail" aria-label="Today's Flow">
        <h2 className="section-title">Today&apos;s Flow</h2>
        <div className="flow-counters">
          <div>
            <TrafficDot tone="red" size="sm" />
            <strong>{openCallbacksCount}</strong>
            <small>Callbacks</small>
          </div>
          <div>
            <TrafficDot tone="yellow" size="sm" />
            <strong>{activeRoomsCount}</strong>
            <small>Active</small>
          </div>
          <div>
            <TrafficDot tone="green" size="sm" />
            <strong>{todaySeenCount}</strong>
            <small>Seen</small>
          </div>
        </div>

        <SegmentedControl
          label="Flow view"
          value={railMode}
          onChange={setRailMode}
          options={
            [
              ["breakdown", "Breakdown"],
              ["ai_calls", "AI Calls"],
            ] as const
          }
        />

        {railMode === "breakdown" ? (
          <>
            <FlowChart
              counts={breakdownCounts}
              label="Visits, walk-ins & checkouts"
            />
            <div className="ring-grid">
              <Ring label="Medical Aid" value={medicalAidVisits} total={visitsTotal} />
              <Ring label="Cash" value={cashVisits} total={visitsTotal} />
              <Ring label="AI Booked" value={aiBooked} total={visitsTotal} />
              <Ring label="Walk-ins" value={todaysWalkIns.length} total={visitsTotal} />
            </div>
          </>
        ) : (
          <>
            <FlowChart counts={aiCallCounts} label="AI calls & callbacks" />
            <div className="flow-counters" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
              <div>
                <strong>{callLogs.length}</strong>
                <small>Total calls</small>
              </div>
              <div>
                <strong>{afterHoursCalls}</strong>
                <small>After hours</small>
              </div>
              <div>
                <strong>{emergencyReferrals}</strong>
                <small>Emergency referrals</small>
              </div>
              <div>
                <strong>{abandoned}</strong>
                <small>Abandoned voice calls</small>
              </div>
            </div>
            <div>
              <p className="eyebrow">Recent calls</p>
              {recentCalls.length === 0 ? (
                <p>No AI calls logged yet.</p>
              ) : (
                recentCalls.map((c) => (
                  <div key={c.id} className="op-row" style={{ minHeight: 40 }}>
                    <TrafficDot
                      size="sm"
                      tone={
                        c.outcome === "emergency_referred" || c.emergency_triggered
                          ? "red"
                          : c.outcome === "dropped" ||
                              c.outcome === "failed" ||
                              c.outcome === "callback_requested"
                            ? "yellow"
                            : "green"
                      }
                    />
                    <div className="grow">
                      <div>{titleCase(c.channel)}</div>
                      <small>
                        {model.mode === "demo" && c.outcome === "whatsapp_sent" ? "Simulated WhatsApp" :
                          c.outcome ? titleCase(c.outcome) : c.ended_at ? "Ended" : "In progress"} ·{" "}
                        {(c.detected_language ?? "—").toUpperCase()} ·{" "}
                        {formatTimeSast(c.started_at ?? c.created_at)} SAST
                      </small>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
