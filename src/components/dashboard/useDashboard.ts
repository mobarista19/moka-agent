"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isResolved, type ReceptionTicket } from "@/lib/voice/dashboard";
import {
  formatForPmsClipboard,
  isPmsEnabled,
  resolvePmsPreset,
  SA_MEDICAL_AID_SCHEMES,
  SA_PMS_PRESETS,
  sanitisePmsPortalUrl,
  type PmsCopyInput,
  type PmsPresetId,
} from "@/lib/pms/adapter";
import type {
  CheckoutHandoffCard,
  CreateCheckoutHandoffInput,
} from "@/lib/clinical/checkout-handoff";
import type { PreferredPharmacy } from "@/lib/clinical/sa-pharmacies";
import type { DayAvailability } from "@/lib/clinical/follow-up";
import type { InvoiceChannel } from "@/lib/billing/invoice-sender";
import {
  getVisibleNavTabs,
  type DashboardTabKey,
  type StaffProfile,
} from "@/lib/staff/profiles";
import {
  BROADCAST_REASONS,
  type BroadcastReason,
} from "@/lib/broadcast/messages";
import { newlyLateRooms, newlyReadyRooms, type SendInTarget } from "@/lib/rooms/rooms";
import type {
  AppointmentRow,
  AuditEventRow,
  BookingMode,
  CallLogRow,
  CashReceiptRow,
  ClinicRow,
  GuardianRow,
  MemberRole,
  PaymentType,
  PatientRow,
  ReceiptPaymentMethod,
  RoomRow,
  RoomStatus,
  WalkInPriority,
  WalkInQueueRow,
  WhatsAppMessageRow,
} from "@/lib/supabase/types";

const SANDBOX_CLINICS = [
  { id: "22222222-2222-4222-8222-222222222222", label: "Soweto Family GP" },
  { id: "11111111-1111-4111-8111-111111111111", label: "Sandton Smile Dental" },
] as const;

type SandboxRole = MemberRole;
type TabKey = DashboardTabKey;
type DashboardModal = "walkin" | "patient" | "receipt" | "broadcast" | null;

/** Pop-up notifications for reception, driven by room changes. */
export type RoomToast =
  | { key: string; kind: "ready"; roomId: string }
  | { key: string; kind: "late"; roomId: string; minutes: number };

/** What the Message patients dialog opens with (e.g. from the running-late toast). */
export interface BroadcastPreset {
  reason: BroadcastReason;
  doctorId: string | null;
  delayMinutes: number;
}

export interface SendBroadcastInput {
  reason: BroadcastReason;
  clinicianMemberId: string | null;
  delayMinutes: number;
  appointmentIds: string[];
  shiftTimes: boolean;
  repliesToInbox: boolean;
  ownText?: string;
}

const TAB_KEYS: readonly TabKey[] = [
  "home",
  "inbox",
  "today",
  "schedule",
  "patients",
  "codes",
  "scripts",
  "notes",
  "insights",
  "settings",
];
const LEGACY_VIEW_ALIASES: Readonly<Record<string, TabKey>> = {
  callbacks: "inbox",
  appointments: "schedule",
};

function parseTabParam(value: string | null): TabKey | null {
  if (!value) return null;
  const alias = LEGACY_VIEW_ALIASES[value];
  if (alias) return alias;
  return (TAB_KEYS as readonly string[]).includes(value)
    ? (value as TabKey)
    : null;
}

const DEFAULT_STAFF_ID = "staff-gp-molefe";
const SIDEBAR_STORAGE_KEY = "moka.sidebar.collapsed";
const NONE_PMS_NAME = SA_PMS_PRESETS.none.name;

function pmsTemplateKey(clinicId: string): string {
  return `moka.pms.template.${clinicId}`;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private mode etc.) — preference just won't persist.
  }
}

