import type { StaffProfile } from "../staff/profiles";
import type { AppointmentRow, CallbackRequestRow, CallLogRow } from "../supabase/types";

// Extra timestamps and alerts live only on the fictional in-memory ticket.
export type ReceptionTicket = CallbackRequestRow & {
  first_contact_at?: string;
  backup_member_id?: string | null;
  simulated_overdue?: boolean;
};

export function backupFor(ticket: ReceptionTicket, roster: Iterable<StaffProfile>) {
  const available = Array.from(roster).filter((p) =>
    p.clinicId === ticket.clinic_id && p.isActive && p.id !== ticket.assigned_to_member_id,
  );
  return available.find((p) => p.role === "reception") ??
    available.find((p) => p.role === "admin" || p.role === "owner") ?? null;
}

export function isResolved(ticket: ReceptionTicket) {
  return ticket.status === "confirmed_visit" || ticket.status === "closed";
}

export function isOverdue(ticket: ReceptionTicket, now: number) {
  if (isResolved(ticket) || ticket.status === "contacted") return false;
  return Boolean(ticket.escalated_at || ticket.status === "escalated" ||
    (ticket.response_due_at && Date.parse(ticket.response_due_at) <= now));
}

// A generic close (including a wrong number) is not evidence of a callback.
export function slaOutcome(ticket: ReceptionTicket): "met" | "missed" | null {
  const first = ticket.first_contact_at ??
    (ticket.status === "confirmed_visit" ? ticket.closed_at : null);
  if (!first || !ticket.response_due_at) return null;
  return !ticket.simulated_overdue && Date.parse(first) <= Date.parse(ticket.response_due_at)
    ? "met" : "missed";
}

export function receptionMetrics(
  appointments: AppointmentRow[], callbacks: ReceptionTicket[], calls: CallLogRow[], now: number,
) {
  const bookings = appointments.filter((a) => a.status === "confirmed" || a.status === "completed");
  const open = callbacks.filter((c) => !isResolved(c));
  const outcomes = callbacks.map(slaOutcome).filter((o) => o !== null);
  return {
    bookings: bookings.length,
    voiceBookings: bookings.filter((a) => a.source === "voice_ai").length,
    abandoned: calls.filter((c) => c.channel === "voice_ai" && c.outcome === "dropped").length,
    unresolved: open.length,
    overdue: open.filter((c) => isOverdue(c, now)).length,
    onTime: outcomes.filter((o) => o === "met").length,
    measured: outcomes.length,
  };
}
