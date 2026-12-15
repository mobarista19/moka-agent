"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Button,
  Input,
  SegmentedControl,
  Select,
  StatusBadge,
  Textarea,
  Toggle,
} from "@/components/ui";
import RoomControl from "./RoomControl";
import {
  IconCheck,
  IconCopy,
  IconMic,
  IconPen,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconSend,
  IconShield,
  IconTrash,
  IconX,
} from "@/components/icons";
import {
  getHighestSchedule,
  getScheduleComplianceInfo,
  isControlledSchedule,
  searchSaMedicines,
  SA_ICD10_QUICK_CODES,
  SA_TARIFF_QUICK_CODES,
  type SaMedicine,
  type SaSchedule,
} from "@/lib/clinical/sa-medicines";
import {
  buildPharmacyDispatchPayload,
  evaluatePharmacyDispatch,
  hasDispensaryEmail,
  searchSaPharmacies,
  type PreferredPharmacy,
} from "@/lib/clinical/sa-pharmacies";
import type {
  ScriptCheckoutStatus,
  SickNoteCheckoutStatus,
} from "@/lib/clinical/checkout-handoff";
import {
  FOLLOW_UP_WEEK_OPTIONS,
  followUpDueDate,
  formatFollowUpWeeks,
} from "@/lib/clinical/follow-up";
import { canViewClinicianNav } from "@/lib/staff/profiles";
import FollowUpBooker from "./FollowUpBooker";
import {
  formatPaymentLabel,
  formatZar,
  type Dashboard,
  type PatientItem,
} from "./useDashboard";

// ---- Helpers -------------------------------------------------------------

const SAST = "Africa/Johannesburg";

/** Today's SAST date, long form (e.g. "14 December 2026"). */
function todaySastLong(): string {
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    dateStyle: "long",
  }).format(new Date());
}

/** Today's SAST calendar date as YYYY-MM-DD (for <input type="date">). */
function todaySastIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: SAST }).format(
    new Date(),
  );
}

/** Current SAST timestamp, e.g. "14 Dec 2026, 09:41 SAST". */
function nowSastStamp(): string {
  return (
    new Intl.DateTimeFormat("en-ZA", {
      timeZone: SAST,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date()) + " SAST"
  );
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Parses YYYY-MM-DD as a UTC-midnight timestamp (calendar-date maths only). */
function isoToUtc(iso: string): number | null {
  if (!ISO_DATE_RE.test(iso)) return null;
  const t = Date.parse(iso + "T00:00:00Z");
  return Number.isNaN(t) ? null : t;
}

function addDaysIso(iso: string, days: number): string {
  const t = isoToUtc(iso);
  if (t === null) return iso;
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

/** Inclusive day count between two calendar dates; null when invalid/reversed. */
function inclusiveDays(fromIso: string, toIso: string): number | null {
  const a = isoToUtc(fromIso);
  const b = isoToUtc(toIso);
  if (a === null || b === null || b < a) return null;
  return Math.round((b - a) / DAY_MS) + 1;
}

/** Formats a calendar date (no timezone shift) as e.g. "14 December 2026". */
function formatIsoLong(iso: string): string {
  const t = isoToUtc(iso);
  if (t === null) return "—";
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: "UTC",
    dateStyle: "long",
  }).format(new Date(t));
}

function stripSandbox(name: string | null | undefined): string {
  return (name ?? "").replace(/\s*\(Sandbox\)\s*/gi, " ").trim();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SCHEDULE_TONE: Record<"red" | "yellow" | "green", string> = {
  red: "danger",
  yellow: "warning",
  green: "success",
};

function ScheduleBadge({ schedule }: { schedule: SaSchedule }) {
  const info = getScheduleComplianceInfo(schedule);
  return (
    <StatusBadge tone={SCHEDULE_TONE[info.badgeTone]}>{schedule}</StatusBadge>
  );
}

// ---- Speech recognition (optional, browser-dependent) --------------------

type SpeechResultEventLike = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// ---- Types ---------------------------------------------------------------

type Module = "script" | "cert";
type CertBasis = "examination" | "statement";
type PharmacySource = "saved" | "directory" | "custom";
type DictationTarget = "directions" | "note";

interface ScriptItem {
  id: string;
  medicine: SaMedicine;
  strength: string;
  directions: string;
  quantity: string;
  repeats: number;
}

const MODULE_OPTIONS = [
  ["script", "Prescription (Script)"],
  ["cert", "Medical Certificate (Sick Note)"],
] as const;
const BASIS_OPTIONS = [
  ["examination", "Personal examination"],
  ["statement", "Patient statement"],
] as const;
const DICTATION_OPTIONS = [
  ["directions", "Directions"],
  ["note", "Script note"],
] as const;
const DURATION_PILLS = [1, 2, 3, 5] as const;

const FORBIDDEN_NOTICE = (
  <div className="notice danger" role="alert">
    <strong>Access denied (403).</strong> Scripts &amp; medical certificates
    are clinician-only. Switch to an Owner / Clinician profile to open this
    workspace.
  </div>
);

// ---- Entry ---------------------------------------------------------------

export default function ScriptsCertsView({ model }: { model: Dashboard }) {
  // Defense in depth: the nav already hides this tab from reception.
  if (!canViewClinicianNav(model.role)) return FORBIDDEN_NOTICE;
  return <ScriptsCertsWorkspace model={model} />;
}

function ScriptsCertsWorkspace({ model }: { model: Dashboard }) {
  const { patients, selectedPatient, selectPatient, activeStaff, clinic } =
    model;
  const [module, setModule] = useState<Module>("script");

  // Keep the shared selection in sync: fall back to the first patient.
  const fallbackPatient = patients[0] ?? null;
  useEffect(() => {
    if (!selectedPatient && fallbackPatient) selectPatient(fallbackPatient);
  }, [selectedPatient, fallbackPatient, selectPatient]);

  // Prefer the freshest copy from the directory (e.g. after a pharmacy update).
  const patient =
    (selectedPatient &&
      (patients.find((p) => p.id === selectedPatient.id) ??
        selectedPatient)) ??
    fallbackPatient;

  const clinicName = stripSandbox(clinic?.name) || "Practice";
  const todayLong = todaySastLong();

  return (
    <div>
      <div className="no-print">
        <RoomControl model={model} />
      </div>
      <header className="no-print">
        <p className="eyebrow">Clinician workspace</p>
        <h1 className="editorial-heading">Scripts &amp; Certificates</h1>
        {patients.length === 0 ? (
          <div className="empty">
            <h3>No patients yet</h3>
            <p>
              Add a patient in the Patients tab before writing a script or
              medical certificate.
            </p>
          </div>
        ) : (
          <div className="compliance-callout mt-4">
            <div className="line">
              <label htmlFor="sc-patient" className="grow">
                Patient
              </label>
            </div>
            <Select
              id="sc-patient"
              value={patient?.id ?? ""}
              onChange={(e) => {
                const next = patients.find((p) => p.id === e.target.value);
                if (next) selectPatient(next);
              }}
            >
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name} · {p.phone_e164}
                </option>
              ))}
            </Select>
            {patient && (
              <div className="line mt-3">
                <strong>{patient.full_name}</strong>
                <code>{patient.phone_e164}</code>
                <StatusBadge>
                  {formatPaymentLabel(
                    patient.payment_type,
                    patient.medical_aid_scheme,
                  )}
                </StatusBadge>
                {patient.preferred_pharmacy_name && (
                  <StatusBadge tone="success">
                    Pharmacy: {patient.preferred_pharmacy_name}
                  </StatusBadge>
                )}
                <span className="grow" />
                <small>{todayLong} (SAST)</small>
              </div>
            )}
            <div className="line mt-2">
              {activeStaff ? (
                <>
                  <IconShield size={14} />
                  <strong>{activeStaff.name}</strong>
                  <small>
                    HPCSA {activeStaff.hpcsaNumber ?? "—"} · BHF{" "}
                    {activeStaff.bhfNumber ?? "—"} · {clinicName}
                  </small>
                </>
              ) : (
                <small>No active clinician profile selected.</small>
              )}
            </div>
          </div>
        )}
        {patients.length > 0 && (
          <div className="mt-4">
            <SegmentedControl
              label="Document type"
              value={module}
              onChange={setModule}
              options={MODULE_OPTIONS}
            />
          </div>
        )}
      </header>

      {patient && (
        <Composer
          key={patient.id}
          model={model}
          patient={patient}
          module={module}
          clinicName={clinicName}
          todayLong={todayLong}
        />
      )}
    </div>
  );
}