/** Picks the clinic's first active owner, else its first active profile. */
function pickDefaultStaff(profiles: readonly StaffProfile[]): StaffProfile | null {
  const active = profiles.filter((p) => p.isActive);
  return active.find((p) => p.role === "owner") ?? active[0] ?? null;
}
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
  const [fallbackRole, setFallbackRole] = useState<MemberRole>("owner");
  const [tab, setTab] = useState<TabKey>("home");
  const [clinic, setClinic] = useState<ClinicRow | null>(null);

  // Staff roster & active profile
  const [staffProfiles, setStaffProfiles] = useState<StaffProfile[]>([]);
  const [activeStaffId, setActiveStaffId] = useState<string>(DEFAULT_STAFF_ID);
  const activeStaff =
    staffProfiles.find((p) => p.id === activeStaffId && p.isActive) ?? null;
  const role: MemberRole = activeStaff?.role ?? fallbackRole;
  const activeStaffHeaderId = activeStaff?.id ?? null;
  const activeStaffHeaderName = activeStaff?.name ?? null;

  // Checkout handoffs & call logs
  const [checkoutHandoffs, setCheckoutHandoffs] = useState<
    CheckoutHandoffCard[]
  >([]);
  const [callLogs, setCallLogs] = useState<CallLogRow[]>([]);

  // Layout
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [callbacks, setCallbacks] = useState<ReceptionTicket[]>([]);
  const [appointments, setAppointments] = useState<AppointmentWithService[]>(
    [],
  );
  const [walkIns, setWalkIns] = useState<WalkInQueueRow[]>([]);
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [roomToasts, setRoomToasts] = useState<RoomToast[]>([]);
  /** Room whose "Someone else" picker is open. */
  const [pickerRoomId, setPickerRoomId] = useState<string | null>(null);
  const [broadcastPreset, setBroadcastPreset] = useState<BroadcastPreset | null>(null);
  const prevRoomsRef = useRef<RoomRow[] | null>(null);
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
  const [hasInvoiceSender, setHasInvoiceSender] = useState(false);
  const [invoiceSenderChannel, setInvoiceSenderChannel] =
    useState<InvoiceChannel>("whatsapp");
  const [slaMinutes, setSlaMinutes] = useState(60);
  const [transferNumber, setTransferNumber] = useState("");
  const [pmsPreset, setPmsPreset] = useState<PmsPresetId>("vericlaim");
  const [pmsName, setPmsName] = useState("VeriClaim");
  const [pmsPortalUrl, setPmsPortalUrl] = useState("");
  const [customPmsTemplate, setCustomPmsTemplateState] = useState("");
  const [consultFee, setConsultFee] = useState(0);

  // Walk-in check-in form
  const [wiName, setWiName] = useState("");
  const [wiPhone, setWiPhone] = useState("");
  const [wiEmail, setWiEmail] = useState("");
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
  const [pPharmName, setPPharmName] = useState("");
  const [pPharmEmail, setPPharmEmail] = useState("");
  const [pPharmPhone, setPPharmPhone] = useState("");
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
  const [rcSendInvoice, setRcSendInvoice] = useState(true);

  const [activeModal, setActiveModal] = useState<DashboardModal>(null);
  /** Legacy boolean modal API (walk-in modal) for callers not yet migrated. */
  const modal = activeModal !== null;
  const setModal = useCallback(
    (open: boolean) => setActiveModal(open ? "walkin" : null),
    [],
  );

  // Deep links (?clinic=..., ?view=...) and persisted sidebar state.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const clinicParam = q.get("clinic");
    if (clinicParam === "sandton-smile-dental")
      setClinicId(SANDBOX_CLINICS[1].id);
    else if (clinicParam === "soweto-family-gp")
      setClinicId(SANDBOX_CLINICS[0].id);
    const view = parseTabParam(q.get("view"));
    if (view) setTab(view);
    setSidebarCollapsed(readStorage(SIDEBAR_STORAGE_KEY) === "1");
  }, []);

  // Per-clinic custom PMS clipboard template.
  useEffect(() => {
    setCustomPmsTemplateState(readStorage(pmsTemplateKey(clinicId)) ?? "");
  }, [clinicId]);

  // Keep the active profile valid for the loaded clinic roster.
  useEffect(() => {
    if (staffProfiles.length === 0 || activeStaffId === "") return;
    if (staffProfiles.some((p) => p.id === activeStaffId && p.isActive))
      return;
    const next = pickDefaultStaff(staffProfiles);
    if (!next) return;
    setActiveStaffId(next.id);
    setFallbackRole(next.role);
  }, [staffProfiles, activeStaffId]);

  // Strict role gating: never leave a role on a tab it may not see.
  useEffect(() => {
    if (!getVisibleNavTabs(role).includes(tab)) setTab("home");
  }, [role, tab]);

  const headers = useCallback(
    (): Record<string, string> => ({
      "Content-Type": "application/json",
      "x-sandbox-clinic-id": clinicId,
      "x-sandbox-role": role,
      ...(activeStaffHeaderId && activeStaffHeaderName
        ? {
            "x-sandbox-staff-id": activeStaffHeaderId,
            "x-sandbox-staff-name": activeStaffHeaderName,
          }
        : {}),
    }),
    [clinicId, role, activeStaffHeaderId, activeStaffHeaderName],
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
    setActiveModal(null);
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

  /** Stores a new room snapshot and raises toasts for rooms that just turned ready or late. */
  const applyRooms = useCallback((next: RoomRow[]) => {
    const prev = prevRoomsRef.current;
    const ready = newlyReadyRooms(prev, next);
    const late = newlyLateRooms(prev, next);
    prevRoomsRef.current = next;
    setRooms(next);
    if (ready.length === 0 && late.length === 0) return;
    setRoomToasts((cur) => {
      let list = cur;
      for (const room of ready) {
        list = [
          ...list.filter((t) => !(t.kind === "ready" && t.roomId === room.id)),
          { key: `ready:${room.id}:${room.status_changed_at}`, kind: "ready", roomId: room.id },
        ];
      }
      for (const room of late) {
        list = [
          ...list.filter((t) => !(t.kind === "late" && t.roomId === room.id)),
          {
            key: `late:${room.id}:${room.running_late_set_at ?? room.running_late_minutes}`,
            kind: "late",
            roomId: room.id,
            minutes: room.running_late_minutes,
          },
        ];
      }
      return list;
    });
  }, []);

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
        const h = headers();
        const [
          cbRes,
          apptRes,
          settingsRes,
          walkRes,
          receiptRes,
          patientRes,
          staffRes,
          handoffRes,
          roomsRes,
        ] = await Promise.all([
          fetch("/api/callbacks", { headers: h }),
          fetch("/api/appointments", { headers: h }),
          fetch("/api/clinic/settings", { headers: h }),
          fetch("/api/walk-ins", { headers: h }),
          fetch("/api/receipts", { headers: h }),
          fetch(patientsUrl, { headers: h }),
          fetch("/api/clinic/staff", { headers: h }),
          fetch("/api/checkout-handoffs", { headers: h }),
          fetch("/api/rooms", { headers: h }),
        ]);
        if (current !== request.current) return;
        if (!cbRes.ok || !apptRes.ok || !settingsRes.ok) {
          setError(
            "Could not load clinic data. Check login or sandbox clinic selection.",
          );
          return;
        }
        const cbJson = (await cbRes.json()) as {
          callbacks: ReceptionTicket[];
          mode: "demo" | "supabase";
        };
        const apptJson = (await apptRes.json()) as {
          appointments: AppointmentWithService[];
        };
        const setJson = (await settingsRes.json()) as {
          clinic: ClinicRow;
          auditEvents: AuditEventRow[];
          whatsappMessages: WhatsAppMessageRow[];
          callLogs?: CallLogRow[];
        };

        const [walk, ledger, directory, roster, handoffs, roomList] = await Promise.all([
          walkRes.ok
            ? (walkRes.json() as Promise<{ walkIns?: WalkInQueueRow[] }>)
            : null,
          receiptRes.ok
            ? (receiptRes.json() as Promise<{ receipts?: CashReceiptRow[] }>)
            : null,
          patientRes.ok
            ? (patientRes.json() as Promise<{ patients?: PatientItem[] }>)
            : null,
          staffRes.ok
            ? (staffRes.json() as Promise<{ staff?: StaffProfile[] }>)
            : null,
          handoffRes.ok
            ? (handoffRes.json() as Promise<{
                handoffs?: CheckoutHandoffCard[];
              }>)
            : null,
          roomsRes.ok
            ? (roomsRes.json() as Promise<{ rooms?: RoomRow[] }>)
            : null,
        ]);
        if (current !== request.current) return;
        setCallbacks(cbJson.callbacks);
        setAppointments(apptJson.appointments);
        setClinic(setJson.clinic);
        setAuditEvents(setJson.auditEvents);
        setWhatsappMessages(setJson.whatsappMessages);
        setCallLogs(setJson.callLogs ?? []);
        setMode(cbJson.mode);
        // Keep the last good roster if the staff endpoint hiccups.
        if (roster?.staff) setStaffProfiles(roster.staff);
        setCheckoutHandoffs(handoffs?.handoffs ?? []);
        if (roomList?.rooms) applyRooms(roomList.rooms);

        setWalkIns(walk?.walkIns ?? []);
        setReceipts(ledger?.receipts ?? []);
        setPatients(directory?.patients ?? []);

        setBookingMode(setJson.clinic.booking_mode);
        setHasVoiceAi(setJson.clinic.has_voice_ai);
        setHasInvoiceSender(setJson.clinic.has_invoice_sender ?? false);
        setInvoiceSenderChannel(
          setJson.clinic.invoice_sender_channel ?? "whatsapp",
        );
        setSlaMinutes(setJson.clinic.default_callback_sla_minutes);
        setTransferNumber(setJson.clinic.direct_transfer_number_e164 ?? "");
        setPmsPreset(resolvePmsPreset(setJson.clinic.pms_name).id);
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
    [headers, applyRooms],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Rooms, the queue and checkouts change from other screens (the doctor's
  // "Ready" button), so poll them lightly and on focus. A room that flips to
  // ready between two polls raises the reception pop-up.
  const roomsLoaded = clinic !== null;
  useEffect(() => {
    if (!roomsLoaded) return;
    let cancelled = false;
    let controller: AbortController | undefined;
    async function poll() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const epoch = request.current;
      try {
        const h = headers();
        const [roomRes, walkRes, handoffRes] = await Promise.all([
          fetch("/api/rooms", { headers: h, signal, cache: "no-store" }),
          fetch("/api/walk-ins", { headers: h, signal, cache: "no-store" }),
          fetch("/api/checkout-handoffs", { headers: h, signal, cache: "no-store" }),
        ]);
        if (cancelled || signal.aborted || epoch !== request.current) return;
        if (roomRes.ok) {
          const json = (await roomRes.json()) as { rooms?: RoomRow[] };
          if (json.rooms && !signal.aborted && epoch === request.current) applyRooms(json.rooms);
        }
        if (walkRes.ok) {
          const json = (await walkRes.json()) as { walkIns?: WalkInQueueRow[] };
          if (json.walkIns && !signal.aborted && epoch === request.current) setWalkIns(json.walkIns);
        }
        if (handoffRes.ok) {
          const json = (await handoffRes.json()) as { handoffs?: CheckoutHandoffCard[] };
          if (json.handoffs && !signal.aborted && epoch === request.current) setCheckoutHandoffs(json.handoffs);
        }
      } catch {
        // The next poll or focus recovers.
      }
    }
    const timer = window.setInterval(poll, 8_000);
    window.addEventListener("focus", poll);
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [roomsLoaded, headers, applyRooms]);

  // The simulator only broadcasts the slug. Always read the staff-scoped
  // snapshot on the server. A full loadAll() here would reset unsaved edits.
  const deskSlug = clinic?.is_sandbox && mode === "demo" && clinic.id === clinicId
    ? clinic.slug : null;
  useEffect(() => {
    if (!deskSlug) return;
    let current: AbortController | undefined;
    async function updateDesk() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      const epoch = request.current;
      try {
        const res = await fetch("/api/sandbox/reception", {
          headers: headers(), signal, cache: "no-store",
        });
        if (!res.ok) return;
        const snapshot: {
          clinicId: string;
          appointments: AppointmentWithService[];
          callbacks: ReceptionTicket[];
          callLogs: CallLogRow[];
        } = await res.json();
        if (signal.aborted || epoch !== request.current || snapshot.clinicId !== clinicId) return;
        setCallbacks(snapshot.callbacks);
        setAppointments(snapshot.appointments);
        setCallLogs(snapshot.callLogs);
      } catch {
        // A later focus, broadcast or poll can recover without closing an open form.
      }
    }
    const channel = typeof BroadcastChannel === "function"
      ? new BroadcastChannel("moka:reception") : null;
    channel?.addEventListener("message", (event) => {
      if (event.data?.clinic === deskSlug) void updateDesk();
    });
    window.addEventListener("focus", updateDesk);
    // Also catch provider-side updates and browsers without BroadcastChannel.
    const timer = window.setInterval(updateDesk, 10_000);
    return () => {
      current?.abort();
      channel?.close();
      window.removeEventListener("focus", updateDesk);
      window.clearInterval(timer);
    };
  }, [deskSlug, headers, clinicId]);

  function notifyDesk() {
    if (!deskSlug || typeof BroadcastChannel !== "function") return;
    const channel = new BroadcastChannel("moka:reception");
    channel.postMessage({ clinic: deskSlug });
    channel.close();
  }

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

  // Re-check notes whenever the selected patient, clinic, role or staff changes.
  useEffect(() => {
    if (selectedPatient) void loadNotes(selectedPatient.id);
  }, [selectedPatient, loadNotes]);

  const refresh = () => loadAll(false);

  function resetForClinicSwitch(nextClinicId: string) {
    request.current++;
    notesRequestRef.current++;
    setClinicId(nextClinicId);
    setLoading(true);
    setClinic(null);
    setStaffProfiles([]);
    setCheckoutHandoffs([]);
    setCallLogs([]);
    setAuditEvents([]);
    setWhatsappMessages([]);
    setActiveModal(null);
    setCallbacks([]);
    setPatients([]);
    setReceipts([]);
    setAppointments([]);
    setWalkIns([]);
    prevRoomsRef.current = null;
    setRooms([]);
    setRoomToasts([]);
    setPickerRoomId(null);
    setBroadcastPreset(null);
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
    setWiPhone("");
    setWiEmail("");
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
    setPPharmName("");
    setPPharmEmail("");
    setPPharmPhone("");
    appliedSearchRef.current = "";
    setPatientSearch("");
  }

  // ---- Staff profiles & role gating ---------------------------------------

  function clearNotesState() {
    notesRequestRef.current += 1;
    setNotes([]);
    setVisitSummary("");
    setFollowUpPlan("");
    setNotesStatus(selectedPatient ? "loading" : "idle");
    // If the identity actually changes, the notes effect re-runs with fresh
    // headers and supersedes this request; otherwise this one resolves it.
    if (selectedPatient) void loadNotes(selectedPatient.id);
  }

  function switchStaffProfile(staffId: string) {
    const profile = staffProfiles.find((p) => p.id === staffId && p.isActive);
    if (!profile) return;
    clearNotesState();
    setActiveStaffId(profile.id);
    setFallbackRole(profile.role);
    if (!getVisibleNavTabs(profile.role).includes(tab)) setTab("home");
  }

  /** Direct role override (legacy). Prefers an active profile with that role. */
  function setRole(nextRole: MemberRole) {
    const profile = staffProfiles.find(
      (p) => p.role === nextRole && p.isActive,
    );
    clearNotesState();
    setFallbackRole(nextRole);
    setActiveStaffId(profile?.id ?? "");
    if (!getVisibleNavTabs(nextRole).includes(tab)) setTab("home");
  }

  async function addStaffMember(input: {
    name: string;
    role: MemberRole;
    title?: string;
    hpcsaNumber?: string | null;
    bhfNumber?: string | null;
  }): Promise<boolean> {
    const r = await call<{ staffProfile: StaffProfile }>(
      "/api/clinic/staff",
      "POST",
      input,
    );
    if (r.ok) {
      flash(`${r.json.staffProfile?.name ?? input.name.trim()} added to the team.`);
      void refresh();
      return true;
    }
    fail(
      r.status === 403
        ? "Access denied (403). Only the owner or admin can manage the team."
        : (r.json.error ?? "Could not add staff member."),
    );
    return false;
  }

  async function toggleStaffMember(
    staffId: string,
    isActive: boolean,
  ): Promise<boolean> {
    const r = await call<{ staffProfile: StaffProfile }>(
      "/api/clinic/staff",
      "PATCH",
      { staffId, isActive },
    );
    if (r.ok) {
      const name = r.json.staffProfile?.name ?? "Staff member";
      flash(`${name} ${isActive ? "reactivated" : "deactivated"}.`);
      void refresh();
      return true;
    }
    fail(
      r.status === 403
        ? "Access denied (403). Only the owner or admin can manage the team."
        : (r.json.error ?? "Could not update staff member."),
    );
    return false;
  }

  // ---- Layout ------------------------------------------------------------

  function toggleSidebarCollapsed() {
    setSidebarCollapsed((cur) => {
      const next = !cur;
      writeStorage(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }

  // ---- Callbacks ---------------------------------------------------------

  async function updateCallback(
    id: string,
    payload: { status?: string; claim?: boolean },
  ) {
    const r = await call(`/api/callbacks/${id}`, "PATCH", payload);
    if (r.ok) {
      flash("Callback ticket updated.");
      notifyDesk();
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
    } else if (r.json.dryRun) {
      flash(`Simulated ${sent} WhatsApp reminder${sent === 1 ? "" : "s"}. No messages were sent.`);
    } else {
      flash(`Sent ${sent} WhatsApp reminder${sent === 1 ? "" : "s"}.`);
    }
    void refresh();
  }

  // ---- PMS bridge --------------------------------------------------------

  const pmsEnabled = isPmsEnabled(clinic?.pms_name);
  const pmsLabel = clinic?.pms_name?.trim() || "VeriClaim";

  function selectPmsPreset(presetId: PmsPresetId) {
    setPmsPreset(presetId);
    const preset = SA_PMS_PRESETS[presetId];
    if (presetId === "custom") {
      const presetNames = Object.values(SA_PMS_PRESETS).map((p) => p.name);
      const presetUrls = Object.values(SA_PMS_PRESETS)
        .map((p) => p.portalUrl)
        .filter((u): u is string => Boolean(u));
      setPmsName((cur) => (presetNames.includes(cur.trim()) ? "" : cur));
      setPmsPortalUrl((cur) => (presetUrls.includes(cur.trim()) ? "" : cur));
      return;
    }
    setPmsName(preset.name);
    setPmsPortalUrl(preset.portalUrl ?? "");
  }

  function setCustomPmsTemplate(tpl: string) {
    setCustomPmsTemplateState(tpl);
    writeStorage(pmsTemplateKey(clinicId), tpl);
  }

  async function copyForPms(input: PmsCopyInput) {
    if (!pmsEnabled) {
      flash("PMS bridge is disabled (Moka Standalone).");
      return;
    }
    try {
      await navigator.clipboard.writeText(
        formatForPmsClipboard(input, {
          pmsName: pmsLabel,
          customTemplate: customPmsTemplate,
        }),
      );
      flash(`Copied for ${pmsLabel}!`);
    } catch {
      fail("Could not copy — your browser blocked clipboard access.");
    }
  }

  /** @deprecated Use copyForPms. */
  const copyForVericlaim = copyForPms;

  async function copyText(text: string, successMessage = "Copied to clipboard.") {
    try {
      await navigator.clipboard.writeText(text);
      flash(successMessage);
    } catch {
      fail("Could not copy — your browser blocked clipboard access.");
    }
  }

  // ---- Checkout handoffs -------------------------------------------------

  async function createCheckoutHandoff(
    input: CreateCheckoutHandoffInput,
  ): Promise<CheckoutHandoffCard | null> {
    const r = await call<{ handoff: CheckoutHandoffCard }>(
      "/api/checkout-handoffs",
      "POST",
      input,
    );
    if (r.status === 201) {
      flash("Pushed checkout summary to Reception.");
      void refresh();
      return r.json.handoff ?? null;
    }
    fail(
      r.status === 403
        ? "Access denied (403). Only clinicians can push a checkout summary."
        : (r.json.error ?? "Could not push checkout summary."),
    );
    return null;
  }

  async function completeCheckoutHandoff(id: string): Promise<boolean> {
    const r = await call<{ handoff: CheckoutHandoffCard }>(
      `/api/checkout-handoffs/${encodeURIComponent(id)}`,
      "PATCH",
      { status: "completed" },
    );
    if (r.ok) {
      flash("Checkout marked complete.");
      void refresh();
      return true;
    }
    fail(r.json.error ?? "Could not complete checkout.");
    return false;
  }

  // ---- Follow-up booking -------------------------------------------------

  /** Day-by-day load and open slots for the week containing `week` (YYYY-MM-DD). */
  async function loadWeekAvailability(week: string): Promise<WeekAvailability | null> {
    const r = await call<WeekAvailability>(
      `/api/appointments/availability?week=${encodeURIComponent(week)}`,
      "GET",
    );
    if (r.ok && r.json.days) return r.json as WeekAvailability;
    fail(r.json.error ?? "Could not load the calendar.");
    return null;
  }

  /**
   * Books one slot for a patient. Pass `checkoutHandoffId` to mark that
   * checkout card's follow-up as booked.
   */
  async function bookFollowUpSlot(input: {
    patientName: string;
    patientPhoneE164: string;
    startsAtIso: string;
    paymentType?: PaymentType;
    medicalAidScheme?: string | null;
    checkoutHandoffId?: string | null;
  }): Promise<BookFollowUpResult> {
    const r = await call<{
      appointment: AppointmentWithService;
      labelSast: string;
      handoff: CheckoutHandoffCard | null;
      alternatives: Array<{ startsAt: string; labelSast: string }>;
    }>("/api/appointments", "POST", input);
    if (r.ok && r.json.appointment) {
      flash(`Follow-up booked for ${r.json.labelSast ?? "the chosen time"}.`);
      void refresh();
      return {
        ok: true,
        appointmentId: r.json.appointment.id,
        startsAt: r.json.appointment.starts_at,
        labelSast: r.json.labelSast ?? "",
      };
    }
    const message = r.json.error ?? "Could not book that time.";
    fail(message);
    return { ok: false, error: message, alternatives: r.json.alternatives ?? [] };
  }

  // ---- Receipts ----------------------------------------------------------

  async function issueReceipt(opts: {
    key: string;
    patientName: string;
    phone?: string | null;
    appointmentId?: string;
    walkInId?: string;
    amountZar?: number | null;
  }) {
    if (!clinic) return;
    setBusyKey(opts.key);
    const amountZar = opts.amountZar ?? clinic.default_consult_fee_zar;
    const r = await call<{ receipt: CashReceiptRow }>("/api/receipts", "POST", {
      patientName: opts.patientName,
      patientPhoneE164: opts.phone ?? null,
      appointmentId: opts.appointmentId ?? null,
      walkInId: opts.walkInId ?? null,
      description: "Consultation fee",
      amountZar,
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
      const receipt = r.json.receipt;
      setRcName("");
      setRcPhone("");
      setRcAmount(null);
      if (invoiceSenderEnabled && rcSendInvoice) {
        // sendInvoice flashes its own confirmation (or fails with a clear error).
        const sent = await sendInvoice({
          key: `invoice-${receipt.id}`,
          invoiceNumber: receipt.receipt_number,
          patientName: receipt.patient_name,
          patientPhoneE164: receipt.patient_phone_e164,
          description: receipt.description,
          amountZar: receipt.amount_zar,
          paymentMethod: receipt.payment_method,
        });
        setActiveModal(null);
        if (!sent) {
          fail(
            `Receipt ${receipt.receipt_number} issued, but the invoice could not be sent. Use Send Invoice from the ledger to retry.`,
          );
        }
        void refresh();
      } else {
        flash(
          `Receipt ${receipt.receipt_number} issued — ${formatZar(receipt.amount_zar)}.`,
        );
        void refresh();
      }
    } else {
      fail(r.json.error ?? "Could not issue receipt.");
    }
  }

  // ---- Invoice Sender ----------------------------------------------------

  async function sendInvoice(opts: {
    key: string;
    invoiceNumber?: string;
    patientName: string;
    patientPhoneE164?: string | null;
    patientEmail?: string | null;
    description?: string;
    amountZar: number;
    paymentMethod?: string | null;
    tariffCode?: string | null;
    channel?: "whatsapp" | "email";
  }): Promise<boolean> {
    const phone = opts.patientPhoneE164?.trim() ?? "";
    const hasValidPhone = /^\+\d{9,15}$/.test(phone);
    const chosenChannel: "whatsapp" | "email" =
      opts.channel ??
      (activeInvoiceChannel === "email"
        ? "email"
        : hasValidPhone
          ? "whatsapp"
          : "email");
    setBusyKey(opts.key);
    const r = await call<{
      invoiceNumber: string;
      dryRun: boolean;
      mailtoUrl: string;
      text: string;
    }>("/api/invoices/send", "POST", {
      invoiceNumber: opts.invoiceNumber,
      patientName: opts.patientName,
      patientPhoneE164: opts.patientPhoneE164 ?? null,
      patientEmail: opts.patientEmail ?? null,
      description: opts.description ?? "Consultation fee",
      amountZar: opts.amountZar,
      paymentMethod: opts.paymentMethod ?? null,
      tariffCode: opts.tariffCode ?? null,
      channel: chosenChannel,
    });
    setBusyKey(null);
    if (!r.ok) {
      fail(r.json.error ?? "Could not send invoice.");
      return false;
    }
    if (chosenChannel === "whatsapp") {
      flash(
        r.json.dryRun ? "Invoice preview recorded. No WhatsApp message was sent."
          : `Neutral invoice ${r.json.invoiceNumber ?? ""} sent via WhatsApp.`,
      );
    } else {
      if (r.json.text) {
        try {
          await navigator.clipboard.writeText(r.json.text);
        } catch {
          // Clipboard blocked — the mailto: body still carries the statement.
        }
      }
      if (r.json.mailtoUrl) {
        // mailto: hands off to the default mail client without leaving the app.
        window.location.href = r.json.mailtoUrl;
      }
      flash(
        `Invoice ${r.json.invoiceNumber ?? ""} ready for email (statement copied).`,
      );
    }
    void refresh();
    return true;
  }

  // ---- Walk-ins ----------------------------------------------------------

  async function submitWalkIn(e: React.FormEvent) {
    e.preventDefault();
    const r = await call("/api/walk-ins", "POST", {
      patientName: wiName,
      // 082 123 4567 is fine: the server normalises it to +27.
      patientPhoneE164: wiPhone.trim(),
      patientEmail: wiEmail.trim() || null,
      paymentType: wiPay,
      medicalAidScheme: wiPay === "medical_aid" ? wiScheme : null,
      priority: wiPriority,
    });
    if (r.ok) {
      flash(`${wiName.trim()} checked in to the walk-in queue.`);
      setWiName("");
      setWiPhone("");
      setWiEmail("");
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

  // ---- Rooms -------------------------------------------------------------

  /** PATCHes one room; swaps the returned room in so the board updates at once. */
  async function patchRoom(
    roomId: string,
    body: Record<string, unknown>,
    failMessage: string,
  ): Promise<boolean> {
    const r = await call<{ room: RoomRow }>(
      `/api/rooms/${encodeURIComponent(roomId)}`,
      "PATCH",
      body,
    );
    if (r.ok && r.json.room) {
      const updated = r.json.room;
      applyRooms(
        (prevRoomsRef.current ?? []).map((x) => (x.id === updated.id ? updated : x)),
      );
      void refresh();
      return true;
    }
    fail(r.json.error ?? failMessage);
    return false;
  }

  async function sendRoomIn(roomId: string, target: SendInTarget = {}): Promise<boolean> {
    setBusyKey(`room-${roomId}`);
    const ok = await patchRoom(
      roomId,
      { action: "send_in", ...target },
      "Could not send the patient in.",
    );
    setBusyKey(null);
    if (ok) {
      setPickerRoomId(null);
      setRoomToasts((cur) => cur.filter((t) => !(t.kind === "ready" && t.roomId === roomId)));
    }
    return ok;
  }

  const setRoomStatus = (roomId: string, status: RoomStatus) =>
    patchRoom(roomId, { action: "set_status", status }, "Could not update your room.");

  const addRunningLate = (roomId: string, addMinutes: number) =>
    patchRoom(roomId, { action: "running_late", addMinutes }, "Could not update running late.");

  const clearRunningLate = (roomId: string) =>
    patchRoom(roomId, { action: "running_late", clear: true }, "Could not clear running late.");

  async function finishRoomConsult(roomId: string): Promise<boolean> {
    setBusyKey(`room-${roomId}`);
    const ok = await patchRoom(roomId, { action: "finish" }, "Could not finish the consult.");
    setBusyKey(null);
    return ok;
  }

  async function addRoom(name: string, clinicianMemberId: string | null): Promise<boolean> {
    const r = await call<{ room: RoomRow }>("/api/rooms", "POST", { name, clinicianMemberId });
    if (r.ok) {
      flash(`${name.trim()} added.`);
      void refresh();
      return true;
    }
    fail(
      r.status === 403
        ? "Access denied (403). Only the owner or admin can manage rooms."
        : (r.json.error ?? "Could not add room."),
    );
    return false;
  }

  async function updateRoomDetails(
    roomId: string,
    patch: { name?: string; clinicianMemberId?: string | null },
  ): Promise<boolean> {
    const ok = await patchRoom(roomId, patch, "Could not update room.");
    if (ok) flash("Room updated.");
    return ok;
  }

  function dismissRoomToast(key: string) {
    setRoomToasts((cur) => cur.filter((t) => t.key !== key));
  }

  // ---- Message patients --------------------------------------------------

  function openBroadcast(preset?: Partial<BroadcastPreset>) {
    setBroadcastPreset({
      reason: preset?.reason ?? "running_late",
      doctorId: preset?.doctorId ?? null,
      delayMinutes: preset?.delayMinutes ?? 30,
    });
    setError(null);
    setActiveModal("broadcast");
  }

  async function sendBroadcast(input: SendBroadcastInput): Promise<boolean> {
    setBusyKey("broadcast");
    const r = await call<{
      sentCount: number;
      failedCount: number;
      skippedNoWhatsApp: number;
      shiftedCount: number;
      shiftFailedCount: number;
      dryRun: boolean;
    }>("/api/broadcasts", "POST", input);
    setBusyKey(null);
    if (!r.ok) {
      fail(r.json.error ?? "Could not send the messages.");
      return false;
    }
    const sent = r.json.sentCount ?? 0;
    const parts = [
      r.json.dryRun
        ? `Simulated ${sent} WhatsApp message${sent === 1 ? "" : "s"}. No messages were sent.`
        : `Sent ${sent} WhatsApp message${sent === 1 ? "" : "s"}.`,
    ];
    if (r.json.shiftedCount) parts.push(`${r.json.shiftedCount} appointment time${r.json.shiftedCount === 1 ? "" : "s"} moved.`);
    if (r.json.shiftFailedCount) parts.push(`${r.json.shiftFailedCount} could not be moved (clash).`);
    if (r.json.failedCount) parts.push(`${r.json.failedCount} failed.`);
    setBroadcastPreset(null);
    flash(parts.join(" "));
    void refresh();
    return true;
  }

  async function confirmWalkInId(id: string) {
    const r = await call(`/api/walk-ins/${id}`, "PATCH", { confirmId: true });
    if (r.ok) {
      flash("ID confirmed.");
      void refresh();
    } else {
      fail(r.json.error ?? "Could not confirm the ID.");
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
      preferredPharmacyName: pPharmName.trim() || null,
      preferredPharmacyEmail: pPharmEmail.trim() || null,
      preferredPharmacyPhone: pPharmPhone.trim() || null,
    });
    if (r.ok) {
      flash(`${pName.trim()} saved to the patient directory.`);
      setPName("");
      setPPhone("+27");
      setPPharmName("");
      setPPharmEmail("");
      setPPharmPhone("");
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

  async function savePatientPreferredPharmacy(
    patient: PatientItem,
    pharmacy: PreferredPharmacy | null,
  ): Promise<boolean> {
    const r = await call<{ patient: PatientItem }>("/api/patients", "POST", {
      fullName: patient.full_name,
      phoneE164: patient.phone_e164,
      preferredLanguage: patient.preferred_language,
      paymentType: patient.payment_type,
      medicalAidScheme: patient.medical_aid_scheme,
      adminNotes: patient.admin_notes,
      whatsappOptIn: patient.whatsapp_opt_in,
      preferredPharmacyName: pharmacy ? pharmacy.name.trim() || null : null,
      preferredPharmacyEmail: pharmacy ? pharmacy.email.trim() || null : null,
      preferredPharmacyPhone: pharmacy ? pharmacy.phone?.trim() || null : null,
    });
    if (!r.ok) {
      fail(r.json.error ?? "Could not update preferred pharmacy.");
      return false;
    }
    flash(
      pharmacy ? "Preferred pharmacy updated." : "Preferred pharmacy cleared.",
    );
    const updated = r.json.patient;
    if (updated && selectedPatient?.id === updated.id)
      setSelectedPatient(updated);
    void refresh();
    return true;
  }

  /**
   * Inline patient-detail edit. Returns the server's short message on failure so
   * the field can show it in place (no global banner for a typo).
   */
  async function savePatientDetails(
    patient: PatientItem,
    patch: Record<string, unknown>,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const r = await call<{ patient: PatientItem }>(
      `/api/patients/${patient.id}`,
      "PATCH",
      patch,
    );
    if (!r.ok) return { ok: false, error: r.json.error ?? "Could not save." };
    const updated = r.json.patient;
    if (updated) setSelectedPatient(updated);
    void refresh();
    return { ok: true };
  }

  function openPatientInTab(
    patient: PatientItem,
    targetTab: "scripts" | "notes" | "patients",
  ) {
    selectPatient(patient);
    setTab(getVisibleNavTabs(role).includes(targetTab) ? targetTab : "patients");
    setError(null);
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
      hasInvoiceSender,
      invoiceSenderChannel,
      defaultCallbackSlaMinutes: Number(slaMinutes),
      directTransferNumberE164: transferNumber.trim() || null,
      pmsName: pmsPreset === "none" ? NONE_PMS_NAME : pmsName.trim() || "VeriClaim",
      pmsPortalUrl: pmsPreset === "none" ? null : pmsPortalUrl.trim() || null,
      defaultConsultFeeZar: Number(consultFee),
    });
    writeStorage(pmsTemplateKey(clinicId), customPmsTemplate);
    if (r.ok) {
      flash("Clinic settings saved.");
      void refresh();
    } else {
      fail(
        r.status === 403
          ? "Access denied (403). Only the owner or admin can save settings."
          : (r.json.error ?? "Could not save settings."),
      );
    }
  }

  async function toggleInvoiceSenderQuick(next: boolean): Promise<boolean> {
    const r = await call("/api/clinic/settings", "PATCH", {
      hasInvoiceSender: next,
    });
    if (r.ok) {
      setHasInvoiceSender(next);
      await loadAll(false);
      flash(next ? "Invoice Sender enabled." : "Invoice Sender turned off.");
      return true;
    }
    fail(
      r.status === 403
        ? "Access denied (403). Only the owner or admin can change Invoice Sender."
        : (r.json.error ?? "Could not update Invoice Sender."),
    );
    return false;
  }

  async function runEscalationSweep(simulateTicketId?: string) {
    const r = await call<{ escalatedCount: number; backupAlerts: number }>(
      deskSlug ? "/api/sandbox/reception" : "/api/cron/sla-escalations",
      "POST", deskSlug ? { simulateTicketId } : undefined,
    );
    if (r.ok) {
      const count = r.json.escalatedCount ?? 0;
      const alerted = r.json.backupAlerts ?? 0;
      flash(count === 0 ? "No new requests to escalate." :
        `${count} request${count === 1 ? "" : "s"} escalated.` +
        (deskSlug ? ` ${alerted} in-app backup alert${alerted === 1 ? "" : "s"}.` : ""));
      notifyDesk();
      void refresh();
    } else {
      fail(r.json.error ?? "Could not run SLA check.");
    }
  }

  const portalUrl = pmsEnabled
    ? sanitisePmsPortalUrl(clinic?.pms_portal_url)
    : null;
  const openCallbacksCount = callbacks.filter((c) => !isResolved(c)).length;
  const readyCheckoutCount = checkoutHandoffs.filter(
    (h) => h.status === "ready",
  ).length;
  const waitingCount = walkIns.filter((w) => w.status === "waiting").length;
  const activeRoomsCount = walkIns.filter(
    (w) => w.status === "waiting" || w.status === "in_consult",
  ).length;
  const todaySeenCount =
    walkIns.filter((w) => w.status === "done").length +
    appointments.filter((a) => a.status === "completed").length +
    checkoutHandoffs.filter((h) => h.status === "completed").length;
  const defaultFee = clinic?.default_consult_fee_zar ?? 0;
  const invoiceSenderEnabled = Boolean(clinic?.has_invoice_sender);
  const activeInvoiceChannel: InvoiceChannel =
    clinic?.invoice_sender_channel ?? "whatsapp";
  return {
    clinicId,
    headers,
    activeModal,
    setActiveModal,
    modal,
    setModal,
    role,
    setRole,
    staffProfiles,
    activeStaffId,
    activeStaff,
    callApi: call,
    switchStaffProfile,
    addStaffMember,
    toggleStaffMember,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    tab,
    setTab,
    clinic,
    checkoutHandoffs,
    callLogs,
    callbacks,
    appointments,
    walkIns,
    rooms,
    roomToasts,
    dismissRoomToast,
    pickerRoomId,
    setPickerRoomId,
    broadcastPreset,
    openBroadcast,
    sendBroadcast,
    sendRoomIn,
    setRoomStatus,
    addRunningLate,
    clearRunningLate,
    finishRoomConsult,
    addRoom,
    updateRoomDetails,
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
    hasInvoiceSender,
    setHasInvoiceSender,
    invoiceSenderChannel,
    setInvoiceSenderChannel,
    invoiceSenderEnabled,
    activeInvoiceChannel,
    toggleInvoiceSenderQuick,
    rcSendInvoice,
    setRcSendInvoice,
    sendInvoice,
    slaMinutes,
    setSlaMinutes,
    transferNumber,
    setTransferNumber,
    pmsPreset,
    selectPmsPreset,
    pmsName,
    setPmsName,
    customPmsTemplate,
    setCustomPmsTemplate,
    pmsPortalUrl,
    setPmsPortalUrl,
    consultFee,
    setConsultFee,
    wiName,
    setWiName,
    wiPhone,
    setWiPhone,
    wiEmail,
    setWiEmail,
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
    pPharmName,
    setPPharmName,
    pPharmEmail,
    setPPharmEmail,
    pPharmPhone,
    setPPharmPhone,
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
    copyForPms,
    copyForVericlaim,
    copyText,
    createCheckoutHandoff,
    completeCheckoutHandoff,
    loadWeekAvailability,
    bookFollowUpSlot,
    issueReceipt,
    submitReceiptForm,
    submitWalkIn,
    updateWalkIn,
    confirmWalkInId,
    searchPatients,
    submitPatient,
    selectPatient,
    savePatientPreferredPharmacy,
    savePatientDetails,
    openPatientInTab,
    saveNote,
    saveSettings,
    runEscalationSweep,
    pmsEnabled,
    pmsLabel,
    portalUrl,
    openCallbacksCount,
    readyCheckoutCount,
    waitingCount,
    activeRoomsCount,
    todaySeenCount,
    defaultFee,
    appliedSearchRef,
  };
}
export type Dashboard = ReturnType<typeof useDashboard>;

export interface WeekAvailability {
  weekStart: string;
  today: string;
  service: { id: string; name: string; durationMinutes: number };
  days: DayAvailability[];
}

export type BookFollowUpResult =
  | { ok: true; appointmentId: string; startsAt: string; labelSast: string }
  | { ok: false; error: string; alternatives: Array<{ startsAt: string; labelSast: string }> };
export {
  BROADCAST_REASONS,
  SANDBOX_CLINICS,
  PRIORITY_LABELS,
  LANGUAGES,
  RECEIPT_METHODS,
  formatLocalSast,
  formatZar,
};
export { formatPaymentLabel } from "@/lib/pms/adapter";
export type {
  SandboxRole,
  TabKey,
  DashboardModal,
  AppointmentWithService,
  PatientItem,
  ClinicalNoteItem,
  BookingMode,
  WalkInPriority,
  ReceiptPaymentMethod,
};
