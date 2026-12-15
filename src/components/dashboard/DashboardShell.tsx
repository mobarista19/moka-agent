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
import { TopBar, Breadcrumb } from "@/components/shell";
import { IconExternalLink } from "@/components/icons";
import { useState, type ReactNode } from "react";
import { searchSaPharmacies } from "@/lib/clinical/sa-pharmacies";
import { getVisibleNavTabs } from "@/lib/staff/profiles";
import Sidebar from "./Sidebar";
import HomeView from "./HomeView";
import InboxView from "./InboxView";
import TodayView from "./TodayView";
import ScheduleView from "./ScheduleView";
import PatientsView from "./PatientsView";
import CodesView from "./CodesView";
import ScriptsCertsView from "./ScriptsCertsView";
import VisitNotesView from "./VisitNotesView";
import InsightsView from "./InsightsView";
import SettingsView from "./SettingsView";
import BroadcastDialog from "./BroadcastDialog";
import RoomToasts from "./RoomToasts";
import { SendInPicker } from "./RoomCards";
import useDashboard, {
  LANGUAGES,
  RECEIPT_METHODS,
  type Dashboard,
  type TabKey,
  type WalkInPriority,
  type ReceiptPaymentMethod,
} from "./useDashboard";

const TAB_META: Record<TabKey, { title: string; cta: string | null }> = {
  home: { title: "Home", cta: "Message patients" },
  inbox: { title: "Inbox", cta: "Run SLA Check" },
  today: { title: "Today", cta: null },
  schedule: { title: "Schedule", cta: "Batch Reminders" },
  patients: { title: "Patients", cta: "+ Add Patient" },
  codes: { title: "ICD-10 Codes", cta: null },
  scripts: { title: "Scripts & Certs", cta: "Print Document" },
  notes: { title: "Visit Notes", cta: "Scripts & Certs" },
  insights: { title: "Insights", cta: null },
  settings: { title: "Settings", cta: "Save Settings" },
};

const VIEWS: Record<TabKey, (props: { model: Dashboard }) => ReactNode> = {
  home: HomeView,
  inbox: InboxView,
  today: TodayView,
  schedule: ScheduleView,
  patients: PatientsView,
  codes: CodesView,
  scripts: ScriptsCertsView,
  notes: VisitNotesView,
  insights: InsightsView,
  settings: SettingsView,
};

export default function DashboardShell() {
  const model = useDashboard();
  const {
    role,
    tab,
    setTab,
    clinic,
    mode,
    loading,
    banner,
    error,
    setError,
    busyKey,
    activeModal,
    setActiveModal,
    sendReminders,
    runEscalationSweep,
    openBroadcast,
    pmsEnabled,
    pmsLabel,
    portalUrl,
  } = model;
  const [open, setOpen] = useState(false);
  const demo = mode === "demo";
  const backupAlert = model.callbacks.some((ticket) =>
    ticket.status === "escalated" && ticket.backup_member_id === model.activeStaffId,
  );

  // Fall back to Home if the active tab is not visible for this role.
  const activeTab: TabKey = getVisibleNavTabs(role).includes(tab)
    ? tab
    : "home";
  const activeMeta = TAB_META[activeTab];
  const View = VIEWS[activeTab];

  function navigate(id: TabKey) {
    setTab(id);
    setOpen(false);
    setError(null);
  }

  function runPrimaryAction() {
    setError(null);
    switch (activeTab) {
      case "home":
        openBroadcast();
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
      <Sidebar
        model={model}
        activeTab={activeTab}
        open={open}
        onNavigate={navigate}
        onClose={() => setOpen(false)}
      />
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
          {activeMeta.cta && (
            <Button
              disabled={loading || !!busyKey || !clinic}
              type={activeTab === "settings" ? "submit" : "button"}
              form={activeTab === "settings" ? "settings" : undefined}
              onClick={runPrimaryAction}
            >
              {busyKey && <BrailleSpinner />}
              {activeMeta.cta}
            </Button>
          )}
        </TopBar>
        <div key={activeTab} className="content">
          {backupAlert && (
            <div role="alert" className="notice danger">
              Reception needs your help with an overdue callback.
              {activeTab !== "inbox" && (
                <button type="button" onClick={() => navigate("inbox")}>Open Inbox</button>
              )}
            </div>
          )}
          {error && !activeModal && (
            <div role="alert" className="notice danger">
              {error}
            </div>
          )}
          {loading ? <BrailleSpinner /> : clinic && <View model={model} />}
        </div>
        {banner && <Toast>{banner}</Toast>}
        <RoomToasts model={model} />
        <SendInPicker model={model} />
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
    wiEmail,
    setWiEmail,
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

  if (activeModal === "broadcast") {
    return <BroadcastDialog model={model} />;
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
            <label htmlFor="wi-phone">Cellphone</label>
            <Input
              id="wi-phone"
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={wiPhone}
              onChange={(e) => setWiPhone(e.target.value)}
              placeholder="082 123 4567"
            />
          </div>
          <div>
            <label htmlFor="wi-email">Email, for invoices (optional)</label>
            <Input
              id="wi-email"
              type="email"
              autoComplete="email"
              value={wiEmail}
              onChange={(e) => setWiEmail(e.target.value)}
              placeholder="name@example.com"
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
                    {ph.email ? "" : " · email needed"}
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