// ---- Composer (per patient; remounts on patient change) ------------------

function Composer({
  model,
  patient,
  module,
  clinicName,
  todayLong,
}: {
  model: Dashboard;
  patient: PatientItem;
  module: Module;
  clinicName: string;
  todayLong: string;
}) {
  const { activeStaff, clinic, copyText, createCheckoutHandoff, defaultFee } =
    model;
  const practicePhone =
    clinic?.direct_transfer_number_e164 ?? clinic?.twilio_number_e164 ?? null;
  const clinicianName = activeStaff?.name ?? "Clinician";
  const hpcsa = activeStaff?.hpcsaNumber ?? null;
  const bhf = activeStaff?.bhfNumber ?? null;
  const paymentLabel = formatPaymentLabel(
    patient.payment_type,
    patient.medical_aid_scheme,
  );

  // ---- Script state ----
  const [medQuery, setMedQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [selectedMed, setSelectedMed] = useState<SaMedicine | null>(null);
  const [strength, setStrength] = useState("");
  const [directions, setDirections] = useState("");
  const [quantity, setQuantity] = useState("");
  const [repeats, setRepeats] = useState(0);
  const [scriptNote, setScriptNote] = useState("");
  const [scriptItems, setScriptItems] = useState<ScriptItem[]>([]);
  const [scriptPrinted, setScriptPrinted] = useState(false);
  const itemSeq = useRef(0);

  const medResults = searchSaMedicines(medQuery, 8);
  const highestSchedule = getHighestSchedule(
    scriptItems.map((i) => i.medicine.schedule),
  );
  const highestInfo = getScheduleComplianceInfo(highestSchedule);
  const selectedMedInfo = selectedMed
    ? getScheduleComplianceInfo(selectedMed.schedule)
    : null;
  const selectedMedControlled = selectedMed
    ? isControlledSchedule(selectedMed.schedule)
    : false;

  function pickMedicine(med: SaMedicine) {
    setSelectedMed(med);
    setMedQuery(med.brandName);
    setStrength(med.defaultStrength);
    setDirections(med.quickDirections[0] ?? "");
    setQuantity(med.defaultQuantity);
    setRepeats(0);
    setMenuOpen(false);
  }

  function onMedKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!menuOpen) {
        setMenuOpen(true);
        setHighlight(0);
        return;
      }
      setHighlight((h) =>
        medResults.length ? (h + 1) % medResults.length : 0,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMenuOpen(true);
      setHighlight((h) =>
        medResults.length
          ? (h - 1 + medResults.length) % medResults.length
          : 0,
      );
    } else if (e.key === "Enter") {
      if (!menuOpen) return;
      e.preventDefault();
      const med = medResults[highlight];
      if (med) pickMedicine(med);
    } else if (e.key === "Escape") {
      if (menuOpen) {
        e.preventDefault();
        setMenuOpen(false);
      }
    }
  }

  function addToScript() {
    if (!selectedMed) return;
    const maxRepeats = getScheduleComplianceInfo(selectedMed.schedule)
      .maxRepeats;
    itemSeq.current += 1;
    setScriptItems((items) => [
      ...items,
      {
        id: `rx-${itemSeq.current}`,
        medicine: selectedMed,
        strength: strength.trim() || selectedMed.defaultStrength,
        directions: directions.trim(),
        quantity: quantity.trim() || selectedMed.defaultQuantity,
        repeats: Math.max(0, Math.min(maxRepeats, Math.floor(repeats))),
      },
    ]);
    setScriptPrinted(false);
    setSelectedMed(null);
    setMedQuery("");
    setStrength("");
    setDirections("");
    setQuantity("");
    setRepeats(0);
  }

  function removeItem(id: string) {
    setScriptItems((items) => items.filter((i) => i.id !== id));
    setScriptPrinted(false);
  }

  // ---- Dictation ----
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [dictationTarget, setDictationTarget] =
    useState<DictationTarget>("directions");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationTargetRef = useRef<DictationTarget>("directions");
  function chooseDictationTarget(target: DictationTarget) {
    dictationTargetRef.current = target;
    setDictationTarget(target);
  }

  useEffect(() => {
    setSpeechSupported(getSpeechRecognitionCtor() !== null);
    return () => recognitionRef.current?.stop();
  }, []);

  function toggleDictation() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-ZA";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event) => {
      let text = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result?.isFinal) text += result[0].transcript;
      }
      const chunk = text.trim();
      if (!chunk) return;
      const append = (prev: string) => (prev ? `${prev} ${chunk}` : chunk);
      if (dictationTargetRef.current === "directions") setDirections(append);
      else setScriptNote(append);
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    rec.onerror = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      recognitionRef.current = null;
    }
  }

  // ---- Pharmacy dispatch ----
  const savedPharmacy: PreferredPharmacy | null =
    patient.preferred_pharmacy_name && patient.preferred_pharmacy_email
      ? {
          name: patient.preferred_pharmacy_name,
          email: patient.preferred_pharmacy_email,
          phone: patient.preferred_pharmacy_phone ?? null,
        }
      : null;
  const [pharmacySource, setPharmacySource] = useState<PharmacySource>(
    savedPharmacy ? "saved" : "directory",
  );
  const [pharmacyQuery, setPharmacyQuery] = useState("");
  const [directoryPick, setDirectoryPick] = useState<PreferredPharmacy | null>(
    null,
  );
  const [customName, setCustomName] = useState("");
  const [customEmail, setCustomEmail] = useState("");
  const [customPhone, setCustomPhone] = useState("");

  const pharmacyResults = searchSaPharmacies(pharmacyQuery, 6);
  const customValid =
    customName.trim().length > 1 && EMAIL_RE.test(customEmail.trim());
  const pharmacy: PreferredPharmacy | null =
    pharmacySource === "saved"
      ? savedPharmacy
      : pharmacySource === "directory"
        ? directoryPick
        : customValid
          ? {
              id: "custom",
              name: customName.trim(),
              email: customEmail.trim(),
              phone: customPhone.trim() || null,
            }
          : null;

  const dispatchCheck = evaluatePharmacyDispatch(highestSchedule);
  const dispatchPayload =
    pharmacy && pharmacy.name.trim() && pharmacy.email.trim()
      ? buildPharmacyDispatchPayload({
          pharmacy,
          clinicName,
          practicePhone,
          clinicianName,
          clinicianHpcsa: hpcsa,
          clinicianBhf: bhf,
          patientName: patient.full_name,
          highestSchedule,
          itemCount: scriptItems.length,
          scriptDateSast: todayLong,
        })
      : null;

  const pharmacySourceOptions = savedPharmacy
    ? ([
        ["saved", "Saved preferred"],
        ["directory", "SA directory"],
        ["custom", "Custom / Local Pharmacy"],
      ] as const)
    : ([
        ["directory", "SA directory"],
        ["custom", "Custom / Local Pharmacy"],
      ] as const);

  // ---- Certificate state ----
  const todayIso = todaySastIso();
  const [unfitFrom, setUnfitFrom] = useState(todayIso);
  const [unfitTo, setUnfitTo] = useState(todayIso);
  const [basis, setBasis] = useState<CertBasis>("examination");
  const [includeDiagnosis, setIncludeDiagnosis] = useState(false);
  const [diagnosis, setDiagnosis] = useState("");
  const [certSignatureUrl, setCertSignatureUrl] = useState<string | null>(
    null,
  );
  const [certSignedAt, setCertSignedAt] = useState<string | null>(null);
  const [certPrinted, setCertPrinted] = useState(false);

  const dayCount = inclusiveDays(unfitFrom, unfitTo);
  const returnIso = dayCount !== null ? addDaysIso(unfitTo, 1) : null;
  const conditionText =
    includeDiagnosis && diagnosis.trim()
      ? diagnosis.trim()
      : "a medical condition";

  function applyDuration(days: number) {
    setUnfitTo(addDaysIso(unfitFrom, days - 1));
    setCertPrinted(false);
  }

  // ---- Signature pad ----
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111113";
    setHasInk(false);
  }, []);

  useEffect(() => {
    if (module !== "cert") return;
    setupCanvas();
    // Resizing clears the bitmap; the captured PNG (if any) is unaffected.
    window.addEventListener("resize", setupCanvas);
    return () => window.removeEventListener("resize", setupCanvas);
  }, [module, setupCanvas]);

  function pointFrom(e: ReactPointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPadDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const p = pointFrom(e);
    lastPointRef.current = p;
    const ctx = e.currentTarget.getContext("2d");
    if (ctx) {
      ctx.beginPath();
      ctx.fillStyle = "#111113";
      ctx.arc(p.x, p.y, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasInk(true);
  }

  function onPadMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = e.currentTarget.getContext("2d");
    const last = lastPointRef.current;
    const p = pointFrom(e);
    if (ctx && last) {
      // Mouse reports 0.5 while pressed; pens report real pressure.
      const pressure = e.pressure > 0 ? e.pressure : 0.5;
      ctx.lineWidth = 1.2 + pressure * 2.2;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    lastPointRef.current = p;
  }

  function onPadUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    drawingRef.current = false;
    lastPointRef.current = null;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    setHasInk(false);
    setCertSignatureUrl(null);
    setCertSignedAt(null);
    setCertPrinted(false);
  }

  function signAndTimestamp() {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk) return;
    setCertSignatureUrl(canvas.toDataURL("image/png"));
    setCertSignedAt(nowSastStamp());
  }

  // ---- Checkout handoff ----
  const [tariffCode, setTariffCode] = useState("");
  const [icd10Code, setIcd10Code] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [followUpOn, setFollowUpOn] = useState(false);
  const [followUpWeeks, setFollowUpWeeks] = useState<number | null>(null);
  const [followUpBooking, setFollowUpBooking] = useState<{
    appointmentId: string;
    labelSast: string;
  } | null>(null);
  const [showFollowUpCalendar, setShowFollowUpCalendar] = useState(false);
  const followUpDue =
    followUpOn && followUpWeeks ? followUpDueDate(new Date(), followUpWeeks) : null;
  const [feeInput, setFeeInput] = useState<string | null>(null);
  const [pushing, setPushing] = useState(false);
  const [pushedAt, setPushedAt] = useState<string | null>(null);

  const sickNoteStatus: SickNoteCheckoutStatus = certPrinted
    ? "printed"
    : certSignatureUrl
      ? "signed_ready"
      : "none";
  const scriptStatus: ScriptCheckoutStatus =
    scriptItems.length > 0
      ? scriptPrinted
        ? "printed_wet_sign"
        : "ready_wet_sign"
      : "none";
  const feeText = feeInput ?? String(defaultFee);
  const feeNumber = Number(feeText);
  const feeValid = feeText.trim() === "" || (Number.isFinite(feeNumber) && feeNumber >= 0);

  async function pushToReception() {
    if (pushing || !feeValid) return;
    setPushing(true);
    const sickNoteDates =
      sickNoteStatus !== "none" && dayCount !== null
        ? `${formatIsoLong(unfitFrom)} – ${formatIsoLong(unfitTo)} (${dayCount} day${dayCount === 1 ? "" : "s"})`
        : null;
    const scriptSummary =
      scriptItems.length > 0
        ? `${scriptItems.length} item${scriptItems.length === 1 ? "" : "s"} · highest ${highestSchedule} · ${scriptPrinted ? "printed for wet-sign" : "print & wet-sign before handover"}`
        : null;
    const card = await createCheckoutHandoff({
      patientId: patient.id,
      patientName: patient.full_name,
      patientPhoneE164: patient.phone_e164,
      paymentType: patient.payment_type,
      medicalAidScheme: patient.medical_aid_scheme,
      clinicianMemberId: activeStaff?.id ?? null,
      clinicianName,
      clinicianHpcsa: hpcsa,
      clinicianBhf: bhf,
      highestSchedule: scriptItems.length > 0 ? highestSchedule : null,
      scriptItemCount: scriptItems.length,
      preferredPharmacyName: pharmacy?.name ?? null,
      preferredPharmacyEmail: pharmacy?.email ?? null,
      preferredPharmacyPhone: pharmacy?.phone ?? null,
      tariffCode: tariffCode.trim() || null,
      icd10Code: icd10Code.trim() || null,
      sickNoteStatus,
      sickNoteDates,
      scriptStatus,
      scriptSummary,
      followUpReminder: followUpOn ? followUp.trim() || null : null,
      followUpWeeks: followUpOn ? followUpWeeks : null,
      followUpAppointmentId: followUpOn ? (followUpBooking?.appointmentId ?? null) : null,
      amountZar: feeText.trim() === "" ? null : feeNumber,
    });
    setPushing(false);
    if (card) setPushedAt(nowSastStamp());
  }

  function printDocument(kind: Module) {
    if (kind === "script") setScriptPrinted(true);
    else setCertPrinted(true);
    window.print();
  }

  // ---- Render ----
  const practiceHeader = (
    <>
      <h2>{clinicName}</h2>
      <p>
        <strong>{clinicianName}</strong>
        {activeStaff?.title ? ` · ${activeStaff.title}` : ""}
      </p>
      <p>
        HPCSA {hpcsa ?? "—"} · BHF Practice No. {bhf ?? "—"}
        {practicePhone ? ` · Tel ${practicePhone}` : ""}
      </p>
      <p>Date: {todayLong}</p>
      <hr className="rule" />
    </>
  );

  const patientBlock = (
    <div>
      <p>
        <strong>Patient:</strong> {patient.full_name}
      </p>
      <p>
        <strong>Phone:</strong> {patient.phone_e164}
      </p>
      <p>
        <strong>Payment:</strong> {paymentLabel}
      </p>
    </div>
  );

  const cellStyle = {
    textAlign: "left" as const,
    padding: "4px 6px 4px 0",
    borderBottom: "1px solid #e4e4e7",
    verticalAlign: "top" as const,
  };

  return (
    <div className="composer-grid">
      {/* Left: controls (hidden when printing) */}
      <div className="stack">
        {module === "script" ? (
          <>
            <section className="stack">
              <h2 className="section-title">Add medication</h2>
              <div className="autocomplete-wrap">
                <label htmlFor="sc-med">Search medicine (brand, generic, NAPPI)</label>
                <Input
                  id="sc-med"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={menuOpen && medResults.length > 0}
                  aria-controls="sc-med-menu"
                  aria-activedescendant={
                    menuOpen && medResults[highlight]
                      ? `sc-med-opt-${medResults[highlight].id}`
                      : undefined
                  }
                  autoComplete="off"
                  placeholder="e.g. Augmentin, paracetamol, S4…"
                  value={medQuery}
                  onChange={(e) => {
                    setMedQuery(e.target.value);
                    setMenuOpen(true);
                    setHighlight(0);
                  }}
                  onFocus={() => setMenuOpen(true)}
                  onBlur={() => setMenuOpen(false)}
                  onKeyDown={onMedKeyDown}
                />
                {menuOpen && medResults.length > 0 && (
                  <div
                    id="sc-med-menu"
                    role="listbox"
                    aria-label="Medicine suggestions"
                    className="autocomplete-menu"
                  >
                    {medResults.map((med, i) => (
                      <div
                        key={med.id}
                        id={`sc-med-opt-${med.id}`}
                        role="option"
                        aria-selected={i === highlight}
                        className="autocomplete-item"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setHighlight(i)}
                        onClick={() => pickMedicine(med)}
                      >
                        <span className="line">
                          <strong>{med.brandName}</strong>
                          <ScheduleBadge schedule={med.schedule} />
                        </span>
                        <small>
                          {med.genericName} · NAPPI {med.nappiCode} ·{" "}
                          {med.dosageForm}
                        </small>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedMed && selectedMedInfo && (
                <div className="stack">
                  <div className="line">
                    <strong>{selectedMed.brandName}</strong>
                    <small>{selectedMed.genericName}</small>
                    <ScheduleBadge schedule={selectedMed.schedule} />
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label="Clear selected medicine"
                      onClick={() => {
                        setSelectedMed(null);
                        setMedQuery("");
                      }}
                    >
                      <IconX size={12} />
                    </Button>
                  </div>

                  <div>
                    <label htmlFor="sc-strength">Strength</label>
                    <div className="chip-row" role="group" aria-label="Strength">
                      {selectedMed.strengths.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="chip-btn"
                          aria-pressed={strength === s}
                          onClick={() => setStrength(s)}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                    <Input
                      id="sc-strength"
                      className="mt-2"
                      value={strength}
                      onChange={(e) => setStrength(e.target.value)}
                      placeholder="Custom strength"
                    />
                  </div>

                  <div>
                    <label htmlFor="sc-directions">Directions (Sig)</label>
                    <div
                      className="chip-row"
                      role="group"
                      aria-label="Quick directions"
                    >
                      {selectedMed.quickDirections.map((d) => (
                        <button
                          key={d}
                          type="button"
                          className="chip-btn"
                          aria-pressed={directions === d}
                          onClick={() => setDirections(d)}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                    <Textarea
                      id="sc-directions"
                      className="mt-2"
                      rows={2}
                      value={directions}
                      onChange={(e) => setDirections(e.target.value)}
                    />
                  </div>

                  <div className="line">
                    <div className="grow">
                      <label htmlFor="sc-qty">Quantity</label>
                      <Input
                        id="sc-qty"
                        value={quantity}
                        onChange={(e) => setQuantity(e.target.value)}
                      />
                    </div>
                    <div className="grow">
                      <label htmlFor="sc-repeats">Repeats</label>
                      <Input
                        id="sc-repeats"
                        type="number"
                        min={0}
                        max={selectedMedInfo.maxRepeats}
                        disabled={selectedMedControlled}
                        value={selectedMedControlled ? 0 : repeats}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          setRepeats(
                            Number.isFinite(n)
                              ? Math.max(
                                  0,
                                  Math.min(
                                    selectedMedInfo.maxRepeats,
                                    Math.floor(n),
                                  ),
                                )
                              : 0,
                          );
                        }}
                      />
                    </div>
                  </div>
                  {selectedMedControlled && (
                    <small>
                      {selectedMed.schedule} controlled substance — repeats
                      locked at 0.
                    </small>
                  )}

                  <div>
                    <div className="line">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!speechSupported}
                        aria-pressed={listening}
                        onClick={toggleDictation}
                      >
                        <IconMic size={14} />{" "}
                        {listening ? "Stop dictation" : "Dictate"}
                      </Button>
                      {speechSupported && (
                        <SegmentedControl
                          label="Dictation target"
                          value={dictationTarget}
                          onChange={chooseDictationTarget}
                          options={DICTATION_OPTIONS}
                        />
                      )}
                    </div>
                    <small>
                      {speechSupported
                        ? listening
                          ? "Listening… dictated text is appended — review before adding."
                          : "Optional: dictate into directions or the script note."
                        : "Dictation isn't available in this browser — typing works as normal."}
                    </small>
                  </div>

                  <Button
                    onClick={addToScript}
                    disabled={!directions.trim()}
                  >
                    <IconPlus size={14} /> Add to Script
                  </Button>
                </div>
              )}

              <div>
                <label htmlFor="sc-note">Script note (optional)</label>
                <Textarea
                  id="sc-note"
                  rows={2}
                  value={scriptNote}
                  onChange={(e) => setScriptNote(e.target.value)}
                  placeholder="e.g. Generic substitution permitted"
                />
              </div>
            </section>

            <section className="stack">
              <div className="line">
                <h2 className="section-title grow">Script items</h2>
                {scriptItems.length > 0 && (
                  <>
                    <small>Highest schedule</small>
                    <ScheduleBadge schedule={highestSchedule} />
                  </>
                )}
              </div>
              {scriptItems.length === 0 ? (
                <p>No items yet. Search a medicine above to start the script.</p>
              ) : (
                <ul>
                  {scriptItems.map((item) => (
                    <li key={item.id} className="line">
                      <div className="grow">
                        <strong>{item.medicine.brandName}</strong>{" "}
                        {item.strength}{" "}
                        <ScheduleBadge schedule={item.medicine.schedule} />
                        <p>
                          {item.directions} · Qty {item.quantity} · Repeats{" "}
                          {item.repeats}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={`Remove ${item.medicine.brandName}`}
                        onClick={() => removeItem(item.id)}
                      >
                        <IconTrash size={14} />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="clinical-banner" role="note">
                <IconShield size={16} />
                <div>
                  <strong>Medicines Act Reg 33 / ECTA</strong>
                  {scriptItems.length > 0 && <p>{highestInfo.notice}</p>}
                  <p>
                    Stylus/Wacom signature images are NOT valid on South
                    African prescriptions under Medicines Act Regulation 33
                    and ECTA. Print for Wet-Sign (or use an accredited AES in
                    v2). Approving or saving a visit note never auto-signs or
                    issues a script.
                  </p>
                </div>
              </div>

              <div className="actions">
                <Button
                  disabled={scriptItems.length === 0}
                  onClick={() => printDocument("script")}
                >
                  <IconPrinter size={14} /> Print Script
                </Button>
                {scriptPrinted && (
                  <StatusBadge tone="success">Printed · wet-sign</StatusBadge>
                )}
              </div>
            </section>

            {scriptItems.length > 0 && (
              <section className="compliance-callout stack">
                <div className="line">
                  <IconSend size={14} />
                  <strong className="grow">Pharmacy dispatch (Phase 1)</strong>
                  <ScheduleBadge schedule={highestSchedule} />
                </div>
                {!dispatchCheck.allowed ? (
                  <div className="notice danger" role="alert">
                    <strong>Email dispatch blocked.</strong>
                    <p>{dispatchCheck.complianceNotice}</p>
                  </div>
                ) : (
                  <>
                    <SegmentedControl
                      label="Pharmacy source"
                      value={pharmacySource}
                      onChange={setPharmacySource}
                      options={pharmacySourceOptions}
                    />
                    {pharmacySource === "saved" && savedPharmacy && (
                      <p>
                        Patient&apos;s preferred pharmacy:{" "}
                        <strong>{savedPharmacy.name}</strong> ·{" "}
                        <code>{savedPharmacy.email}</code>
                        {savedPharmacy.phone ? ` · ${savedPharmacy.phone}` : ""}
                      </p>
                    )}
                    {pharmacySource === "directory" && (
                      <div className="stack">
                        <label htmlFor="sc-pharm-q">
                          <IconSearch size={12} /> Search SA pharmacies
                        </label>
                        <Input
                          id="sc-pharm-q"
                          type="search"
                          value={pharmacyQuery}
                          onChange={(e) => setPharmacyQuery(e.target.value)}
                          placeholder="Clicks, Dis-Chem, Medirite, city…"
                        />
                        <div className="chip-row" role="group" aria-label="Pharmacies">
                          {pharmacyResults.map((ph) => (
                            <button
                              key={ph.id}
                              type="button"
                              className="chip-btn"
                              aria-pressed={directoryPick?.id === ph.id}
                              title={`${hasDispensaryEmail(ph) ? ph.email : "Email needed"} · ${ph.phone}`}
                              onClick={() => {
                                if (!hasDispensaryEmail(ph)) {
                                  // No published email: prefill Custom so staff type it in.
                                  setCustomName(ph.name);
                                  setCustomEmail("");
                                  setCustomPhone(ph.phone);
                                  setPharmacySource("custom");
                                  return;
                                }
                                setDirectoryPick({
                                  id: ph.id,
                                  name: ph.name,
                                  email: ph.email,
                                  phone: ph.phone,
                                });
                              }}
                            >
                              {ph.name}
                            </button>
                          ))}
                          {pharmacyResults.length === 0 && (
                            <small>No pharmacies match — try Custom.</small>
                          )}
                        </div>
                        {directoryPick && (
                          <small>
                            {directoryPick.name} · {directoryPick.email}
                            {directoryPick.phone ? ` · ${directoryPick.phone}` : ""}
                          </small>
                        )}
                      </div>
                    )}
                    {pharmacySource === "custom" && (
                      <div className="stack">
                        <div>
                          <label htmlFor="sc-pharm-name">Pharmacy name</label>
                          <Input
                            id="sc-pharm-name"
                            value={customName}
                            onChange={(e) => setCustomName(e.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor="sc-pharm-email">Dispensary email</label>
                          <Input
                            id="sc-pharm-email"
                            type="email"
                            value={customEmail}
                            onChange={(e) => setCustomEmail(e.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor="sc-pharm-phone">Phone (optional)</label>
                          <Input
                            id="sc-pharm-phone"
                            type="tel"
                            value={customPhone}
                            onChange={(e) => setCustomPhone(e.target.value)}
                          />
                        </div>
                      </div>
                    )}

                    {dispatchPayload && !dispatchPayload.blocked && pharmacy ? (
                      <>
                        <div className="actions">
                          <a
                            href={dispatchPayload.mailtoUrl}
                            className="btn-default"
                          >
                            <IconSend size={14} /> Send to {pharmacy.name}
                          </a>
                          <Button
                            variant="outline"
                            onClick={() =>
                              void copyText(
                                dispatchPayload.copyHeaderText,
                                "Pharmacy dispatch header copied.",
                              )
                            }
                          >
                            <IconCopy size={14} /> Copy Dispatch Header
                          </Button>
                        </div>
                        <small>
                          {dispatchCheck.complianceNotice} Attach the scanned
                          wet-signed script before sending.
                        </small>
                      </>
                    ) : (
                      <small>
                        Choose a pharmacy with a dispensary email to enable
                        dispatch.
                      </small>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        ) : (
          <>
            <section className="stack">
              <h2 className="section-title">Unfit for duty</h2>
              <div className="line">
                <div className="grow">
                  <label htmlFor="sc-from">Unfit From</label>
                  <Input
                    id="sc-from"
                    type="date"
                    value={unfitFrom}
                    onChange={(e) => {
                      const v = e.target.value;
                      setUnfitFrom(v);
                      if (v && unfitTo < v) setUnfitTo(v);
                      setCertPrinted(false);
                    }}
                  />
                </div>
                <div className="grow">
                  <label htmlFor="sc-to">Unfit To</label>
                  <Input
                    id="sc-to"
                    type="date"
                    min={unfitFrom}
                    value={unfitTo}
                    onChange={(e) => {
                      setUnfitTo(e.target.value);
                      setCertPrinted(false);
                    }}
                  />
                </div>
              </div>
              <div className="chip-row" role="group" aria-label="Quick duration">
                {DURATION_PILLS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="chip-btn"
                    aria-pressed={dayCount === d}
                    onClick={() => applyDuration(d)}
                  >
                    {d} day{d === 1 ? "" : "s"}
                  </button>
                ))}
              </div>
              {dayCount !== null && returnIso ? (
                <small>
                  {dayCount} day{dayCount === 1 ? "" : "s"} inclusive · may
                  return to work on {formatIsoLong(returnIso)}
                </small>
              ) : (
                <small className="notice danger">
                  &ldquo;Unfit To&rdquo; must be on or after &ldquo;Unfit
                  From&rdquo;.
                </small>
              )}
            </section>

            <section className="stack">
              <h2 className="section-title">Basis &amp; condition</h2>
              <SegmentedControl
                label="Basis of certificate"
                value={basis}
                onChange={setBasis}
                options={BASIS_OPTIONS}
              />
              <label className="line">
                <Toggle
                  checked={includeDiagnosis}
                  onChange={(e) => setIncludeDiagnosis(e.target.checked)}
                />
                Include diagnosis on certificate?
              </label>
              {includeDiagnosis ? (
                <div>
                  <label htmlFor="sc-diagnosis">Diagnosis / reason</label>
                  <Input
                    id="sc-diagnosis"
                    value={diagnosis}
                    onChange={(e) => setDiagnosis(e.target.value)}
                  />
                  <small>
                    HPCSA Rule 16: confirm the patient has explicitly consented
                    to disclosing the diagnosis to their employer.
                  </small>
                </div>
              ) : (
                <small>
                  HPCSA Rule 16 privacy: the certificate will state &ldquo;a
                  medical condition&rdquo;.
                </small>
              )}
            </section>

            <section className="sig-pad-wrap">
              <div className="line">
                <IconPen size={14} />
                <strong className="grow">Clinician signature</strong>
                {certSignedAt && (
                  <StatusBadge tone="success">Signed {certSignedAt}</StatusBadge>
                )}
              </div>
              <canvas
                ref={canvasRef}
                className="sig-pad"
                style={{ touchAction: "none", background: "#f8fafc" }}
                aria-label="Signature pad — sign with stylus, finger or mouse"
                onPointerDown={onPadDown}
                onPointerMove={onPadMove}
                onPointerUp={onPadUp}
                onPointerCancel={onPadUp}
              />
              <div className="actions">
                <Button variant="outline" size="sm" onClick={clearSignature}>
                  Clear
                </Button>
                <Button size="sm" disabled={!hasInk} onClick={signAndTimestamp}>
                  <IconCheck size={14} /> Sign &amp; Timestamp
                </Button>
              </div>
              <small>
                Signature images are for medical certificates only — never on
                prescriptions.
              </small>
            </section>

            <div className="actions">
              <Button
                disabled={dayCount === null}
                onClick={() => printDocument("cert")}
              >
                <IconPrinter size={14} /> Print Certificate
              </Button>
              {certPrinted && <StatusBadge tone="success">Printed</StatusBadge>}
            </div>
          </>
        )}

        {/* Follow-up */}
        <section className="stack">
          <label className="line">
            <Toggle
              checked={followUpOn}
              disabled={followUpBooking !== null}
              onChange={(e) => {
                setFollowUpOn(e.target.checked);
                if (!e.target.checked) setShowFollowUpCalendar(false);
              }}
            />
            <span className="section-title">Follow-up</span>
          </label>
          {followUpOn && (
            <>
              <div className="chip-row" role="group" aria-label="Follow-up in">
                {FOLLOW_UP_WEEK_OPTIONS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    className="chip-btn"
                    aria-pressed={followUpWeeks === w}
                    disabled={followUpBooking !== null}
                    onClick={() => {
                      setFollowUpWeeks(w);
                      setShowFollowUpCalendar(true);
                    }}
                  >
                    {formatFollowUpWeeks(w)}
                  </button>
                ))}
              </div>
              <Input
                aria-label="Follow-up note for reception"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="Note for reception (optional), e.g. sooner if not improving"
              />
              {followUpBooking ? (
                <div className="line">
                  <StatusBadge tone="success">
                    <IconCheck size={12} /> Booked {followUpBooking.labelSast}
                  </StatusBadge>
                </div>
              ) : followUpWeeks && showFollowUpCalendar ? (
                <FollowUpBooker
                  model={model}
                  patient={{
                    name: patient.full_name,
                    phoneE164: patient.phone_e164,
                    paymentType: patient.payment_type,
                    medicalAidScheme: patient.medical_aid_scheme,
                  }}
                  dueDate={followUpDue}
                  onBooked={(b) => {
                    setFollowUpBooking({ appointmentId: b.appointmentId, labelSast: b.labelSast });
                    setShowFollowUpCalendar(false);
                  }}
                  onClose={() => setShowFollowUpCalendar(false)}
                />
              ) : followUpWeeks ? (
                <div className="line">
                  <small className="grow" style={{ margin: 0 }}>
                    Reception will book it at checkout.
                  </small>
                  <Button size="sm" variant="outline" onClick={() => setShowFollowUpCalendar(true)}>
                    Book now with patient
                  </Button>
                </div>
              ) : (
                <small>Pick when the patient should come back.</small>
              )}
            </>
          )}
        </section>

        {/* Push to Reception Checkout */}
        <section className="compliance-callout stack">
          <div className="line">
            <IconSend size={14} />
            <strong className="grow">Push to Reception Checkout</strong>
          </div>
          <div>
            <label htmlFor="sc-tariff">Tariff code</label>
            <div className="chip-row" role="group" aria-label="Tariff quick codes">
              {SA_TARIFF_QUICK_CODES.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  className="chip-btn"
                  title={c.label}
                  aria-pressed={tariffCode === c.code}
                  onClick={() => setTariffCode(c.code)}
                >
                  {c.code}
                </button>
              ))}
            </div>
            <Input
              id="sc-tariff"
              className="mt-2"
              value={tariffCode}
              onChange={(e) => setTariffCode(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="sc-icd">ICD-10 (optional)</label>
            <div className="chip-row" role="group" aria-label="ICD-10 quick codes">
              {SA_ICD10_QUICK_CODES.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  className="chip-btn"
                  title={c.label}
                  aria-pressed={icd10Code === c.code}
                  onClick={() => setIcd10Code(c.code)}
                >
                  {c.code}
                </button>
              ))}
            </div>
            <Input
              id="sc-icd"
              className="mt-2"
              value={icd10Code}
              onChange={(e) => setIcd10Code(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="sc-fee">Consult fee (ZAR)</label>
            <Input
              id="sc-fee"
              type="number"
              min={0}
              step="0.01"
              value={feeText}
              onChange={(e) => setFeeInput(e.target.value)}
            />
            {feeValid && feeText.trim() !== "" && (
              <small>{formatZar(feeNumber)}</small>
            )}
          </div>
          <div className="line">
            <StatusBadge>Script: {scriptStatus.replace(/_/g, " ")}</StatusBadge>
            <StatusBadge>
              Sick note: {sickNoteStatus.replace(/_/g, " ")}
            </StatusBadge>
            {pharmacy && <StatusBadge>Pharmacy: {pharmacy.name}</StatusBadge>}
            {followUpOn && followUpWeeks && (
              <StatusBadge tone={followUpBooking ? "success" : ""}>
                Follow-up: {followUpBooking ? "booked" : formatFollowUpWeeks(followUpWeeks)}
              </StatusBadge>
            )}
          </div>
          <div className="actions">
            <Button
              disabled={pushing || !feeValid}
              onClick={() => void pushToReception()}
            >
              <IconSend size={14} />{" "}
              {pushing ? "Pushing…" : "Push to Reception Checkout"}
            </Button>
            {pushedAt && (
              <StatusBadge tone="success">Pushed {pushedAt}</StatusBadge>
            )}
          </div>
          <small>
            Reception sees billing &amp; paperwork status only — private visit
            notes are never shared.
          </small>
        </section>
      </div>

      {/* Right: live print preview */}
      <div>
        {module === "script" ? (
          <article className="print-sheet" aria-label="Prescription preview">
            {practiceHeader}
            {patientBlock}
            <hr className="rule rule-light" />
            <h3>Rx</h3>
            {scriptItems.length === 0 ? (
              <p>No items on this script yet.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    {["Drug", "Strength", "NAPPI", "Sch.", "Qty", "Rpt", "Sig"].map(
                      (h) => (
                        <th key={h} style={cellStyle}>
                          <strong>{h}</strong>
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {scriptItems.map((item) => (
                    <tr key={item.id}>
                      <td style={cellStyle}>
                        <span>
                          {item.medicine.brandName}
                          <br />
                          <small>{item.medicine.genericName}</small>
                        </span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.strength}</span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.medicine.nappiCode}</span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.medicine.schedule}</span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.quantity}</span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.repeats}</span>
                      </td>
                      <td style={cellStyle}>
                        <span>{item.directions}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {scriptNote.trim() && (
              <p style={{ marginTop: 10 }}>
                <strong>Note:</strong> {scriptNote.trim()}
              </p>
            )}
            {scriptItems.length > 0 && (
              <p style={{ marginTop: 10 }}>
                <small>
                  Highest schedule: {highestSchedule}
                  {isControlledSchedule(highestSchedule)
                    ? " — controlled substance, original wet-signed script required."
                    : ""}
                </small>
              </p>
            )}
            {/* Wet-ink only: never render a stylus/canvas bitmap on a script. */}
            <p style={{ marginTop: 48 }}>
              Prescriber Wet-Ink Signature: _______________________
            </p>
            <p>
              <small>
                {clinicianName} · HPCSA {hpcsa ?? "—"} · {todayLong}
              </small>
            </p>
          </article>
        ) : (
          <article className="print-sheet" aria-label="Medical certificate preview">
            {practiceHeader}
            <h1 style={{ textAlign: "center", fontSize: 20 }}>
              Medical Certificate
            </h1>
            {patientBlock}
            <hr className="rule rule-light" />
            <p>
              This is to certify that <strong>{patient.full_name}</strong> was{" "}
              {basis === "examination"
                ? "seen by me and, following personal examination,"
                : "seen by me and, as informed by the patient,"}{" "}
              is/was unfit for duty due to <strong>{conditionText}</strong>.
            </p>
            <p style={{ marginTop: 10 }}>
              <strong>Unfit from:</strong> {formatIsoLong(unfitFrom)}{" "}
              <strong>to:</strong> {formatIsoLong(unfitTo)}
              {dayCount !== null &&
                ` (${dayCount} day${dayCount === 1 ? "" : "s"} inclusive)`}
            </p>
            {returnIso && (
              <p>
                <strong>May return to work on:</strong>{" "}
                {formatIsoLong(returnIso)}
              </p>
            )}
            <p>
              <strong>Basis:</strong>{" "}
              {basis === "examination"
                ? "following personal examination"
                : "as informed by the patient"}
            </p>
            <div style={{ marginTop: 32 }}>
              {certSignatureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={certSignatureUrl} alt="Clinician signature" />
              ) : (
                <p style={{ marginTop: 40 }}>_______________________</p>
              )}
              <p>
                <strong>{clinicianName}</strong> · HPCSA {hpcsa ?? "—"} · BHF{" "}
                {bhf ?? "—"}
              </p>
              {certSignedAt && (
                <p>
                  <small>Signed {certSignedAt}</small>
                </p>
              )}
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
