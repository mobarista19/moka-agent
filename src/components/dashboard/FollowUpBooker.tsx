"use client";

import { useEffect, useState } from "react";
import { IconChevronRight } from "@/components/icons";
import { Button, TrafficDot } from "@/components/ui";
import { formatIsoDateShort } from "@/lib/clinical/follow-up";
import type { DayAvailability } from "@/lib/clinical/follow-up";
import type { PaymentType } from "@/lib/supabase/types";
import type { Dashboard, WeekAvailability } from "./useDashboard";

/** Adds whole days to a "YYYY-MM-DD" string (calendar maths, no time zone). */
function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d! + days));
  return date.toISOString().slice(0, 10);
}

function pickDefaultDay(days: DayAvailability[], dueDate: string | null): string | null {
  const due = dueDate ? days.find((d) => d.date === dueDate && d.freeSlots.length > 0) : null;
  if (due) return due.date;
  // Nearest day to the due date that still has room.
  const withRoom = days.filter((d) => d.freeSlots.length > 0);
  if (withRoom.length === 0) return null;
  if (!dueDate) return withRoom[0]!.date;
  const dueMs = Date.parse(dueDate);
  return withRoom.reduce((best, d) =>
    Math.abs(Date.parse(d.date) - dueMs) < Math.abs(Date.parse(best.date) - dueMs) ? d : best,
  ).date;
}

export interface FollowUpBookerProps {
  model: Dashboard;
  patient: {
    name: string;
    phoneE164: string;
    paymentType?: PaymentType;
    medicalAidScheme?: string | null;
  };
  /** "YYYY-MM-DD" the doctor wants the follow-up around; opens on that week. */
  dueDate: string | null;
  checkoutHandoffId?: string | null;
  onBooked?: (booking: { appointmentId: string; startsAt: string; labelSast: string }) => void;
  onClose?: () => void;
}

/**
 * Week calendar for booking a follow-up with the patient present: each day
 * shows how full the practice is (traffic-light bar), tapping a day lists the
 * open times, and one more tap books it.
 */
export default function FollowUpBooker({
  model,
  patient,
  dueDate,
  checkoutHandoffId,
  onBooked,
  onClose,
}: FollowUpBookerProps) {
  const { loadWeekAvailability, bookFollowUpSlot } = model;
  const [anchor, setAnchor] = useState<string | null>(dueDate);
  const [week, setWeek] = useState<WeekAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [alternatives, setAlternatives] = useState<Array<{ startsAt: string; labelSast: string }>>([]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const target = anchor ?? new Date().toISOString().slice(0, 10);
    void loadWeekAvailability(target).then((w) => {
      if (cancelled) return;
      setWeek(w);
      setLoading(false);
      setSelectedSlot(null);
      setSelectedDay(w ? pickDefaultDay(w.days, dueDate) : null);
    });
    return () => {
      cancelled = true;
    };
    // loadWeekAvailability is recreated each render; the anchor drives loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, reloadKey]);

  const day = week?.days.find((d) => d.date === selectedDay) ?? null;
  const slot = day?.freeSlots.find((s) => s.startsAt === selectedSlot) ?? null;
  const canGoBack = week ? week.weekStart > week.today : false;

  async function confirm(startsAtIso: string) {
    if (booking) return;
    setBooking(true);
    const result = await bookFollowUpSlot({
      patientName: patient.name,
      patientPhoneE164: patient.phoneE164,
      startsAtIso,
      paymentType: patient.paymentType,
      medicalAidScheme: patient.medicalAidScheme ?? null,
      checkoutHandoffId: checkoutHandoffId ?? null,
    });
    setBooking(false);
    if (result.ok) {
      setAlternatives([]);
      onBooked?.(result);
    } else {
      setAlternatives(result.alternatives);
      setReloadKey((k) => k + 1);
    }
  }

  return (
    <div className="fu-booker" aria-label={`Book follow-up for ${patient.name}`}>
      <div className="fu-head">
        <button
          type="button"
          className="fu-nav"
          aria-label="Previous week"
          disabled={!week || !canGoBack || loading}
          onClick={() => week && setAnchor(shiftIsoDate(week.weekStart, -7))}
        >
          <span style={{ display: "inline-flex", transform: "rotate(180deg)" }}>
            <IconChevronRight size={14} />
          </span>
        </button>
        <span className="fu-week">
          {week ? `Week of ${formatIsoDateShort(week.weekStart)}` : "Loading week…"}
        </span>
        <button
          type="button"
          className="fu-nav"
          aria-label="Next week"
          disabled={!week || loading}
          onClick={() => week && setAnchor(shiftIsoDate(week.weekStart, 7))}
        >
          <IconChevronRight size={14} />
        </button>
        <span className="grow" />
        {dueDate && <small className="fu-due">Due around {formatIsoDateShort(dueDate)}</small>}
      </div>

      <div className="fu-days" role="group" aria-label="Days this week">
        {(week?.days ?? []).map((d) => {
          const isDue = d.date === dueDate;
          const full = d.isOpen && d.freeSlots.length === 0;
          const [dow, dom] = d.label.split(" ");
          return (
            <button
              key={d.date}
              type="button"
              className={`fu-day${isDue ? " is-due" : ""}`}
              aria-pressed={selectedDay === d.date}
              disabled={!d.isOpen || full || loading}
              title={
                d.isOpen
                  ? `${d.label}: ${d.booked} of ${d.capacity} slots booked`
                  : `${d.label}: closed`
              }
              onClick={() => {
                setSelectedDay(d.date);
                setSelectedSlot(null);
              }}
            >
              <span className="fu-dow">{dow}</span>
              <span className="fu-dom">{dom}</span>
              {d.isOpen ? (
                <>
                  <span className="fu-bar" aria-hidden>
                    <span
                      className={`fu-fill tl-${d.tone}`}
                      style={{ width: `${Math.max(6, Math.round(d.load * 100))}%` }}
                    />
                  </span>
                  <small>{full ? "Full" : `${d.booked}/${d.capacity}`}</small>
                </>
              ) : (
                <small>Closed</small>
              )}
            </button>
          );
        })}
      </div>

      {!loading && day && (
        <div>
          <div className="line">
            <TrafficDot tone={day.tone} size="sm" />
            <small style={{ margin: 0 }}>
              {day.label} · {day.booked} booked · {day.freeSlots.length} open
              {week ? ` · ${week.service.name}` : ""}
            </small>
          </div>
          <div className="chip-row" role="group" aria-label={`Open times on ${day.label}`}>
            {day.freeSlots.map((s) => (
              <button
                key={s.startsAt}
                type="button"
                className="chip-btn"
                aria-pressed={selectedSlot === s.startsAt}
                onClick={() => setSelectedSlot(s.startsAt)}
              >
                {s.timeLabel}
              </button>
            ))}
          </div>
        </div>
      )}
      {!loading && week && !day && (
        <small>No open times this week — try the next week.</small>
      )}

      {alternatives.length > 0 && (
        <div>
          <small>That time was just taken. Next open times:</small>
          <div className="chip-row">
            {alternatives.map((a) => (
              <button
                key={a.startsAt}
                type="button"
                className="chip-btn"
                disabled={booking}
                onClick={() => void confirm(a.startsAt)}
              >
                {a.labelSast}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="actions">
        <Button disabled={!slot || booking} onClick={() => slot && void confirm(slot.startsAt)}>
          {booking
            ? "Booking…"
            : slot && day
              ? `Book ${day.label} at ${slot.timeLabel}`
              : "Pick a day and time"}
        </Button>
        {onClose && (
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
