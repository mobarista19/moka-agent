"use client";
import { Select, Button, Toast, BrailleSpinner } from "@/components/ui";

import { TopBar, Breadcrumb, ThemeToggle } from "@/components/shell";
import Link from "next/link";
import { useState } from "react";
import CallbacksView from "./CallbacksView";
import AppointmentsView from "./AppointmentsView";
import WalkInsView from "./WalkInsView";
import PatientsView from "./PatientsView";
import ReceiptsView from "./ReceiptsView";
import SettingsView from "./SettingsView";
import useDashboard, {
  SANDBOX_CLINICS,
  type SandboxRole,
} from "./useDashboard";
export default function DashboardShell() {
  const model = useDashboard();
  const { modal, setModal } = model;
  const {
    clinicId,
    role,
    setRole,
    tab,
    setTab,
    clinic,
    callbacks,
    appointments,
    patients,
    receipts,
    mode,
    loading,
    banner,
    error,
    setError,
    busyKey,
    setNotes,
    setNotesStatus,
    setVisitSummary,
    setFollowUpPlan,
    resetForClinicSwitch,
    sendReminders,
    runEscalationSweep,
    portalUrl,
    waitingCount,
  } = model;
  const [open, setOpen] = useState(false);
  const items = [
    ["callbacks", "Callback Queue", callbacks.length, "Run SLA Check"],
    [
      "appointments",
      "Live Appointments",
      appointments.length,
      "Send Batch Reminders",
    ],
    ["walkins", "Walk-In Queue", waitingCount, "Check In Walk-In"],
    ["patients", "Patients & Notes", patients.length, "Add Patient"],
    ["receipts", "Receipts", receipts.length, "Issue Receipt"],
    ["settings", "Clinic Settings", null, "Save Settings"],
  ] as const;
  const current = items.find((i) => i[0] === tab)!;
  const demo = mode === "demo";
  const View = {
    callbacks: CallbacksView,
    appointments: AppointmentsView,
    walkins: WalkInsView,
    patients: PatientsView,
    receipts: ReceiptsView,
    settings: SettingsView,
  }[tab];
  return (
    <main
      className="workspace"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      {open && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <aside className={open ? "shown" : ""}>
        <div className="brand">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden
          >
            <rect width="24" height="24" rx="6" fill="var(--primary)" />
            <path
              d="M5 17V7l7 8 7-8v10"
              stroke="white"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
          <Link href="/">Moka Agent</Link>
        </div>
        {demo && (
          <div className="switches">
            <label>
              Clinic
              <Select
                disabled={loading}
                value={clinicId}
                onChange={(e) => resetForClinicSwitch(e.target.value)}
              >
                {SANDBOX_CLINICS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Sandbox role
              <Select
                disabled={loading}
                value={role}
                onChange={(e) => {
                  setNotes([]);
                  setVisitSummary("");
                  setFollowUpPlan("");
                  setNotesStatus("loading");
                  setRole(e.target.value as SandboxRole);
                }}
              >
                <option value="owner">Owner / Clinician</option>
                <option value="reception">Reception</option>
              </Select>
            </label>
          </div>
        )}
        <nav>
          {items.map(([id, title, count]) => (
            <button
              key={id}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => {
                setTab(id);
                setOpen(false);
                setError(null);
              }}
            >
              {title}
              <span>{count}</span>
            </button>
          ))}
        </nav>
        <footer>
          {demo && (
            <p className="px-2 pb-2 md:hidden">Fictional Sandbox Only</p>
          )}
          <Link href="/simulator">Call &amp; WhatsApp Simulator</Link>
          {clinic && (
            <Link href={"/book/" + clinic.slug} target="_blank">
              Public Booking Page ↗
            </Link>
          )}
          {portalUrl && (
            <a href={portalUrl} target="_blank" rel="noopener noreferrer">
              Open {clinic?.pms_name || "VeriClaim"} ↗
            </a>
          )}
          <ThemeToggle />
        </footer>
      </aside>
      <div className="well">
        <TopBar>
          <button
            className="drawer"
            aria-label="Navigation"
            onClick={() => setOpen(true)}
          >
            ☰
          </button>
          <Breadcrumb
            title={current[1]}
            clinic={clinic?.name.replace(" (Sandbox)", "")}
          />
          <span className={demo ? "sandbox" : "live"}>
            {demo ? "Fictional Sandbox Only" : "Live · RLS enforced"}
          </span>
          <Button
            disabled={loading || !!busyKey || !clinic}
            type={tab === "settings" ? "submit" : "button"}
            form={tab === "settings" ? "settings" : undefined}
            onClick={() => {
              setError(null);
              if (tab === "callbacks") void runEscalationSweep();
              else if (tab === "appointments") void sendReminders();
              else if (tab !== "settings") setModal(true);
            }}
          >
            {busyKey && <BrailleSpinner />}
            {current[3]}
          </Button>
        </TopBar>
        <div key={tab} className="content">
          {error && !modal && (
            <div role="alert" className="notice danger">
              {error}
            </div>
          )}
          {loading ? <BrailleSpinner /> : clinic && <View model={model} />}
        </div>
        {banner && <Toast>{banner}</Toast>}
      </div>
    </main>
  );
}
