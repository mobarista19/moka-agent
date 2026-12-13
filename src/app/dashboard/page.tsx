"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatForVericlaimClipboard,
  formatPaymentLabel,
  SA_MEDICAL_AID_SCHEMES,
  sanitisePmsPortalUrl,
  type VericlaimCopyInput,
} from "@/lib/pms/adapter";
import type {
  AppointmentRow,
  AuditEventRow,
  BookingMode,
  CallbackRequestRow,
  CashReceiptRow,
  ClinicRow,
  GuardianRow,
  PatientRow,
  PaymentType,
  ReceiptPaymentMethod,
  WalkInPriority,
  WalkInQueueRow,
  WhatsAppMessageRow,
} from "@/lib/supabase/types";

const SANDBOX_CLINICS = [
  { id: "11111111-1111-4111-8111-111111111111", label: "Sandton Smile Dental (Sandbox)" },
  { id: "22222222-2222-4222-8222-222222222222", label: "Soweto Family GP (Sandbox)" },
] as const;

type SandboxRole = "owner" | "reception";
type TabKey = "callbacks" | "appointments" | "walkins" | "patients" | "settings";
type NotesStatus = "idle" | "loading" | "ok" | "forbidden" | "error";

type AppointmentWithService = AppointmentRow & { service_name?: string };
type PatientItem = PatientRow & { guardians: GuardianRow[] };

/** Matches the GET /api/patients/[id]/notes contract (clinician/owner only). */
type ClinicalNoteItem = {
  id: string;
  clinic_id: string;
  patient_id: string;
  author_member_id: string | null;
  author_name: string;
  visit_summary: string;
  follow_up_plan: string | null;
  created_at: string;
};

const PRIORITY_LABELS: Record<WalkInPriority, string> = {
  standard: "Standard",
  priority_child_elderly: "Child / Elderly",
  urgent_triage: "Urgent Triage",
};

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "zu", label: "isiZulu" },
  { code: "xh", label: "isiXhosa" },
  { code: "af", label: "Afrikaans" },
  { code: "st", label: "Sesotho" },
  { code: "tn", label: "Setswana" },
] as const;

const RECEIPT_METHODS: Array<{ value: ReceiptPaymentMethod; label: string }> = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "snapscan", label: "SnapScan" },
  { value: "eft", label: "EFT" },
];

const inputCls = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const btnPrimary =
  "rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50";
const btnOutline =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50";
const btnVeri =
  "rounded-md border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-900 hover:bg-violet-100";
const btnReceipt =
  "rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50";
const cardCls = "rounded-xl border border-slate-200 bg-white p-4";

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

function formatZar(amount: number): string {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(amount);
}

function PaymentBadge({ type, scheme }: { type: PaymentType; scheme: string | null }) {
  const tone =
    type === "cash"
      ? "bg-emerald-50 text-emerald-800"
      : type === "medical_aid"
        ? "bg-indigo-50 text-indigo-800"
        : "bg-slate-100 text-slate-600";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{formatPaymentLabel(type, scheme)}</span>
  );
}

