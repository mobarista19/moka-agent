"use client";
import { canViewPracticeNav } from "@/lib/staff/profiles";
import { receptionMetrics, slaOutcome } from "@/lib/voice/dashboard";
import { type Dashboard, formatZar } from "./useDashboard";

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
  } = model;

  if (!canViewPracticeNav(role)) {
    return (
      <div role="alert" className="notice danger">
        <strong>Access restricted.</strong> Practice insights are available to
        the owner, clinicians and admin only. Reception cannot open this page.
      </div>
    );
  }

  const stats = receptionMetrics(appointments, callbacks, callLogs, Date.now());

  // Foot traffic.
  const booked = stats.bookings;
  const walkInCount = walkIns.length;

  // Payment mix across visits (appointments + walk-ins).
  const visitPay = [...appointments, ...walkIns].map((v) => v.payment_type);
  const aid = visitPay.filter((p) => p === "medical_aid").length;
  const cash = visitPay.filter((p) => p === "cash").length;
  const unknownPay = visitPay.length - aid - cash;
  const dirAid = patients.filter((p) => p.payment_type === "medical_aid").length;
  const dirCash = patients.filter((p) => p.payment_type === "cash").length;
  const totalReceipted = receipts.reduce((sum, r) => sum + r.amount_zar, 0);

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
        Bookings count confirmed and completed appointments. Callback timing
        uses the first recorded contact against its response target.
      </p>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="eyebrow">Voice bookings</span>
          <strong>{stats.voiceBookings}</strong>
          <small>
            {stats.abandoned} abandoned voice calls in the latest {callLogs.length} call logs
          </small>
        </div>

        <div className="kpi-card">
          <span className="eyebrow">Bookings &amp; walk-ins</span>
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
          <span className="eyebrow">On-time callbacks</span>
          <strong>{rate(stats.onTime, stats.measured)}</strong>
          <small>
            {stats.onTime} of {stats.measured} on time · {stats.unresolved} unresolved ·{" "}
            {stats.overdue} overdue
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
