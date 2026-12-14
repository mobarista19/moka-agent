"use client";
import {
  Select,
  Button,
  Toast,
  BrailleSpinner,
  Dialog,
  Input,
  Toggle,
  PaymentPicker,
} from "@/components/ui";
import {
  TopBar,
  Breadcrumb,
  ThemeToggle,
  BrandMark,
} from "@/components/shell";
import {
  IconHome,
  IconInbox,
  IconToday,
  IconSchedule,
  IconPatients,
  IconPrescription,
  IconVisitNotes,
  IconInsights,
  IconSettings,
  IconPanelOpen,
  IconPanelClose,
  IconSpark,
  IconPhone,
  IconExternalLink,
} from "@/components/icons";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { searchSaPharmacies } from "@/lib/clinical/sa-pharmacies";
import {
  canViewClinicianNav,
  canViewPracticeNav,
  getVisibleNavTabs,
} from "@/lib/staff/profiles";
import HomeView from "./HomeView";
import InboxView from "./InboxView";
import TodayView from "./TodayView";
import ScheduleView from "./ScheduleView";
import PatientsView from "./PatientsView";
import ScriptsCertsView from "./ScriptsCertsView";
import VisitNotesView from "./VisitNotesView";
import InsightsView from "./InsightsView";
import SettingsView from "./SettingsView";
import useDashboard, {
  SANDBOX_CLINICS,
  LANGUAGES,
  RECEIPT_METHODS,
  type Dashboard,
  type TabKey,
  type WalkInPriority,
  type ReceiptPaymentMethod,
} from "./useDashboard";

type NavItem = {
  id: TabKey;
  label: string;
  icon: ReactNode;
  badge?: ReactNode;
};

const TAB_META: Record<TabKey, { title: string; cta: string }> = {
  home: { title: "Home", cta: "+ Walk-in" },
  inbox: { title: "Inbox", cta: "Run SLA Check" },
  today: { title: "Today", cta: "+ Walk-in" },
  schedule: { title: "Schedule", cta: "Batch Reminders" },
  patients: { title: "Patients", cta: "+ Add Patient" },
  scripts: { title: "Scripts & Certs", cta: "Print Document" },
  notes: { title: "Visit Notes", cta: "Scripts & Certs" },
  insights: { title: "Insights", cta: "+ Walk-in" },
  settings: { title: "Settings", cta: "Save Settings" },
};

const VIEWS: Record<TabKey, (props: { model: Dashboard }) => ReactNode> = {
  home: HomeView,
  inbox: InboxView,
  today: TodayView,
  schedule: ScheduleView,
  patients: PatientsView,
  scripts: ScriptsCertsView,
  notes: VisitNotesView,
  insights: InsightsView,
  settings: SettingsView,
};

const countBadge = (n: number) =>
  n > 0 ? <span className="nav-badge">{n}</span> : undefined;