function PaymentPicker({
  idPrefix,
  type,
  scheme,
  onType,
  onScheme,
}: {
  idPrefix: string;
  type: "cash" | "medical_aid";
  scheme: string;
  onType: (t: "cash" | "medical_aid") => void;
  onScheme: (s: string) => void;
}) {
  return (
    <div>
      <span className="block text-sm font-medium text-slate-700">Payment</span>
      <div className="mt-1 grid grid-cols-2 gap-2">
        {(
          [
            ["cash", "Cash / Private Pay"],
            ["medical_aid", "Medical Aid"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={type === value}
            onClick={() => onType(value)}
            className={`rounded-lg border px-3 py-2 text-sm font-medium transition ${
              type === value
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {type === "medical_aid" && (
        <div className="mt-2">
          <label htmlFor={`${idPrefix}-scheme`} className="block text-xs font-medium text-slate-600">
            Scheme (name only — no membership numbers)
          </label>
          <select
            id={`${idPrefix}-scheme`}
            value={scheme}
            onChange={(e) => onScheme(e.target.value)}
            className={inputCls}
          >
            {SA_MEDICAL_AID_SCHEMES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

export default function ReceptionDashboardPage() {
  const [clinicId, setClinicId] = useState<string>(SANDBOX_CLINICS[0].id);
  const [role, setRole] = useState<SandboxRole>("owner");
  const [tab, setTab] = useState<TabKey>("callbacks");
  const [clinic, setClinic] = useState<ClinicRow | null>(null);
  const [callbacks, setCallbacks] = useState<CallbackRequestRow[]>([]);
  const [appointments, setAppointments] = useState<AppointmentWithService[]>([]);
  const [walkIns, setWalkIns] = useState<WalkInQueueRow[]>([]);
  const [patients, setPatients] = useState<PatientItem[]>([]);
  const [receipts, setReceipts] = useState<CashReceiptRow[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRow[]>([]);
  const [whatsappMessages, setWhatsappMessages] = useState<WhatsAppMessageRow[]>([]);
  const [mode, setMode] = useState<"demo" | "supabase">("demo");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Settings form state
  const [bookingMode, setBookingMode] = useState<BookingMode>("direct_booking");
  const [hasVoiceAi, setHasVoiceAi] = useState(true);
  const [slaMinutes, setSlaMinutes] = useState(60);
  const [transferNumber, setTransferNumber] = useState("");
  const [pmsName, setPmsName] = useState("VeriClaim");
  const [pmsPortalUrl, setPmsPortalUrl] = useState("");
  const [consultFee, setConsultFee] = useState(0);

  // Walk-in check-in form
  const [wiName, setWiName] = useState("");
  const [wiPhone, setWiPhone] = useState("+27");
  const [wiPay, setWiPay] = useState<"cash" | "medical_aid">("cash");
  const [wiScheme, setWiScheme] = useState<string>(SA_MEDICAL_AID_SCHEMES[0]);
  const [wiPriority, setWiPriority] = useState<WalkInPriority>("standard");

  // Patient directory
  const [patientSearch, setPatientSearch] = useState("");
  const appliedSearchRef = useRef("");
  const [pName, setPName] = useState("");
  const [pPhone, setPPhone] = useState("+27");
  const [pLang, setPLang] = useState<string>("en");
  const [pPay, setPPay] = useState<"cash" | "medical_aid">("cash");
  const [pScheme, setPScheme] = useState<string>(SA_MEDICAL_AID_SCHEMES[0]);
  const [pWhatsapp, setPWhatsapp] = useState(false);
  const [gName, setGName] = useState("");
  const [gPhone, setGPhone] = useState("+27");
  const [gRelationship, setGRelationship] = useState("");

  // Clinical notes
  const [selectedPatient, setSelectedPatient] = useState<PatientItem | null>(null);
  const [notes, setNotes] = useState<ClinicalNoteItem[]>([]);
  const [notesStatus, setNotesStatus] = useState<NotesStatus>("idle");
  const [visitSummary, setVisitSummary] = useState("");
  const [followUpPlan, setFollowUpPlan] = useState("");
  const notesRequestRef = useRef(0);

  // Receipt form (amount null = use the clinic's default consult fee)
  const [rcName, setRcName] = useState("");
  const [rcPhone, setRcPhone] = useState("");
  const [rcDescription, setRcDescription] = useState("Consultation fee");
  const [rcAmount, setRcAmount] = useState<string | null>(null);
  const [rcMethod, setRcMethod] = useState<ReceiptPaymentMethod>("cash");

  const headers = useCallback(
    () => ({
      "Content-Type": "application/json",
      "x-sandbox-clinic-id": clinicId,
      "x-sandbox-role": role,
    }),
    [clinicId, role],
  );

  async function call<T extends object = Record<string, never>>(
    path: string,
    method: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; json: Partial<T> & { error?: string } }> {
    try {
      const res = await fetch(path, {
        method,
        headers: headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
      return { ok: res.ok, status: res.status, json };
    } catch {
      return { ok: false, status: 0, json: { error: "Network error." } as unknown as Partial<T> & { error?: string } };
    }
  }

  function flash(message: string) {
    setError(null);
    setBanner(message);
    window.setTimeout(() => setBanner((cur) => (cur === message ? null : cur)), 4000);
  }

  function fail(message: string) {
    setBanner(null);
    setError(message);
  }

  const loadAll = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const patientsUrl = appliedSearchRef.current
          ? `/api/patients?q=${encodeURIComponent(appliedSearchRef.current)}`
          : "/api/patients";
        const [cbRes, apptRes, settingsRes, walkRes, receiptRes, patientRes] = await Promise.all([
          fetch("/api/callbacks", { headers: headers() }),
          fetch("/api/appointments", { headers: headers() }),
          fetch("/api/clinic/settings", { headers: headers() }),
          fetch("/api/walk-ins", { headers: headers() }),
          fetch("/api/receipts", { headers: headers() }),
          fetch(patientsUrl, { headers: headers() }),
        ]);
        if (!cbRes.ok || !apptRes.ok || !settingsRes.ok) {
          setError("Could not load clinic data. Check login or sandbox clinic selection.");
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

        setWalkIns(walkRes.ok ? ((await walkRes.json()) as { walkIns: WalkInQueueRow[] }).walkIns : []);
        setReceipts(receiptRes.ok ? ((await receiptRes.json()) as { receipts: CashReceiptRow[] }).receipts : []);
        setPatients(patientRes.ok ? ((await patientRes.json()) as { patients: PatientItem[] }).patients : []);

        setBookingMode(setJson.clinic.booking_mode);
        setHasVoiceAi(setJson.clinic.has_voice_ai);
        setSlaMinutes(setJson.clinic.default_callback_sla_minutes);
        setTransferNumber(setJson.clinic.direct_transfer_number_e164 ?? "");
        setPmsName(setJson.clinic.pms_name);
        setPmsPortalUrl(setJson.clinic.pms_portal_url ?? "");
        setConsultFee(setJson.clinic.default_consult_fee_zar);
      } catch {
        setError("Network error while loading dashboard.");
      } finally {
        setLoading(false);
      }
    },
    [headers],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadNotes = useCallback(
    async (patientId: string) => {
      const requestId = ++notesRequestRef.current;
      setNotesStatus("loading");
      try {
        const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/notes`, { headers: headers() });
        if (requestId !== notesRequestRef.current) return;
        if (res.status === 403) {
          setNotes([]);
          setNotesStatus("forbidden");
          return;
        }
        if (!res.ok) {
          setNotes([]);
          setNotesStatus("error");
          return;
        }
        const json = (await res.json()) as { notes: ClinicalNoteItem[] };
        if (requestId !== notesRequestRef.current) return;
        setNotes(json.notes);
        setNotesStatus("ok");
      } catch {
        if (requestId === notesRequestRef.current) setNotesStatus("error");
      }
    },
    [headers],
  );

  // Re-check notes whenever the selected patient, clinic or role changes.
  useEffect(() => {
    if (selectedPatient) void loadNotes(selectedPatient.id);
  }, [selectedPatient, loadNotes]);

  const refresh = () => loadAll(false);

  function resetForClinicSwitch(nextClinicId: string) {
    setClinicId(nextClinicId);
    setSelectedPatient(null);
    setNotes([]);
    setNotesStatus("idle");
    setRcAmount(null);
    appliedSearchRef.current = "";
    setPatientSearch("");
  }

  // ---- Callbacks ---------------------------------------------------------

  async function updateCallback(id: string, payload: { status?: string; claim?: boolean }) {
    const r = await call(`/api/callbacks/${id}`, "PATCH", payload);
    if (r.ok) {
      flash("Callback ticket updated.");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not update callback ticket.");
    }
  }

  async function sendWhatsAppFollowup(id: string) {
    const r = await call<{ dryRun: boolean }>(`/api/callbacks/${id}/whatsapp-followup`, "POST");
    if (r.ok) {
      flash(
        r.json.dryRun
          ? "Neutral WhatsApp follow-up recorded (sandbox dry-run — no real message sent)."
          : "Neutral WhatsApp follow-up sent via Meta Cloud API.",
      );
      void refresh();
    } else {
      fail(r.json.error ?? "Could not send WhatsApp follow-up.");
    }
  }

  // ---- Appointments ------------------------------------------------------

  async function updateAppointment(id: string, status: string) {
    const r = await call(`/api/appointments/${id}`, "PATCH", { status });
    if (r.ok) {
      flash(`Appointment marked ${status}.`);
      void refresh();
    } else {
      fail(r.json.error ?? "Could not update appointment.");
    }
  }

  async function sendReminders(appointmentId?: string) {
    setBusyKey(appointmentId ? `remind-${appointmentId}` : "remind-batch");
    const r = await call<{ sentCount: number; dryRun: boolean }>(
      "/api/appointments/reminders",
      "POST",
      appointmentId ? { appointmentId } : {},
    );
    setBusyKey(null);
    if (!r.ok) {
      fail(r.json.error ?? "Could not send reminders.");
      return;
    }
    const sent = r.json.sentCount ?? 0;
    if (sent === 0) {
      flash("No reminders sent — nothing upcoming and un-reminded was found.");
    } else {
      flash(
        `Sent ${sent} WhatsApp reminder${sent === 1 ? "" : "s"}${
          r.json.dryRun ? " (sandbox dry-run — no real message sent)" : ""
        }.`,
      );
    }
    void refresh();
  }

  // ---- VeriClaim bridge --------------------------------------------------

  async function copyForVericlaim(input: VericlaimCopyInput) {
    try {
      await navigator.clipboard.writeText(formatForVericlaimClipboard(input));
      flash("Copied for VeriClaim!");
    } catch {
      fail("Could not copy — your browser blocked clipboard access.");
    }
  }

  // ---- Receipts ----------------------------------------------------------

  async function issueReceipt(opts: {
    key: string;
    patientName: string;
    phone?: string | null;
    appointmentId?: string;
    walkInId?: string;
  }) {
    if (!clinic) return;
    setBusyKey(opts.key);
    const r = await call<{ receipt: CashReceiptRow }>("/api/receipts", "POST", {
      patientName: opts.patientName,
      patientPhoneE164: opts.phone ?? null,
      appointmentId: opts.appointmentId ?? null,
      walkInId: opts.walkInId ?? null,
      description: "Consultation fee",
      amountZar: clinic.default_consult_fee_zar,
      paymentMethod: "cash",
    });
    setBusyKey(null);
    if (r.ok && r.json.receipt) {
      flash(`Receipt ${r.json.receipt.receipt_number} issued — ${formatZar(r.json.receipt.amount_zar)} cash.`);
      void refresh();
    } else {
      fail(r.json.error ?? "Could not issue receipt.");
    }
  }

  async function submitReceiptForm(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(rcAmount ?? clinic?.default_consult_fee_zar ?? 0);
    setBusyKey("receipt-form");
    const r = await call<{ receipt: CashReceiptRow }>("/api/receipts", "POST", {
      patientName: rcName,
      patientPhoneE164: rcPhone.trim() || null,
      description: rcDescription,
      amountZar: amount,
      paymentMethod: rcMethod,
    });
    setBusyKey(null);
    if (r.ok && r.json.receipt) {
      flash(`Receipt ${r.json.receipt.receipt_number} issued — ${formatZar(r.json.receipt.amount_zar)}.`);
      setRcName("");
      setRcPhone("");
      setRcAmount(null);
      void refresh();
    } else {
      fail(r.json.error ?? "Could not issue receipt.");
    }
  }

  // ---- Walk-ins ----------------------------------------------------------

  async function submitWalkIn(e: React.FormEvent) {
    e.preventDefault();
    const r = await call("/api/walk-ins", "POST", {
      patientName: wiName,
      patientPhoneE164: wiPhone.trim(),
      paymentType: wiPay,
      medicalAidScheme: wiPay === "medical_aid" ? wiScheme : null,
      priority: wiPriority,
    });
    if (r.ok) {
      flash(`${wiName.trim()} checked in to the walk-in queue.`);
      setWiName("");
      setWiPhone("+27");
      setWiPriority("standard");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not check in walk-in patient.");
    }
  }

  async function updateWalkIn(id: string, status: "in_consult" | "done" | "left") {
    const r = await call(`/api/walk-ins/${id}`, "PATCH", { status });
    if (r.ok) {
      flash(`Walk-in marked ${status.replace("_", " ")}.`);
      void refresh();
    } else {
      fail(r.json.error ?? "Could not update walk-in.");
    }
  }

  // ---- Patients & notes --------------------------------------------------

  async function searchPatients(e: React.FormEvent) {
    e.preventDefault();
    appliedSearchRef.current = patientSearch.trim();
    await refresh();
  }

  async function submitPatient(e: React.FormEvent) {
    e.preventDefault();
    const hasGuardianName = gName.trim().length > 0;
    const hasGuardianPhone = gPhone.trim().length > 3;
    if (hasGuardianName !== hasGuardianPhone) {
      fail("Enter both the guardian's name and phone number, or leave both blank.");
      return;
    }
    const r = await call("/api/patients", "POST", {
      fullName: pName,
      phoneE164: pPhone.trim(),
      preferredLanguage: pLang,
      paymentType: pPay,
      medicalAidScheme: pPay === "medical_aid" ? pScheme : null,
      whatsappOptIn: pWhatsapp,
      guardianName: hasGuardianName ? gName.trim() : null,
      guardianPhoneE164: hasGuardianName ? gPhone.trim() : null,
      guardianRelationship: hasGuardianName ? gRelationship.trim() || null : null,
    });
    if (r.ok) {
      flash(`${pName.trim()} saved to the patient directory.`);
      setPName("");
      setPPhone("+27");
      setGName("");
      setGPhone("+27");
      setGRelationship("");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not save patient.");
    }
  }

  function selectPatient(p: PatientItem) {
    setVisitSummary("");
    setFollowUpPlan("");
    setSelectedPatient(p);
  }

  async function saveNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPatient) return;
    const r = await call(`/api/patients/${encodeURIComponent(selectedPatient.id)}/notes`, "POST", {
      visitSummary: visitSummary.trim(),
      followUpPlan: followUpPlan.trim() || null,
    });
    if (r.status === 403) {
      setNotes([]);
      setNotesStatus("forbidden");
      return;
    }
    if (!r.ok) {
      fail(r.json.error ?? "Could not save clinical note.");
      return;
    }
    flash("Clinical note saved.");
    setVisitSummary("");
    setFollowUpPlan("");
    void loadNotes(selectedPatient.id);
  }

  // ---- Settings ----------------------------------------------------------

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const r = await call("/api/clinic/settings", "PATCH", {
      bookingMode,
      hasVoiceAi,
      defaultCallbackSlaMinutes: Number(slaMinutes),
      directTransferNumberE164: transferNumber.trim() || null,
      pmsName: pmsName.trim() || "VeriClaim",
      pmsPortalUrl: pmsPortalUrl.trim() || null,
      defaultConsultFeeZar: Number(consultFee),
    });
    if (r.ok) {
      flash("Clinic settings saved.");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not save settings.");
    }
  }

  async function runEscalationSweep() {
    const r = await call<{ escalatedCount: number }>("/api/cron/sla-escalations", "POST");
    if (r.ok) {
      flash(`Overdue SLA check complete: ${r.json.escalatedCount ?? 0} ticket(s) escalated.`);
      void refresh();
    } else {
      fail(r.json.error ?? "Could not run SLA check.");
    }
  }

  const portalUrl = sanitisePmsPortalUrl(clinic?.pms_portal_url);
  const waitingCount = walkIns.filter((w) => w.status === "waiting").length;
  const defaultFee = clinic?.default_consult_fee_zar ?? 0;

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
          {portalUrl && (
            <a
              href={portalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-violet-700 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-800"
            >
              Open {clinic?.pms_name || "VeriClaim"} ↗
            </a>
          )}
          {mode === "demo" && (
            <>
              <select
                aria-label="Switch sandbox clinic"
                value={clinicId}
                onChange={(e) => resetForClinicSwitch(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
              >
                {SANDBOX_CLINICS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Switch sandbox role"
                value={role}
                onChange={(e) => setRole(e.target.value as SandboxRole)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
              >
                <option value="owner">Role: Owner / Clinician</option>
                <option value="reception">Role: Reception</option>
              </select>
            </>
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

      <div className="mb-6 flex gap-2 overflow-x-auto border-b border-slate-200">
        {(
          [
            ["callbacks", `Callback Queue (${callbacks.length})`],
            ["appointments", `Live Appointments (${appointments.length})`],
            ["walkins", `Walk-In Queue (${waitingCount} waiting)`],
            ["patients", "Patients, Notes & Receipts"],
            ["settings", "Clinic Settings & VeriClaim Bridge"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition ${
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
                      <PaymentBadge type={cb.payment_type} scheme={cb.medical_aid_scheme} />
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
                        className={btnPrimary}
                      >
                        Claim
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => updateCallback(cb.id, { status: "contacted" })}
                      className={btnOutline}
                    >
                      Contacted
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCallback(cb.id, { status: "confirmed_visit" })}
                      className={btnReceipt}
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
                      onClick={() =>
                        copyForVericlaim({
                          patientName: cb.caller_name ?? "Unnamed Caller",
                          phoneE164: cb.caller_phone_e164,
                          paymentType: cb.payment_type,
                          medicalAidScheme: cb.medical_aid_scheme,
                          visitLabel: `Callback — ${cb.request_type.replace(/_/g, " ")}`,
                          slotLabelSast: cb.preferred_window,
                          source: cb.source,
                        })
                      }
                      className={btnVeri}
                    >
                      Copy for VeriClaim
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm text-slate-600">
              Neutral WhatsApp reminders (clinic name + time only — no clinical details) for upcoming, confirmed
              appointments.
            </p>
            <button
              type="button"
              disabled={busyKey === "remind-batch"}
              onClick={() => sendReminders()}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {busyKey === "remind-batch" ? "Sending…" : "Send Batch WhatsApp Reminders"}
            </button>
          </div>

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
                    <PaymentBadge type={a.payment_type} scheme={a.medical_aid_scheme} />
                    {a.reminder_sent_at && (
                      <span
                        title={`Reminder sent ${formatLocalSast(a.reminder_sent_at)}`}
                        className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900"
                      >
                        Reminded
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    {a.patient_name} ({a.patient_phone_e164}) · {a.service_name ?? "Visit"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.status === "confirmed" && !a.reminder_sent_at && (
                    <button
                      type="button"
                      disabled={busyKey === `remind-${a.id}`}
                      onClick={() => sendReminders(a.id)}
                      className="rounded-md border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                    >
                      Remind
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      copyForVericlaim({
                        patientName: a.patient_name,
                        phoneE164: a.patient_phone_e164,
                        paymentType: a.payment_type,
                        medicalAidScheme: a.medical_aid_scheme,
                        visitLabel: a.service_name ?? "Visit",
                        slotLabelSast: formatLocalSast(a.starts_at),
                        source: a.source,
                      })
                    }
                    className={btnVeri}
                  >
                    Copy for VeriClaim
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `receipt-appt-${a.id}`}
                    onClick={() =>
                      issueReceipt({
                        key: `receipt-appt-${a.id}`,
                        patientName: a.patient_name,
                        phone: a.patient_phone_e164,
                        appointmentId: a.id,
                      })
                    }
                    className={btnReceipt}
                  >
                    Issue Cash Receipt ({formatZar(defaultFee)})
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAppointment(a.id, "completed")}
                    className={btnReceipt}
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
      ) : tab === "walkins" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <form onSubmit={submitWalkIn} className="h-fit space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Quick Walk-In Check-In</h2>
            <div>
              <label htmlFor="wi-name" className="block text-sm font-medium text-slate-700">
                Name
              </label>
              <input
                id="wi-name"
                required
                type="text"
                value={wiName}
                onChange={(e) => setWiName(e.target.value)}
                placeholder="e.g. Thandi Mokoena"
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="wi-phone" className="block text-sm font-medium text-slate-700">
                Phone (international format)
              </label>
              <input
                id="wi-phone"
                required
                type="tel"
                value={wiPhone}
                onChange={(e) => setWiPhone(e.target.value)}
                placeholder="+27821234567"
                className={inputCls}
              />
            </div>
            <PaymentPicker
              idPrefix="wi"
              type={wiPay}
              scheme={wiScheme}
              onType={setWiPay}
              onScheme={setWiScheme}
            />
            <div>
              <label htmlFor="wi-priority" className="block text-sm font-medium text-slate-700">
                Priority
              </label>
              <select
                id="wi-priority"
                value={wiPriority}
                onChange={(e) => setWiPriority(e.target.value as WalkInPriority)}
                className={inputCls}
              >
                <option value="standard">Standard</option>
                <option value="priority_child_elderly">Child or Elderly</option>
                <option value="urgent_triage">Urgent Triage</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Check In
            </button>
          </form>

          <div className="space-y-3">
            {walkIns.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
                Nobody in the walk-in queue yet. Use the check-in form to add a patient.
              </p>
            ) : (
              walkIns.map((w) => (
                <article
                  key={w.id}
                  className={`${cardCls} ${
                    w.priority === "urgent_triage" && w.status === "waiting" ? "border-red-300" : ""
                  } ${w.status === "done" || w.status === "left" ? "opacity-70" : ""}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{w.patient_name}</h3>
                        <span className="text-xs text-slate-500">{w.patient_phone_e164}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            w.status === "waiting"
                              ? "bg-amber-100 text-amber-900"
                              : w.status === "in_consult"
                                ? "bg-blue-100 text-blue-900"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {w.status.replace("_", " ")}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            w.priority === "urgent_triage"
                              ? "bg-red-100 text-red-900"
                              : w.priority === "priority_child_elderly"
                                ? "bg-orange-100 text-orange-900"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {PRIORITY_LABELS[w.priority]}
                        </span>
                        <PaymentBadge type={w.payment_type} scheme={w.medical_aid_scheme} />
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Checked in (SAST): {formatLocalSast(w.checked_in_at)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {w.status === "waiting" && (
                        <button type="button" onClick={() => updateWalkIn(w.id, "in_consult")} className={btnPrimary}>
                          Start Consult
                        </button>
                      )}
                      {(w.status === "waiting" || w.status === "in_consult") && (
                        <>
                          <button type="button" onClick={() => updateWalkIn(w.id, "done")} className={btnReceipt}>
                            Done
                          </button>
                          <button type="button" onClick={() => updateWalkIn(w.id, "left")} className={btnOutline}>
                            Left
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          copyForVericlaim({
                            patientName: w.patient_name,
                            phoneE164: w.patient_phone_e164,
                            paymentType: w.payment_type,
                            medicalAidScheme: w.medical_aid_scheme,
                            visitLabel: `Walk-in (${PRIORITY_LABELS[w.priority]})`,
                            slotLabelSast: formatLocalSast(w.checked_in_at),
                            source: "walk_in",
                          })
                        }
                        className={btnVeri}
                      >
                        Copy for VeriClaim
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `receipt-walk-${w.id}`}
                        onClick={() =>
                          issueReceipt({
                            key: `receipt-walk-${w.id}`,
                            patientName: w.patient_name,
                            phone: w.patient_phone_e164,
                            walkInId: w.id,
                          })
                        }
                        className={btnReceipt}
                      >
                        Issue Cash Receipt ({formatZar(defaultFee)})
                      </button>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      ) : tab === "patients" ? (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Paperless Patient Directory */}
            <section className="space-y-4">
              <div className={cardCls}>
                <h2 className="text-lg font-semibold">Paperless Patient Directory</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Admin details only — names, phones, payment type and scheme name. No ID or membership numbers.
                </p>
                <form onSubmit={searchPatients} className="mt-3 flex gap-2">
                  <input
                    type="search"
                    aria-label="Search patients by name or phone"
                    value={patientSearch}
                    onChange={(e) => setPatientSearch(e.target.value)}
                    placeholder="Search name or phone…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button type="submit" className={btnPrimary}>
                    Search
                  </button>
                </form>

                <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto">
                  {patients.length === 0 ? (
                    <li className="text-sm text-slate-500">
                      {appliedSearchRef.current ? "No patients match that search." : "No patients saved yet."}
                    </li>
                  ) : (
                    patients.map((p) => (
                      <li
                        key={p.id}
                        className={`rounded-lg border p-3 ${
                          selectedPatient?.id === p.id ? "border-slate-900 bg-slate-50" : "border-slate-200"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{p.full_name}</span>
                          <span className="text-xs text-slate-500">{p.phone_e164}</span>
                          <PaymentBadge type={p.payment_type} scheme={p.medical_aid_scheme} />
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {LANGUAGES.find((l) => l.code === p.preferred_language)?.label ?? p.preferred_language}
                          </span>
                        </div>
                        {p.guardians.length > 0 && (
                          <p className="mt-1 text-xs text-slate-600">
                            <strong>Guardian:</strong>{" "}
                            {p.guardians
                              .map(
                                (g) =>
                                  `${g.guardian_name}${g.relationship ? ` (${g.relationship})` : ""} · ${g.phone_e164}`,
                              )
                              .join("; ")}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" onClick={() => selectPatient(p)} className={btnOutline}>
                            Open Visit Notes
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              copyForVericlaim({
                                patientName: p.full_name,
                                phoneE164: p.phone_e164,
                                paymentType: p.payment_type,
                                medicalAidScheme: p.medical_aid_scheme,
                                source: "patient_directory",
                              })
                            }
                            className={btnVeri}
                          >
                            Copy for VeriClaim
                          </button>
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </div>

              <form onSubmit={submitPatient} className={`${cardCls} space-y-3`}>
                <h3 className="font-semibold">Add Patient</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="p-name" className="block text-sm font-medium text-slate-700">
                      Full name
                    </label>
                    <input
                      id="p-name"
                      required
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="p-phone" className="block text-sm font-medium text-slate-700">
                      Phone (international)
                    </label>
                    <input
                      id="p-phone"
                      required
                      type="tel"
                      value={pPhone}
                      onChange={(e) => setPPhone(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="p-lang" className="block text-sm font-medium text-slate-700">
                    Preferred language
                  </label>
                  <select id="p-lang" value={pLang} onChange={(e) => setPLang(e.target.value)} className={inputCls}>
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                <PaymentPicker idPrefix="p" type={pPay} scheme={pScheme} onType={setPPay} onScheme={setPScheme} />
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={pWhatsapp}
                    onChange={(e) => setPWhatsapp(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Patient agreed to neutral WhatsApp messages
                </label>

                <details className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <summary className="cursor-pointer text-sm font-medium text-slate-700">
                    Minor? Add Parent / Guardian (optional)
                  </summary>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="g-name" className="block text-xs font-medium text-slate-600">
                        Guardian name
                      </label>
                      <input
                        id="g-name"
                        value={gName}
                        onChange={(e) => setGName(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor="g-phone" className="block text-xs font-medium text-slate-600">
                        Guardian phone
                      </label>
                      <input
                        id="g-phone"
                        type="tel"
                        value={gPhone}
                        onChange={(e) => setGPhone(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor="g-rel" className="block text-xs font-medium text-slate-600">
                        Relationship
                      </label>
                      <input
                        id="g-rel"
                        value={gRelationship}
                        onChange={(e) => setGRelationship(e.target.value)}
                        placeholder="Mother, Father…"
                        className={inputCls}
                      />
                    </div>
                  </div>
                </details>

                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Save Patient
                </button>
              </form>
            </section>

            {/* Clinician-only visit notes */}
            <section className={`${cardCls} h-fit space-y-3`}>
              <h2 className="text-lg font-semibold">Clinician-Only Visit Notes</h2>
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <strong>POPIA notice:</strong> Clinical notes are medical records — restricted to doctors/owners only,
                and recommended for clinic-PC local hosting in SA.
              </div>

              {!selectedPatient ? (
                <p className="text-sm text-slate-500">
                  Choose a patient and press <strong>Open Visit Notes</strong> to view or add their notes.
                  {role === "reception" && " (You are in the Reception role — notes will be locked.)"}
                </p>
              ) : (
                <>
                  <p className="text-sm">
                    Patient: <strong>{selectedPatient.full_name}</strong>
                  </p>

                  {notesStatus === "loading" && <p className="text-sm text-slate-500">Checking access…</p>}

                  {notesStatus === "forbidden" && (
                    <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
                      <strong>Access denied (403).</strong> Reception staff cannot view or write clinical notes. Switch
                      the role to <em>Owner / Clinician</em> to open them.
                    </div>
                  )}

                  {notesStatus === "error" && (
                    <p className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
                      Could not load clinical notes.
                    </p>
                  )}

                  {notesStatus === "ok" && (
                    <>
                      <form onSubmit={saveNote} className="space-y-3">
                        <div>
                          <label htmlFor="note-summary" className="block text-sm font-medium text-slate-700">
                            Visit summary
                          </label>
                          <textarea
                            id="note-summary"
                            required
                            rows={4}
                            value={visitSummary}
                            onChange={(e) => setVisitSummary(e.target.value)}
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label htmlFor="note-follow" className="block text-sm font-medium text-slate-700">
                            Follow-up plan (optional)
                          </label>
                          <textarea
                            id="note-follow"
                            rows={2}
                            value={followUpPlan}
                            onChange={(e) => setFollowUpPlan(e.target.value)}
                            className={inputCls}
                          />
                        </div>
                        <button
                          type="submit"
                          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                        >
                          Save Clinical Note
                        </button>
                      </form>

                      <ul className="max-h-72 space-y-2 overflow-y-auto">
                        {notes.length === 0 ? (
                          <li className="text-sm text-slate-500">No notes for this patient yet.</li>
                        ) : (
                          notes.map((n) => (
                            <li key={n.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                              <p className="text-xs text-slate-500">
                                {n.author_name} · {formatLocalSast(n.created_at)}
                              </p>
                              <p className="mt-1 whitespace-pre-wrap">{n.visit_summary}</p>
                              {n.follow_up_plan && (
                                <p className="mt-1 whitespace-pre-wrap text-slate-700">
                                  <strong>Follow-up:</strong> {n.follow_up_plan}
                                </p>
                              )}
                            </li>
                          ))
                        )}
                      </ul>
                    </>
                  )}
                </>
              )}
            </section>
          </div>

          {/* Receipts */}
          <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <form onSubmit={submitReceiptForm} className={`${cardCls} h-fit space-y-3`}>
              <h2 className="text-lg font-semibold">Cash / Card / SnapScan Receipt</h2>
              <div>
                <label htmlFor="rc-name" className="block text-sm font-medium text-slate-700">
                  Patient name
                </label>
                <input
                  id="rc-name"
                  required
                  value={rcName}
                  onChange={(e) => setRcName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="rc-phone" className="block text-sm font-medium text-slate-700">
                  Phone (optional)
                </label>
                <input
                  id="rc-phone"
                  type="tel"
                  value={rcPhone}
                  onChange={(e) => setRcPhone(e.target.value)}
                  placeholder="+27821234567"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="rc-desc" className="block text-sm font-medium text-slate-700">
                  Description
                </label>
                <input
                  id="rc-desc"
                  value={rcDescription}
                  onChange={(e) => setRcDescription(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rc-amount" className="block text-sm font-medium text-slate-700">
                    Amount (ZAR)
                  </label>
                  <input
                    id="rc-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={rcAmount ?? String(defaultFee)}
                    onChange={(e) => setRcAmount(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="rc-method" className="block text-sm font-medium text-slate-700">
                    Method
                  </label>
                  <select
                    id="rc-method"
                    value={rcMethod}
                    onChange={(e) => setRcMethod(e.target.value as ReceiptPaymentMethod)}
                    className={inputCls}
                  >
                    {RECEIPT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={busyKey === "receipt-form"}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Issue Receipt
              </button>
            </form>

            <div className={cardCls}>
              <h3 className="font-semibold">Issued Receipts ({receipts.length})</h3>
              <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto">
                {receipts.length === 0 ? (
                  <li className="text-sm text-slate-500">No receipts issued yet.</li>
                ) : (
                  receipts.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm"
                    >
                      <div>
                        <p className="font-mono text-xs font-semibold">{r.receipt_number}</p>
                        <p>
                          {r.patient_name} · <span className="text-slate-600">{r.description}</span>
                        </p>
                        <p className="text-xs text-slate-500">{formatLocalSast(r.issued_at)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium uppercase text-slate-700">
                          {r.payment_method}
                        </span>
                        <strong>{formatZar(r.amount_zar)}</strong>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </section>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={saveSettings} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Clinic Packages &amp; Booking Mode</h2>
            <p className="text-xs text-slate-500">
              Owner-only. Switch the role to Reception and press Save to see the lock in action.
            </p>

            <div>
              <label htmlFor="bookingMode" className="block text-sm font-medium text-slate-700">
                Booking mode
              </label>
              <select
                id="bookingMode"
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as BookingMode)}
                className={inputCls}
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
                className={inputCls}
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
                className={inputCls}
              />
            </div>

            <div className="space-y-4 border-t border-slate-100 pt-4">
              <h3 className="font-semibold">VeriClaim Quick-Bridge &amp; Fees</h3>
              <div>
                <label htmlFor="pmsName" className="block text-sm font-medium text-slate-700">
                  PMS name
                </label>
                <input
                  id="pmsName"
                  value={pmsName}
                  onChange={(e) => setPmsName(e.target.value)}
                  placeholder="VeriClaim"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="pmsUrl" className="block text-sm font-medium text-slate-700">
                  PMS portal URL
                </label>
                <input
                  id="pmsUrl"
                  type="url"
                  value={pmsPortalUrl}
                  onChange={(e) => setPmsPortalUrl(e.target.value)}
                  placeholder="https://www.vericlaim.co.za"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="fee" className="block text-sm font-medium text-slate-700">
                  Default consultation fee (ZAR)
                </label>
                <input
                  id="fee"
                  type="number"
                  min={0}
                  step="0.01"
                  value={consultFee}
                  onChange={(e) => setConsultFee(Number(e.target.value))}
                  className={inputCls}
                />
              </div>
            </div>

            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Save Settings
            </button>
          </form>

          <div className="space-y-4">
            <section className="rounded-xl border border-violet-200 bg-violet-50 p-5 text-sm text-violet-950">
              <h2 className="text-lg font-semibold">About the VeriClaim Bridge</h2>
              <p className="mt-2">
                <strong>Level 1 (live now):</strong> the purple <em>Open {pmsName || "VeriClaim"}</em> button in the top
                bar and the <em>Copy for VeriClaim</em> buttons let reception paste patient details into VeriClaim
                without retyping.
              </p>
              <p className="mt-2">
                <strong>Level 2 (later):</strong> a direct connection needs VeriClaim&apos;s partner API. Ask them at{" "}
                <strong>technical@vericlaim.co.za</strong>. Until then, nothing syncs automatically.
              </p>
            </section>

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
