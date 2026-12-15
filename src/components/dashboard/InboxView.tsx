"use client";

import { useEffect, useState } from "react";
import { StatusBadge, TrafficDot } from "@/components/ui";
import { IconInbox, IconMessage } from "@/components/icons";
import type { CallbackRequestRow } from "@/lib/supabase/types";
import { isOverdue, isResolved } from "@/lib/voice/dashboard";
import {
  type Dashboard,
  LANGUAGES,
  formatLocalSast,
  formatPaymentLabel,
} from "./useDashboard";
import { PgCount, SourceTile } from "./PageBits";

type Filter = "open" | "urgent" | "closed" | "all";

const FILTERS: readonly (readonly [Filter, string])[] = [
  ["open", "Open"],
  ["urgent", "Urgent or overdue"],
  ["closed", "Closed"],
  ["all", "All"],
];

function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function isUrgent(cb: CallbackRequestRow, now: number): boolean {
  if (isResolved(cb)) return false;
  return isOverdue(cb, now) || cb.urgency_flag !== "routine";
}

export default function InboxView({ model }: { model: Dashboard }) {
  const {
    callbacks,
    staffProfiles,
    pmsEnabled,
    pmsLabel,
    updateCallback,
    sendWhatsAppFollowup,
    copyForPms,
  } = model;
  const [filter, setFilter] = useState<Filter>("open");
  const now = useNow();

  const counts: Record<Filter, number> = {
    open: callbacks.filter((c) => !isResolved(c)).length,
    urgent: callbacks.filter((c) => isUrgent(c, now)).length,
    closed: callbacks.filter(isResolved).length,
    all: callbacks.length,
  };

  const visible = callbacks
    .filter((c) => {
      if (filter === "open") return !isResolved(c);
      if (filter === "urgent") return isUrgent(c, now);
      if (filter === "closed") return isResolved(c);
      return true;
    })
    .sort((a, b) => {
      if (isResolved(a) !== isResolved(b)) return isResolved(a) ? 1 : -1;
      if (!isResolved(a)) {
        const dueA = a.response_due_at ? Date.parse(a.response_due_at) : Infinity;
        const dueB = b.response_due_at ? Date.parse(b.response_due_at) : Infinity;
        return dueA - dueB;
      }
      return Date.parse(b.updated_at) - Date.parse(a.updated_at);
    });

  const staffName = (memberId: string | null): string | null =>
    memberId ? (staffProfiles.find((p) => p.id === memberId)?.name ?? null) : null;

  return (
    <div className="pg pg-inbox">
      <div className="pg-tabs" role="group" aria-label="Inbox filter">
        {FILTERS.map(([key, name]) => (
          <button
            key={key}
            type="button"
            className="pg-tab"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            <span>{name}</span>
            <PgCount n={counts[key]} alert={key === "urgent"} />
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="pg-empty">
          <span className="pg-tile pg-tile-lg tone-neutral" aria-hidden="true">
            <IconInbox size={16} />
          </span>
          <p className="empty">
            {callbacks.length === 0
              ? "No callback requests yet. Run a test in the simulator to create one."
              : "No callbacks match this filter."}
          </p>
        </div>
      ) : (
        <div className="pg-list">
        {visible.map((cb) => {
          const resolved = isResolved(cb);
          const claim = cb.status === "new" ||
            (cb.status === "escalated" && cb.assigned_to_member_id !== model.activeStaffId);
          const overdue = isOverdue(cb, now);
          const assignee = staffName(cb.assigned_to_member_id);
          const backup = staffName(cb.backup_member_id ?? null);
          const medication = cb.urgency_flag === "medication_staff_only";
          const voice = cb.source === "voice_ai";
          const language = LANGUAGES.find((l) => l.code === cb.preferred_language)?.label;
          return (
            <div key={cb.id} className="op-row" style={{ flexWrap: "wrap" }}>
              <SourceTile source={cb.source}>
                <TrafficDot tone={resolved ? "green" : "red"} />
              </SourceTile>
              <div className="grow" style={{ flexBasis: "min(310px, 100% - 52px)" }}>
                <div className="line">
                  <strong>{cb.caller_name ?? "Callback request"}</strong>
                  <code>{cb.caller_phone_e164}</code>
                  <StatusBadge
                    tone={
                      cb.status === "confirmed_visit"
                        ? "success"
                        : cb.status === "escalated"
                          ? "danger"
                          : ""
                    }
                  >
                    {cb.status.replaceAll("_", " ")}
                  </StatusBadge>
                  {medication && <StatusBadge tone="warning">Staff only</StatusBadge>}
                  {cb.payment_type !== "unknown" && (
                    <StatusBadge>{formatPaymentLabel(cb.payment_type, cb.medical_aid_scheme)}</StatusBadge>
                  )}
                  {overdue && <StatusBadge tone="danger">
                    {cb.simulated_overdue ? "Overdue demo" : "SLA Overdue"}
                  </StatusBadge>}
                  {cb.is_after_hours && <StatusBadge>After Hours</StatusBadge>}
                </div>
                <small>
                  {voice ? "Moka voice" : cb.source === "whatsapp" ? "WhatsApp" : "Reception"}
                  {" · "}{assignee ? `Assigned to ${assignee}` : "Reception queue"}
                  {cb.response_due_at && ` · Due ${formatLocalSast(cb.response_due_at)} SAST`}
                  {cb.closed_at && ` · Closed ${formatLocalSast(cb.closed_at)} SAST`}
                </small>
                {cb.escalated_at && (
                  <small>
                    {backup ? `Backup alert · ${backup}` : "No active backup · notify practice manager"}
                    {` · ${formatLocalSast(cb.escalated_at)} SAST`}
                  </small>
                )}
                {cb.staff_note ? (
                  <small className="staff-note" title="Handoff for reception">
                    <IconMessage size={12} />
                    <span>{cb.staff_note}</span>
                  </small>
                ) : (
                  <small>
                    {cb.request_type.replaceAll("_", " ")} · {cb.preferred_window ?? "Any time"}
                    {` · ${language ?? cb.preferred_language}`}
                    {!resolved && " · Reception to call back"}
                  </small>
                )}
              </div>
              <div className="actions">
                {!resolved && claim && (
                  <button
                    type="button"
                    onClick={() =>
                      void updateCallback(cb.id, { claim: true, status: "claimed" })
                    }
                  >
                    Claim
                  </button>
                )}
                {!resolved && cb.status !== "contacted" && (
                  <button
                    type="button"
                    onClick={() => void updateCallback(cb.id, { status: "contacted" })}
                  >
                    Contacted
                  </button>
                )}
                {model.mode === "demo" && voice && cb.status === "claimed" &&
                  !cb.escalated_at && cb.response_due_at && !overdue && (
                  <button type="button" onClick={() => void model.runEscalationSweep(cb.id)}>
                    Simulate overdue
                  </button>
                )}
                {!resolved && !medication && (
                  <button
                    type="button"
                    onClick={() =>
                      void updateCallback(cb.id, { status: "confirmed_visit" })
                    }
                  >
                    Confirmed Visit
                  </button>
                )}
                {!resolved && !voice && !medication && (
                  <button type="button" onClick={() => void sendWhatsAppFollowup(cb.id)}>
                    Neutral WhatsApp
                  </button>
                )}
                {pmsEnabled && !medication && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyForPms({
                        patientName: cb.caller_name ?? "Unnamed Caller",
                        phoneE164: cb.caller_phone_e164,
                        paymentType: cb.payment_type,
                        medicalAidScheme: cb.medical_aid_scheme,
                        visitLabel: `Callback — ${cb.request_type.replaceAll("_", " ")}`,
                        slotLabelSast: cb.preferred_window,
                        source: cb.source,
                      })
                    }
                  >
                    {`Copy for ${pmsLabel}`}
                  </button>
                )}
                {!resolved && (
                  <button
                    type="button"
                    onClick={() => void updateCallback(cb.id, { status: "closed" })}
                  >
                    Close
                  </button>
                )}
              </div>
            </div>
          );
        })}
        </div>
      )}
    </div>
  );
}
