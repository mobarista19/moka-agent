"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type {
  AppointmentRow,
  AuditEventRow,
  BookingMode,
  CallbackRequestRow,
  ClinicRow,
  WhatsAppMessageRow,
} from "@/lib/supabase/types";

const SANDBOX_CLINICS = [
  { id: "11111111-1111-4111-8111-111111111111", label: "Sandton Smile Dental (Sandbox)" },
  { id: "22222222-2222-4222-8222-222222222222", label: "Soweto Family GP (Sandbox)" },
] as const;

type AppointmentWithService = AppointmentRow & { service_name?: string };

function formatLocalSast(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-ZA", {
      timeZone: "Africa/Johannesburg",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function ReceptionDashboardPage() {
  const [clinicId, setClinicId] = useState<string>(SANDBOX_CLINICS[0].id);
  const [tab, setTab] = useState<"callbacks" | "appointments" | "settings">("callbacks");
  const [clinic, setClinic] = useState<ClinicRow | null>(null);
  const [callbacks, setCallbacks] = useState<CallbackRequestRow[]>([]);
  const [appointments, setAppointments] = useState<AppointmentWithService[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRow[]>([]);
  const [whatsappMessages, setWhatsappMessages] = useState<WhatsAppMessageRow[]>([]);
  const [mode, setMode] = useState<"demo" | "supabase">("demo");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Settings form state
  const [bookingMode, setBookingMode] = useState<BookingMode>("direct_booking");
  const [hasVoiceAi, setHasVoiceAi] = useState(true);
  const [slaMinutes, setSlaMinutes] = useState(60);
  const [transferNumber, setTransferNumber] = useState("");

  const headers = useCallback(
    () => ({
      "Content-Type": "application/json",
      "x-sandbox-clinic-id": clinicId,
    }),
    [clinicId],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cbRes, apptRes, settingsRes] = await Promise.all([
        fetch("/api/callbacks", { headers: headers() }),
        fetch("/api/appointments", { headers: headers() }),
        fetch("/api/clinic/settings", { headers: headers() }),
      ]);
      if (!cbRes.ok || !apptRes.ok || !settingsRes.ok) {
        setError("Could not load clinic data. Check login or sandbox clinic selection.");
        setLoading(false);
        return;
      }
      const cbJson = (await cbRes.json()) as { callbacks: CallbackRequestRow[]; mode: "demo" | "supabase" };
      const apptJson = (await apptRes.json()) as { appointments: AppointmentWithService[] };
      const setJson = (await settingsRes.json()) as {
        clinic: ClinicRow;
        auditEvents: AuditEventRow[];
        whatsappMessages: WhatsAppMessageRow[];
      };

      setCallbacks(cbJson.callbacks);
      setAppointments(apptJson.appointments);
      setClinic(setJson.clinic);
      setAuditEvents(setJson.auditEvents);
      setWhatsappMessages(setJson.whatsappMessages);
      setMode(cbJson.mode);

      setBookingMode(setJson.clinic.booking_mode);
      setHasVoiceAi(setJson.clinic.has_voice_ai);
      setSlaMinutes(setJson.clinic.default_callback_sla_minutes);
      setTransferNumber(setJson.clinic.direct_transfer_number_e164 ?? "");
    } catch {
      setError("Network error while loading dashboard.");
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function updateCallback(id: string, payload: { status?: string; claim?: boolean }) {
    setBanner(null);
    const res = await fetch(`/api/callbacks/${id}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setBanner("Callback ticket updated.");
      void loadAll();
    }
  }

  async function sendWhatsAppFollowup(id: string) {
    setBanner(null);
    const res = await fetch(`/api/callbacks/${id}/whatsapp-followup`, {
      method: "POST",
      headers: headers(),
    });
    if (res.ok) {
      const json = (await res.json()) as { dryRun?: boolean };
      setBanner(
        json.dryRun
          ? "Neutral WhatsApp follow-up recorded (sandbox dry-run — no real message sent)."
          : "Neutral WhatsApp follow-up sent via Meta Cloud API.",
      );
      void loadAll();
    }
  }

  async function updateAppointment(id: string, status: string) {
    setBanner(null);
    const res = await fetch(`/api/appointments/${id}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      setBanner(`Appointment marked ${status}.`);
      void loadAll();
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    setError(null);
    const res = await fetch("/api/clinic/settings", {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({
        bookingMode,
        hasVoiceAi,
        defaultCallbackSlaMinutes: Number(slaMinutes),
        directTransferNumberE164: transferNumber.trim() || null,
      }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "Could not save settings.");
    } else {
      setBanner("Clinic settings saved.");
      void loadAll();
    }
  }

  async function runEscalationSweep() {
    setBanner(null);
    const res = await fetch("/api/cron/sla-escalations", { method: "POST" });
    if (res.ok) {
      const json = (await res.json()) as { escalatedCount: number };
      setBanner(`Overdue SLA check complete: ${json.escalatedCount} ticket(s) escalated.`);
      void loadAll();
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link href="/" className="text-slate-600 hover:text-slate-900">
          ← Back to Sandbox Home
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/simulator" className="font-medium text-blue-700 hover:underline">
            Open Call &amp; WhatsApp Simulator
          </Link>
          {clinic && (
            <Link href={`/book/${clinic.slug}`} className="font-medium text-blue-700 hover:underline">
              Open Public Booking Page →
            </Link>
          )}
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-amber-700">
            {mode === "demo" ? "Local Sandbox Mode (Fictional Data)" : "Live Supabase Mode (RLS Enforced)"}
          </p>
          <h1 className="mt-1 text-2xl font-semibold">{clinic?.name ?? "Reception Dashboard"}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {mode === "demo" && (
            <select
              aria-label="Switch sandbox clinic"
              value={clinicId}
              onChange={(e) => setClinicId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
            >
              {SANDBOX_CLINICS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={runEscalationSweep}
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            Run Overdue SLA Check
          </button>
        </div>
      </div>

      {banner && (
        <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          {banner}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-900">{error}</div>
      )}

      <div className="mb-6 flex gap-2 border-b border-slate-200">
        {(
          [
            ["callbacks", `Callback Queue (${callbacks.length})`],
            ["appointments", `Live Appointments (${appointments.length})`],
            ["settings", "Clinic Settings & Audit Log"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
              tab === key
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading clinic records…</p>
      ) : tab === "callbacks" ? (
        <div className="space-y-3">
          {callbacks.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
              No callback requests for this clinic yet. Try the Call &amp; WhatsApp Simulator to create one.
            </p>
          ) : (
            callbacks.map((cb) => (
              <article
                key={cb.id}
                className={`rounded-xl border bg-white p-4 ${
                  cb.status === "escalated"
                    ? "border-red-300"
                    : cb.urgency_flag === "medication_staff_only"
                      ? "border-amber-300"
                      : "border-slate-200"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{cb.caller_name ?? "Unnamed Caller"}</h3>
                      <span className="text-xs text-slate-500">{cb.caller_phone_e164}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {cb.status}
                      </span>
                      {cb.urgency_flag === "medication_staff_only" && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          Medication — Staff Only
                        </span>
                      )}
                      {cb.status === "escalated" && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">
                          SLA Overdue
                        </span>
                      )}
                      {cb.is_after_hours && (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">
                          After Hours
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm text-slate-700">
                      <strong>Request:</strong> {cb.request_type.replace(/_/g, " ")} ·{" "}
                      <strong>Window:</strong> {cb.preferred_window ?? "—"} ·{" "}
                      <strong>Lang:</strong> {cb.preferred_language} ·{" "}
                      <strong>Source:</strong> {cb.source}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Due by (SAST): {formatLocalSast(cb.response_due_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {cb.status === "new" || cb.status === "escalated" ? (
                      <button
                        type="button"
                        onClick={() => updateCallback(cb.id, { claim: true, status: "claimed" })}
                        className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        Claim
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => updateCallback(cb.id, { status: "contacted" })}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                    >
                      Contacted
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCallback(cb.id, { status: "confirmed_visit" })}
                      className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      Confirmed Visit
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWhatsAppFollowup(cb.id)}
                      className="rounded-md border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100"
                    >
                      Neutral WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCallback(cb.id, { status: "closed" })}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      ) : tab === "appointments" ? (
        <div className="space-y-3">
          {appointments.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
              No appointments booked yet.
            </p>
          ) : (
            appointments.map((a) => (
              <article
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{formatLocalSast(a.starts_at)}</h3>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {a.status}
                    </span>
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">
                      {a.source}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    {a.patient_name} ({a.patient_phone_e164}) · {a.service_name ?? "Visit"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => updateAppointment(a.id, "completed")}
                    className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900"
                  >
                    Completed
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAppointment(a.id, "no_show")}
                    className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900"
                  >
                    No-show
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAppointment(a.id, "cancelled")}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel (frees slot)
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={saveSettings} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Clinic Packages &amp; Booking Mode</h2>

            <div>
              <label htmlFor="bookingMode" className="block text-sm font-medium text-slate-700">
                Booking mode
              </label>
              <select
                id="bookingMode"
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as BookingMode)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="direct_booking">Direct Live Booking (Moka is the clinic calendar)</option>
                <option value="callback_queue">Callback Request Queue (for external PMS like GoodX)</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={hasVoiceAi}
                onChange={(e) => setHasVoiceAi(e.target.checked)}
                className="rounded border-slate-300"
              />
              Enable Package 2: Voice AI Add-on (uncheck for Base WhatsApp Reception only)
            </label>

            <div>
              <label htmlFor="sla" className="block text-sm font-medium text-slate-700">
                Callback response SLA (minutes)
              </label>
              <input
                id="sla"
                type="number"
                min={5}
                max={1440}
                value={slaMinutes}
                onChange={(e) => setSlaMinutes(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="transfer" className="block text-sm font-medium text-slate-700">
                Direct staff transfer number (must differ from Twilio number {clinic?.twilio_number_e164 ?? ""})
              </label>
              <input
                id="transfer"
                type="tel"
                value={transferNumber}
                onChange={(e) => setTransferNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Save Settings
            </button>
          </form>

          <div className="space-y-4">
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-lg font-semibold">Zero-PII Audit Trail</h2>
              <p className="mt-1 text-xs text-slate-500">
                Logs IDs and event types only — personal names, phone numbers, and IDs are scrubbed automatically.
              </p>
              <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto text-xs">
                {auditEvents.length === 0 ? (
                  <li className="text-slate-500">No audit events yet in this session.</li>
                ) : (
                  auditEvents.map((ev) => (
                    <li key={ev.id} className="rounded border border-slate-100 bg-slate-50 p-2 font-mono">
                      <div>
                        <strong>{ev.event_type}</strong> · {formatLocalSast(ev.created_at)}
                      </div>
                      <div className="text-slate-600">{JSON.stringify(ev.metadata_no_pii)}</div>
                    </li>
                  ))
                )}
              </ul>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-lg font-semibold">Recent WhatsApp Activity ({whatsappMessages.length})</h2>
              <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs text-slate-700">
                {whatsappMessages.length === 0 ? (
                  <li className="text-slate-500">No WhatsApp messages recorded yet.</li>
                ) : (
                  whatsappMessages.map((m) => (
                    <li key={m.id} className="rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                      <strong>{m.direction}</strong> · {m.template_name ?? m.message_category} ·{" "}
                      {m.delivery_status} {m.detected_language ? `(${m.detected_language})` : ""}
                    </li>
                  ))
                )}
              </ul>
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
