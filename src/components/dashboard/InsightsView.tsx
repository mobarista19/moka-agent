"use client";
import { canViewPracticeNav } from "@/lib/staff/profiles";
import type { CallbackRequestRow } from "@/lib/supabase/types";
import { type Dashboard, formatZar } from "./useDashboard";

const OPEN_STATUSES: readonly CallbackRequestRow["status"][] = [
  "new",
  "claimed",
  "escalated",
];

function ts(iso: string | null): number | null {
  if (!iso) return null;
  const n = Date.parse(iso);
  return Number.isNaN(n) ? null : n;
}

/** A resolved callback that has an SLA deadline, and whether it met it. */
function slaOutcome(c: CallbackRequestRow): "met" | "missed" | null {
  const closed = ts(c.closed_at);
  const due = ts(c.response_due_at);
  if (closed === null || due === null) return null;
  return closed <= due ? "met" : "missed";
}

function rate(met: number, measured: number): string {
  return measured === 0 ? "—" : `${Math.round((met / measured) * 100)}%`;
}

function SplitBar({
  label,
  parts,
}: {
  label: string;
  parts: ReadonlyArray<{ value: number; tone: string }>;
}) {
  return (
    <div className="split-bar mt-3" role="img" aria-label={label}>
      {parts.map((p) => (
        <span key={p.tone} className={p.tone} style={{ flex: p.value }} />
      ))}
    </div>
  );
}