export default function DashboardShell() {
  const model = useDashboard();
  const {
    clinicId,
    role,
    tab,
    setTab,
    clinic,
    appointments,
    patients,
    mode,
    loading,
    banner,
    error,
    setError,
    busyKey,
    activeModal,
    setActiveModal,
    staffProfiles,
    activeStaffId,
    switchStaffProfile,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    resetForClinicSwitch,
    sendReminders,
    runEscalationSweep,
    pmsEnabled,
    pmsLabel,
    portalUrl,
    openCallbacksCount,
    readyCheckoutCount,
    activeRoomsCount,
  } = model;
  const [open, setOpen] = useState(false);
  const demo = mode === "demo";

  // Fall back to Home if the active tab is not visible for this role.
  const activeTab: TabKey = getVisibleNavTabs(role).includes(tab)
    ? tab
    : "home";
  const activeMeta = TAB_META[activeTab];
  const View = VIEWS[activeTab];

  const todayCount = readyCheckoutCount + activeRoomsCount;
  const primaryNav: NavItem[] = [
    { id: "home", label: "Home", icon: <IconHome className="nav-icon" /> },
    {
      id: "inbox",
      label: "Inbox",
      icon: <IconInbox className="nav-icon" />,
      badge:
        openCallbacksCount > 0 ? (
          <span className="nav-badge badge-red">{openCallbacksCount}</span>
        ) : undefined,
    },
    {
      id: "today",
      label: "Today",
      icon: <IconToday className="nav-icon" />,
      badge: countBadge(todayCount),
    },
    {
      id: "schedule",
      label: "Schedule",
      icon: <IconSchedule className="nav-icon" />,
      badge: countBadge(appointments.length),
    },
    {
      id: "patients",
      label: "Patients",
      icon: <IconPatients className="nav-icon" />,
      badge: countBadge(patients.length),
    },
  ];
  const clinicianNav: NavItem[] = [
    {
      id: "scripts",
      label: "Scripts & Certs",
      icon: <IconPrescription className="nav-icon" />,
    },
    {
      id: "notes",
      label: "Visit Notes",
      icon: <IconVisitNotes className="nav-icon" />,
    },
  ];
  const practiceNav: NavItem[] = [
    {
      id: "insights",
      label: "Insights",
      icon: <IconInsights className="nav-icon" />,
    },
    {
      id: "settings",
      label: "Settings",
      icon: <IconSettings className="nav-icon" />,
    },
  ];

  function renderNavItem({ id, label, icon, badge }: NavItem) {
    return (
      <button
        key={id}
        type="button"
        className="nav-item"
        aria-current={activeTab === id ? "page" : undefined}
        title={label}
        onClick={() => {
          setTab(id);
          setOpen(false);
          setError(null);
        }}
      >
        {icon}
        <span className="nav-label">{label}</span>
        {badge}
      </button>
    );
  }

  function runPrimaryAction() {
    setError(null);
    switch (activeTab) {
      case "home":
      case "today":
      case "insights":
        setActiveModal("walkin");
        break;
      case "inbox":
        void runEscalationSweep();
        break;
      case "schedule":
        void sendReminders();
        break;
      case "patients":
        setActiveModal("patient");
        break;
      case "scripts":
        window.print();
        break;
      case "notes":
        setTab("scripts");
        break;
      case "settings":
        // Submits the settings form via type="submit" / form="settings".
        break;
    }
  }

  const activeStaffOptions = staffProfiles.filter((s) => s.isActive);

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
      <aside
        className={`sidebar${sidebarCollapsed ? " collapsed" : ""}${open ? " shown" : ""}`}
      >
        <div className="sidebar-head">
          <Link href="/" className="brand-link" aria-label="Moka home">
            <BrandMark compact={sidebarCollapsed} />
          </Link>
          <button
            type="button"
            className="sidebar-toggle btn-ghost"
            onClick={toggleSidebarCollapsed}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <IconPanelOpen /> : <IconPanelClose />}
          </button>
        </div>
        {demo && (
          <div className="switches">
            <label>
              <span className="inline-flex items-center gap-1">
                <IconSpark size={12} className="text-[var(--brand-aqua)]" />
                Clinic
              </span>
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
              Active staff
              <Select
                disabled={loading || activeStaffOptions.length === 0}
                value={activeStaffId}
                onChange={(e) => switchStaffProfile(e.target.value)}
              >
                {activeStaffOptions.length === 0 ? (
                  <option value={activeStaffId} disabled>
                    No active staff
                  </option>
                ) : (
                  activeStaffOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${p.name} · ${p.title}`}
                    </option>
                  ))
                )}
              </Select>
            </label>
          </div>
        )}
        <nav className="nav-section">{primaryNav.map(renderNavItem)}</nav>
        {canViewClinicianNav(role) && (
          <nav className="nav-section" aria-label="Clinician">
            <div className="nav-group-label">Clinician</div>
            {clinicianNav.map(renderNavItem)}
          </nav>
        )}
        {canViewPracticeNav(role) && (
          <nav className="nav-section" aria-label="Practice">
            <div className="nav-group-label">Practice</div>
            {practiceNav.map(renderNavItem)}
          </nav>
        )}
        <footer>
          <Link href="/simulator" title="Call & WhatsApp Simulator">
            <IconPhone size={15} />
            <span className="sidebar-hide">Call &amp; WhatsApp Simulator</span>
          </Link>
          {clinic && (
            <Link
              href={`/book/${clinic.slug}`}
              target="_blank"
              title="Public Booking Page"
            >
              <IconExternalLink size={15} />
              <span className="sidebar-hide">Public Booking Page</span>
            </Link>
          )}
          <ThemeToggle compact={sidebarCollapsed} />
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
            title={activeMeta.title}
            clinic={clinic?.name.replace(" (Sandbox)", "")}
          />
          <span className={demo ? "sandbox" : "live"}>
            {demo ? "Fictional Sandbox Only" : "Live · RLS enforced"}
          </span>
          {pmsEnabled && portalUrl && (
            <a
              href={portalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pms-link"
            >
              Open {pmsLabel} <IconExternalLink size={12} />
            </a>
          )}
          <Button
            disabled={loading || !!busyKey || !clinic}
            type={activeTab === "settings" ? "submit" : "button"}
            form={activeTab === "settings" ? "settings" : undefined}
            onClick={runPrimaryAction}
          >
            {busyKey && <BrailleSpinner />}
            {activeMeta.cta}
          </Button>
        </TopBar>
        <div key={activeTab} className="content">
          {error && !activeModal && (
            <div role="alert" className="notice danger">
              {error}
            </div>
          )}
          {loading ? <BrailleSpinner /> : clinic && <View model={model} />}
        </div>
        {banner && <Toast>{banner}</Toast>}
      </div>
      <GlobalModals model={model} />
    </main>
  );
}

function GlobalModals({ model }: { model: Dashboard }) {
  const {
    activeModal,
    setActiveModal,
    error,
    setError,
    busyKey,
    defaultFee,
    submitWalkIn,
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
    submitPatient,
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
    submitReceiptForm,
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
    invoiceSenderEnabled,
    activeInvoiceChannel,
    rcSendInvoice,
    setRcSendInvoice,
  } = model;
  const [pharmQuery, setPharmQuery] = useState("");
  const pharmResults = searchSaPharmacies(pharmQuery, 8);

  const close = () => {
    setActiveModal(null);
    setError(null);
  };

  function pickPharmacy(id: string) {
    const ph = pharmResults.find((x) => x.id === id);
    setPPharmName(ph?.name ?? "");
    setPPharmEmail(ph?.email ?? "");
    setPPharmPhone(ph?.phone ?? "");
  }

  if (activeModal === "walkin") {
    return (
      <Dialog error={error} close={close}>
        <form onSubmit={submitWalkIn}>
          <h2>Quick Walk-In Check-In</h2>
          <div>
            <label htmlFor="wi-name">Name</label>
            <Input
              id="wi-name"
              required
              type="text"
              value={wiName}
              onChange={(e) => setWiName(e.target.value)}
              placeholder="e.g. Thandi Mokoena"
            />
          </div>
          <div>
            <label htmlFor="wi-phone">Phone (international format)</label>
            <Input
              id="wi-phone"
              required
              type="tel"
              value={wiPhone}
              onChange={(e) => setWiPhone(e.target.value)}
              placeholder="+27821234567"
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
            <label htmlFor="wi-priority">Priority</label>
            <Select
              id="wi-priority"
              value={wiPriority}
              onChange={(e) => setWiPriority(e.target.value as WalkInPriority)}
            >
              <option value="standard">Standard</option>
              <option value="priority_child_elderly">Child or Elderly</option>
              <option value="urgent_triage">Urgent Triage</option>
            </Select>
          </div>
          <Button type="submit">Check In</Button>
        </form>
      </Dialog>
    );
  }

  if (activeModal === "patient") {
    return (
      <Dialog error={error} close={close}>
        <form onSubmit={submitPatient}>
          <h2>Add Patient</h2>
          <div>
            <label htmlFor="p-name">Full name</label>
            <Input
              id="p-name"
              required
              value={pName}
              onChange={(e) => setPName(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="p-phone">Phone (international)</label>
            <Input
              id="p-phone"
              required
              type="tel"
              value={pPhone}
              onChange={(e) => setPPhone(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="p-lang">Preferred language</label>
            <Select
              id="p-lang"
              value={pLang}
              onChange={(e) => setPLang(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </Select>
          </div>
          <PaymentPicker
            idPrefix="p"
            type={pPay}
            scheme={pScheme}
            onType={setPPay}
            onScheme={setPScheme}
          />
          <label>
            <Toggle
              checked={pWhatsapp}
              onChange={(e) => setPWhatsapp(e.target.checked)}
            />
            Patient agreed to neutral WhatsApp messages (text only)
          </label>

          <details>
            <summary>Preferred pharmacy (optional)</summary>
            <div>
              <label htmlFor="p-pharm-search">Search pharmacies</label>
              <Input
                id="p-pharm-search"
                type="search"
                value={pharmQuery}
                onChange={(e) => setPharmQuery(e.target.value)}
                placeholder="Name, chain or city"
              />
            </div>
            <div>
              <label htmlFor="p-pharm-pick">Pick from results</label>
              <Select
                id="p-pharm-pick"
                value={pharmResults.find((ph) => ph.name === pPharmName)?.id ?? ""}
                onChange={(e) => pickPharmacy(e.target.value)}
              >
                <option value="">Custom / none</option>
                {pharmResults.map((ph) => (
                  <option key={ph.id} value={ph.id}>
                    {ph.name} · {ph.city}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="p-pharm-name">Pharmacy name</label>
              <Input
                id="p-pharm-name"
                value={pPharmName}
                onChange={(e) => setPPharmName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="p-pharm-email">Dispensary email</label>
              <Input
                id="p-pharm-email"
                type="email"
                value={pPharmEmail}
                onChange={(e) => setPPharmEmail(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="p-pharm-phone">Pharmacy phone</label>
              <Input
                id="p-pharm-phone"
                type="tel"
                value={pPharmPhone}
                onChange={(e) => setPPharmPhone(e.target.value)}
              />
            </div>
          </details>

          <details>
            <summary>Minor? Add Parent / Guardian (optional)</summary>
            <div>
              <label htmlFor="g-name">Guardian name</label>
              <Input
                id="g-name"
                value={gName}
                onChange={(e) => setGName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="g-phone">Guardian phone</label>
              <Input
                id="g-phone"
                type="tel"
                value={gPhone}
                onChange={(e) => setGPhone(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="g-rel">Relationship</label>
              <Input
                id="g-rel"
                value={gRelationship}
                onChange={(e) => setGRelationship(e.target.value)}
                placeholder="Mother, Father…"
              />
            </div>
          </details>

          <Button type="submit">Save Patient</Button>
        </form>
      </Dialog>
    );
  }

  if (activeModal === "receipt") {
    return (
      <Dialog error={error} close={close}>
        <form onSubmit={submitReceiptForm}>
          <h2>Issue Receipt</h2>
          <div>
            <label htmlFor="rc-name">Patient name</label>
            <Input
              id="rc-name"
              required
              value={rcName}
              onChange={(e) => setRcName(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="rc-phone">Phone (optional)</label>
            <Input
              id="rc-phone"
              type="tel"
              value={rcPhone}
              onChange={(e) => setRcPhone(e.target.value)}
              placeholder="+27821234567"
            />
          </div>
          <div>
            <label htmlFor="rc-desc">Description</label>
            <Input
              id="rc-desc"
              value={rcDescription}
              onChange={(e) => setRcDescription(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="rc-amount">Amount (ZAR)</label>
            <Input
              id="rc-amount"
              type="number"
              min={0}
              step="0.01"
              value={rcAmount ?? String(defaultFee)}
              onChange={(e) => setRcAmount(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="rc-method">Method</label>
            <Select
              id="rc-method"
              value={rcMethod}
              onChange={(e) =>
                setRcMethod(e.target.value as ReceiptPaymentMethod)
              }
            >
              {RECEIPT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>
          {invoiceSenderEnabled && (
            <label>
              <Toggle
                checked={rcSendInvoice}
                onChange={(e) => setRcSendInvoice(e.target.checked)}
              />
              Send neutral invoice to patient (
              {activeInvoiceChannel === "email" ? "Email" : "WhatsApp text"})
            </label>
          )}
          <Button type="submit" disabled={busyKey === "receipt-form"}>
            Issue Receipt
          </Button>
        </form>
      </Dialog>
    );
  }

  return null;
}
