"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatForVericlaimClipboard,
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
  ReceiptPaymentMethod,
  WalkInPriority,
  WalkInQueueRow,
  WhatsAppMessageRow,
} from "@/lib/supabase/types";

const SANDBOX_CLINICS = [
  { id: "11111111-1111-4111-8111-111111111111", label: "Sandton Smile Dental" },
  { id: "22222222-2222-4222-8222-222222222222", label: "Soweto Family GP" },
] as const;

type SandboxRole = "owner" | "reception";
type TabKey =
  | "callbacks"
  | "appointments"
  | "walkins"
  | "patients"
  | "receipts"
  | "settings";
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
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
  }).format(amount);
}

export default function useDashboard() {
  const [clinicId, setClinicId] = useState<string>(SANDBOX_CLINICS[0].id);
  const [role, setRole] = useState<SandboxRole>("owner");
  const [tab, setTab] = useState<TabKey>("callbacks");
  const [clinic, setClinic] = useState<ClinicRow | null>(null);
  const [callbacks, setCallbacks] = useState<CallbackRequestRow[]>([]);
  const [appointments, setAppointments] = useState<AppointmentWithService[]>(
    [],
  );
  const [walkIns, setWalkIns] = useState<WalkInQueueRow[]>([]);
  const [patients, setPatients] = useState<PatientItem[]>([]);
  const [receipts, setReceipts] = useState<CashReceiptRow[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRow[]>([]);
  const [whatsappMessages, setWhatsappMessages] = useState<
    WhatsAppMessageRow[]
  >([]);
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
  const [selectedPatient, setSelectedPatient] = useState<PatientItem | null>(
    null,
  );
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

  const [modal, setModal] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("clinic") === "soweto-family-gp")
      setClinicId(SANDBOX_CLINICS[1].id);
    if (q.get("view") === "appointments") setTab("appointments");
  }, []);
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
  ): Promise<{
    ok: boolean;
    status: number;
    json: Partial<T> & { error?: string };
  }> {
    try {
      const res = await fetch(path, {
        method,
        headers: headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<T> & {
        error?: string;
      };
      return { ok: res.ok, status: res.status, json };
    } catch {
      return {
        ok: false,
        status: 0,
        json: { error: "Network error." } as unknown as Partial<T> & {
          error?: string;
        },
      };
    }
  }

  function flash(message: string) {
    setError(null);
    setModal(false);
    setBanner(message);
    window.setTimeout(
      () => setBanner((cur) => (cur === message ? null : cur)),
      4000,
    );
  }

  function fail(message: string) {
    setBanner(null);
    setError(message);
  }

  const request = useRef(0);
  const loadAll = useCallback(
    async (showSpinner = true) => {
      const current = ++request.current;
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const patientsUrl = appliedSearchRef.current
          ? `/api/patients?q=${encodeURIComponent(appliedSearchRef.current)}`
          : "/api/patients";
        const [cbRes, apptRes, settingsRes, walkRes, receiptRes, patientRes] =
          await Promise.all([
            fetch("/api/callbacks", { headers: headers() }),
            fetch("/api/appointments", { headers: headers() }),
            fetch("/api/clinic/settings", { headers: headers() }),
            fetch("/api/walk-ins", { headers: headers() }),
            fetch("/api/receipts", { headers: headers() }),
            fetch(patientsUrl, { headers: headers() }),
          ]);
        if (current !== request.current) return;
        if (!cbRes.ok || !apptRes.ok || !settingsRes.ok) {
          setError(
            "Could not load clinic data. Check login or sandbox clinic selection.",
          );
          return;
        }
        const cbJson = (await cbRes.json()) as {
          callbacks: CallbackRequestRow[];
          mode: "demo" | "supabase";
        };
        const apptJson = (await apptRes.json()) as {
          appointments: AppointmentWithService[];
        };
        const setJson = (await settingsRes.json()) as {
          clinic: ClinicRow;
          auditEvents: AuditEventRow[];
          whatsappMessages: WhatsAppMessageRow[];
        };

        const [walk, ledger, directory] = await Promise.all([
          walkRes.ok ? walkRes.json() : null,
          receiptRes.ok ? receiptRes.json() : null,
          patientRes.ok ? patientRes.json() : null,
        ]);
        if (current !== request.current) return;
        setCallbacks(cbJson.callbacks);
        setAppointments(apptJson.appointments);
        setClinic(setJson.clinic);
        setAuditEvents(setJson.auditEvents);
        setWhatsappMessages(setJson.whatsappMessages);
        setMode(cbJson.mode);

        setWalkIns(walk?.walkIns ?? []);
        setReceipts(ledger?.receipts ?? []);
        setPatients(directory?.patients ?? []);

        setBookingMode(setJson.clinic.booking_mode);
        setHasVoiceAi(setJson.clinic.has_voice_ai);
        setSlaMinutes(setJson.clinic.default_callback_sla_minutes);
        setTransferNumber(setJson.clinic.direct_transfer_number_e164 ?? "");
        setPmsName(setJson.clinic.pms_name);
        setPmsPortalUrl(setJson.clinic.pms_portal_url ?? "");
        setConsultFee(setJson.clinic.default_consult_fee_zar);
      } catch {
        if (current === request.current)
          setError("Network error while loading dashboard.");
      } finally {
        if (current === request.current) setLoading(false);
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
        const res = await fetch(
          `/api/patients/${encodeURIComponent(patientId)}/notes`,
          { headers: headers() },
        );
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
    setLoading(true);
    setClinic(null);
    setCallbacks([]);
    setPatients([]);
    setReceipts([]);
    setAppointments([]);
    setWalkIns([]);
    setBanner(null);
    setPWhatsapp(false);
    setPPay("cash");
    setWiPay("cash");
    setPScheme(SA_MEDICAL_AID_SCHEMES[0]);
    setWiScheme(SA_MEDICAL_AID_SCHEMES[0]);
    setPLang("en");
    setWiPriority("standard");
    setRcDescription("Consultation fee");
    setRcMethod("cash");
    setVisitSummary("");
    setFollowUpPlan("");
    setWiName("");
    setWiPhone("+27");
    setPName("");
    setPPhone("+27");
    setGName("");
    setGPhone("+27");
    setGRelationship("");
    setRcName("");
    setRcPhone("");
    setSelectedPatient(null);
    setNotes([]);
    setNotesStatus("idle");
    setRcAmount(null);
    appliedSearchRef.current = "";
    setPatientSearch("");
  }

  // ---- Callbacks ---------------------------------------------------------

  async function updateCallback(
    id: string,
    payload: { status?: string; claim?: boolean },
  ) {
    const r = await call(`/api/callbacks/${id}`, "PATCH", payload);
    if (r.ok) {
      flash("Callback ticket updated.");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not update callback ticket.");
    }
  }

  async function sendWhatsAppFollowup(id: string) {
    const r = await call<{ dryRun: boolean }>(
      `/api/callbacks/${id}/whatsapp-followup`,
      "POST",
    );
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
      flash(
        `Receipt ${r.json.receipt.receipt_number} issued — ${formatZar(r.json.receipt.amount_zar)} cash.`,
      );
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
      flash(
        `Receipt ${r.json.receipt.receipt_number} issued — ${formatZar(r.json.receipt.amount_zar)}.`,
      );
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

  async function updateWalkIn(
    id: string,
    status: "in_consult" | "done" | "left",
  ) {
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
      fail(
        "Enter both the guardian's name and phone number, or leave both blank.",
      );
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
      guardianRelationship: hasGuardianName
        ? gRelationship.trim() || null
        : null,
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
    if (p.id === selectedPatient?.id) return;
    setNotes([]);
    setNotesStatus("loading");
    setVisitSummary("");
    setFollowUpPlan("");
    setSelectedPatient(p);
  }

  async function saveNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPatient) return;
    const r = await call(
      `/api/patients/${encodeURIComponent(selectedPatient.id)}/notes`,
      "POST",
      {
        visitSummary: visitSummary.trim(),
        followUpPlan: followUpPlan.trim() || null,
      },
    );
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
      fail(
        r.status === 403
          ? "Access denied (403). Only the owner can save settings."
          : (r.json.error ?? "Could not save settings."),
      );
    }
  }

  async function runEscalationSweep() {
    const r = await call<{ escalatedCount: number }>(
      "/api/cron/sla-escalations",
      "POST",
    );
    if (r.ok) {
      flash(
        `Overdue SLA check complete: ${r.json.escalatedCount ?? 0} ticket(s) escalated.`,
      );
      void refresh();
    } else {
      fail(r.json.error ?? "Could not run SLA check.");
    }
  }

  const portalUrl = sanitisePmsPortalUrl(clinic?.pms_portal_url);
  const waitingCount = walkIns.filter((w) => w.status === "waiting").length;
  const defaultFee = clinic?.default_consult_fee_zar ?? 0;
  return {
    clinicId,
    modal,
    setModal,
    role,
    setRole,
    tab,
    setTab,
    clinic,
    callbacks,
    appointments,
    walkIns,
    patients,
    receipts,
    auditEvents,
    whatsappMessages,
    mode,
    loading,
    banner,
    error,
    setError,
    busyKey,
    bookingMode,
    setBookingMode,
    hasVoiceAi,
    setHasVoiceAi,
    slaMinutes,
    setSlaMinutes,
    transferNumber,
    setTransferNumber,
    pmsName,
    setPmsName,
    pmsPortalUrl,
    setPmsPortalUrl,
    consultFee,
    setConsultFee,
    wiName,
    setWiName,
    wiPhone,
    setWiPhone,
    wiPay,
    setWiPay,
    wiScheme,
    setWiScheme,
    wiPriority,
    setWiPriority,
    patientSearch,
    setPatientSearch,
    pName,
    setPName,
    pPhone,
    setPPhone,
    pLang,
    setPLang,
    pPay,
    setPPay,
    pScheme,
    setPScheme,
    pWhatsapp,
    setPWhatsapp,
    gName,
    setGName,
    gPhone,
    setGPhone,
    gRelationship,
    setGRelationship,
    selectedPatient,
    notes,
    setNotes,
    notesStatus,
    setNotesStatus,
    visitSummary,
    setVisitSummary,
    followUpPlan,
    setFollowUpPlan,
    rcName,
    setRcName,
    rcPhone,
    setRcPhone,
    rcDescription,
    setRcDescription,
    rcAmount,
    setRcAmount,
    rcMethod,
    setRcMethod,
    resetForClinicSwitch,
    updateCallback,
    sendWhatsAppFollowup,
    updateAppointment,
    sendReminders,
    copyForVericlaim,
    issueReceipt,
    submitReceiptForm,
    submitWalkIn,
    updateWalkIn,
    searchPatients,
    submitPatient,
    selectPatient,
    saveNote,
    saveSettings,
    runEscalationSweep,
    portalUrl,
    waitingCount,
    defaultFee,
    appliedSearchRef,
  };
}
export type Dashboard = ReturnType<typeof useDashboard>;
export {
  SANDBOX_CLINICS,
  PRIORITY_LABELS,
  LANGUAGES,
  RECEIPT_METHODS,
  formatLocalSast,
  formatZar,
};
export { formatPaymentLabel } from "@/lib/pms/adapter";
export type { SandboxRole, BookingMode, WalkInPriority, ReceiptPaymentMethod };