export default function InsightsView({ model }: { model: Dashboard }) {
  const {
    role,
    callLogs,
    callbacks,
    appointments,
    walkIns,
    patients,
    receipts,
    checkoutHandoffs,
    staffProfiles,
    defaultFee,
  } = model;

  if (!canViewPracticeNav(role)) {
    return (
      <div role="alert" className="notice danger">
        <strong>Access restricted.</strong> Practice insights are available to
        the owner, clinicians and admin only. Reception cannot open this page.
      </div>
    );
  }

  const now = Date.now();

  // Recovered missed calls (AI-answered voice + missed-call WhatsApp recovery).
  const recovered = callLogs.filter(
    (c) => c.channel === "voice_ai" || c.channel === "missed_call_whatsapp",
  );
  const afterHours = recovered.filter((c) => c.is_after_hours).length;
  const potentialRevenue = recovered.length * defaultFee;

  // Foot traffic.
  const booked = appointments.length;
  const walkInCount = walkIns.length;

  // Payment mix across visits (appointments + walk-ins).
  const visitPay = [...appointments, ...walkIns].map((v) => v.payment_type);
  const aid = visitPay.filter((p) => p === "medical_aid").length;
  const cash = visitPay.filter((p) => p === "cash").length;
  const unknownPay = visitPay.length - aid - cash;
  const dirAid = patients.filter((p) => p.payment_type === "medical_aid").length;
  const dirCash = patients.filter((p) => p.payment_type === "cash").length;
  const totalReceipted = receipts.reduce((sum, r) => sum + r.amount_zar, 0);

  // Callback SLA.
  const outcomes = callbacks.map(slaOutcome);
  const slaMet = outcomes.filter((o) => o === "met").length;
  const slaMeasured = outcomes.filter((o) => o !== null).length;
  const open = callbacks.filter((c) => OPEN_STATUSES.includes(c.status));
  const overdue = open.filter((c) => {
    const due = ts(c.response_due_at);
    return c.status === "escalated" || (due !== null && due < now);
  }).length;

  // Per-staff breakdown.
  const rows = staffProfiles
    .map((s) => {
      const assigned = callbacks.filter((c) => c.assigned_to_member_id === s.id);
      const resolved = assigned.filter((c) => c.closed_at);
      const sla = assigned.map(slaOutcome);
      const met = sla.filter((o) => o === "met").length;
      const measured = sla.filter((o) => o !== null).length;
      const checkedIn = walkIns.filter(
        (w) => w.checked_in_by_member_id === s.id,
      ).length;
      const issued = receipts.filter((r) => r.issued_by_member_id === s.id);
      const checkouts = checkoutHandoffs.filter(
        (h) => h.status === "completed" && h.completedByMemberId === s.id,
      ).length;
      return {
        staff: s,
        claimed: assigned.length,
        resolved: resolved.length,
        slaRate: rate(met, measured),
        checkedIn,
        receiptCount: issued.length,
        receiptZar: issued.reduce((sum, r) => sum + r.amount_zar, 0),
        checkouts,
        active:
          assigned.length + checkedIn + issued.length + checkouts > 0,
      };
    })
    .filter((r) => r.staff.role === "reception" || r.active)
    .sort(
      (a, b) =>
        Number(b.staff.role === "reception") -
          Number(a.staff.role === "reception") ||
        a.staff.name.localeCompare(b.staff.name),
    );

  return (
    <div className="mx-auto max-w-5xl py-6">
      <p className="info">
        Operational and ROI figures only. No patient names, phone numbers or
        clinical notes appear on this page.
      </p>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="eyebrow">Recovered missed calls</span>
          <strong>{recovered.length}</strong>
          <small>
            {afterHours} after hours · est. potential revenue{" "}
            {formatZar(potentialRevenue)} (calls × default fee, not realised)
          </small>
        </div>

        <div className="kpi-card">
          <span className="eyebrow">Foot traffic</span>
          <strong>{booked + walkInCount}</strong>
          <small>
            {booked} appointments · {walkInCount} walk-ins
          </small>
          <SplitBar
            label={`Appointments ${booked}, walk-ins ${walkInCount}`}
            parts={[
              { value: booked, tone: "tl-aqua" },
              { value: walkInCount, tone: "tl-green" },
            ]}
          />
        </div>

        <div className="kpi-card">
          <span className="eyebrow">Payment mix &amp; receipts</span>
          <strong>{formatZar(totalReceipted)}</strong>
          <small>
            {receipts.length} receipt{receipts.length === 1 ? "" : "s"} ·{" "}
            {aid} medical aid · {cash} cash / private
            {unknownPay > 0 ? ` · ${unknownPay} unconfirmed` : ""}
          </small>
          <SplitBar
            label={`Medical aid ${aid}, cash or private ${cash}`}
            parts={[
              { value: aid, tone: "tl-aqua" },
              { value: cash, tone: "tl-green" },
            ]}
          />
          <small>
            Directory: {dirAid} medical aid · {dirCash} cash / private
          </small>
        </div>

        <div className="kpi-card">
          <span className="eyebrow">Callback SLA compliance</span>
          <strong>{rate(slaMet, slaMeasured)}</strong>
          <small>
            {slaMet} of {slaMeasured} resolved within SLA · {open.length} open ·{" "}
            {overdue} overdue
          </small>
        </div>
      </div>

      <h2>Per-receptionist activity</h2>
      <div className="overflow-x-auto">
        <table className="insights-table">
          <thead>
            <tr>
              <th>Staff member</th>
              <th className="num">Callbacks claimed / resolved</th>
              <th className="num">Within-SLA rate</th>
              <th className="num">Walk-ins checked in</th>
              <th className="num">Receipts issued</th>
              <th className="num">Checkouts completed</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6}>No staff activity recorded yet.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.staff.id}>
                <td>
                  <strong>{r.staff.name}</strong>
                  <small>
                    {r.staff.title || r.staff.role} ·{" "}
                    {r.staff.isActive ? "Active" : "Inactive"}
                  </small>
                </td>
                <td className="num">
                  {r.claimed} / {r.resolved}
                </td>
                <td className="num">{r.slaRate}</td>
                <td className="num">{r.checkedIn}</td>
                <td className="num">
                  {r.receiptCount}
                  <small>{formatZar(r.receiptZar)}</small>
                </td>
                <td className="num">{r.checkouts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
