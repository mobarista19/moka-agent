"use client";
import { useState } from "react";
import {
  Input,
  Select,
  Textarea,
  Toggle,
  Button,
  StatusBadge,
  SettingsSection,
  SettingsGroup,
  SettingsRow,
} from "@/components/ui";
import {
  IconSchedule,
  IconCopy,
  IconUsers,
  IconShield,
} from "@/components/icons";
import { initials } from "./PageBits";
import RoomsSettings from "./RoomsSettings";
import FormBuilder from "./formbuilder/FormBuilder";
import {
  DEFAULT_PMS_CLIPBOARD_TEMPLATE,
  SA_PMS_PRESETS,
  type PmsPresetId,
} from "@/lib/pms/adapter";
import {
  MEMBER_ROLES,
  canManageTeam,
  canSaveClinicSettings,
  isClinicianRole,
  isMemberRole,
} from "@/lib/staff/profiles";
import {
  type Dashboard,
  formatLocalSast,
  type BookingMode,
} from "./useDashboard";

const PMS_PRESET_LIST = Object.values(SA_PMS_PRESETS);
const TEMPLATE_TOKENS =
  "{{patientName}} {{phone}} {{payment}} {{visit}} {{time}} {{source}} {{tariff}} {{icd10}} {{sickNote}} {{script}} {{followUp}} {{pmsName}}";

function isPresetId(value: string): value is PmsPresetId {
  return value in SA_PMS_PRESETS;
}

const ROLE_LABELS = {
  owner: "Owner",
  clinician: "Clinician",
  reception: "Reception",
  admin: "Admin",
} as const;

export default function SettingsView({ model }: { model: Dashboard }) {
  const {
    role,
    clinic,
    staffProfiles,
    activeStaffId,
    addStaffMember,
    toggleStaffMember,
    auditEvents,
    whatsappMessages,
    bookingMode,
    setBookingMode,
    hasVoiceAi,
    setHasVoiceAi,
    hasInvoiceSender,
    setHasInvoiceSender,
    invoiceSenderChannel,
    setInvoiceSenderChannel,
    slaMinutes,
    setSlaMinutes,
    transferNumber,
    setTransferNumber,
    pmsPreset,
    selectPmsPreset,
    pmsName,
    setPmsName,
    pmsPortalUrl,
    setPmsPortalUrl,
    customPmsTemplate,
    setCustomPmsTemplate,
    consultFee,
    setConsultFee,
    saveSettings,
  } = model;

  // Add-staff form + per-row busy state.
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyStaffId, setBusyStaffId] = useState<string | null>(null);
  const [sName, setSName] = useState("");
  const [sRole, setSRole] = useState<(typeof MEMBER_ROLES)[number]>("reception");
  const [sTitle, setSTitle] = useState("");
  const [sHpcsa, setSHpcsa] = useState("");
  const [sBhf, setSBhf] = useState("");
  // Settings > Check-in forms: the editor replaces the settings page until the owner goes back.
  const [editingForms, setEditingForms] = useState(false);

  const canManage = canManageTeam(role);
  const preset = SA_PMS_PRESETS[pmsPreset];
  // Label for in-form copy: follows the preset currently chosen in the form.
  const presetLabel =
    pmsPreset === "custom" ? pmsName.trim() || "your PMS" : preset.name;

  async function submitStaff(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const clinician = isClinicianRole(sRole);
    const ok = await addStaffMember({
      name: sName.trim(),
      role: sRole,
      title: sTitle.trim() || undefined,
      hpcsaNumber: clinician ? sHpcsa.trim() || null : null,
      bhfNumber: clinician ? sBhf.trim() || null : null,
    });
    setSaving(false);
    if (ok) {
      setSName("");
      setSTitle("");
      setSHpcsa("");
      setSBhf("");
      setSRole("reception");
      setAdding(false);
    }
  }

  async function toggleStaff(id: string, isActive: boolean) {
    setBusyStaffId(id);
    await toggleStaffMember(id, isActive);
    setBusyStaffId(null);
  }

  if (editingForms && canManage) {
    return (
      <div className="settings pg pg-settings">
        <FormBuilder model={model} onClose={() => setEditingForms(false)} />
      </div>
    );
  }

  return (
    <div className="settings pg pg-settings">
      <form id="settings" onSubmit={saveSettings}>
        {!canSaveClinicSettings(role) && (
          <p className="notice danger">
            Owner or admin only — reception cannot save settings (403).
          </p>
        )}
        <SettingsSection
          title="Packages & booking mode"
          icon={<IconSchedule size={14} />}
          tone="green"
        >
          <SettingsGroup>
            <SettingsRow label="Booking mode">
              <Select
                id="bookingMode"
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as BookingMode)}
              >
                <option value="direct_booking">Direct Live Booking</option>
                <option value="callback_queue">Callback Request Queue</option>
              </Select>
            </SettingsRow>
            <SettingsRow
              label="Voice AI Add-on"
              hint="Switch off for Base WhatsApp Reception only"
            >
              <Toggle
                checked={hasVoiceAi}
                onChange={(e) => setHasVoiceAi(e.target.checked)}
              />
            </SettingsRow>
            <SettingsRow
              label="Invoice Sender"
              hint="Allow reception to send neutral WhatsApp or email invoices from Checkout & Receipts"
            >
              <Toggle
                checked={hasInvoiceSender}
                onChange={(e) => setHasInvoiceSender(e.target.checked)}
              />
            </SettingsRow>
            {hasInvoiceSender && (
              <SettingsRow
                label="Invoice delivery channel"
                hint="Neutral billing summary only — zero clinical notes or diagnoses"
              >
                <Select
                  id="invoiceChannel"
                  value={invoiceSenderChannel}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "whatsapp" || v === "email" || v === "both")
                      setInvoiceSenderChannel(v);
                  }}
                >
                  <option value="whatsapp">WhatsApp text (neutral)</option>
                  <option value="email">Email (mailto: handoff)</option>
                  <option value="both">WhatsApp text &amp; Email</option>
                </Select>
              </SettingsRow>
            )}
            <SettingsRow label="Callback SLA (minutes)">
              <Input
                id="sla"
                type="number"
                min={5}
                max={1440}
                value={slaMinutes}
                onChange={(e) => setSlaMinutes(Number(e.target.value))}
              />
            </SettingsRow>
            <SettingsRow
              label="Direct staff transfer number"
              hint={<>Must differ from {clinic?.twilio_number_e164}</>}
            >
              <Input
                id="transfer"
                type="tel"
                value={transferNumber}
                onChange={(e) => setTransferNumber(e.target.value)}
              />
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>

        <SettingsSection
          title="Multi-PMS bridge & fees"
          icon={<IconCopy size={14} />}
          tone="blue"
        >
          <SettingsGroup>
            <SettingsRow label="PMS preset">
              <Select
                id="pmsPreset"
                value={pmsPreset}
                onChange={(e) => {
                  if (isPresetId(e.target.value)) selectPmsPreset(e.target.value);
                }}
              >
                {PMS_PRESET_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </SettingsRow>

            {pmsPreset === "custom" && (
              <>
                <SettingsRow label="PMS name">
                  <Input
                    id="pmsName"
                    value={pmsName}
                    onChange={(e) => setPmsName(e.target.value)}
                    placeholder="Your PMS name"
                  />
                </SettingsRow>
                <SettingsRow label="PMS portal URL">
                  <Input
                    id="pmsUrl"
                    type="url"
                    value={pmsPortalUrl}
                    onChange={(e) => setPmsPortalUrl(e.target.value)}
                    placeholder="https://"
                  />
                </SettingsRow>
              </>
            )}

            {pmsPreset !== "none" && pmsPreset !== "custom" && (
              <SettingsRow label="PMS portal URL" hint={preset.description}>
                <Input
                  id="pmsUrl"
                  type="url"
                  value={pmsPortalUrl}
                  onChange={(e) => setPmsPortalUrl(e.target.value)}
                  placeholder={preset.portalUrl ?? "https://"}
                />
              </SettingsRow>
            )}

            <SettingsRow label="Default consultation fee (ZAR)">
              <Input
                id="fee"
                type="number"
                min={0}
                step="0.01"
                value={consultFee}
                onChange={(e) => setConsultFee(Number(e.target.value))}
              />
            </SettingsRow>
          </SettingsGroup>

          {pmsPreset === "custom" && (
            <div className="mt-4">
              <label htmlFor="pmsTemplate">
                Custom clipboard template (optional)
                <small>
                  Placeholders: <code>{TEMPLATE_TOKENS}</code>. Lines whose
                  placeholders are all empty are dropped. Leave blank to use
                  the default layout.
                </small>
              </label>
              <Textarea
                id="pmsTemplate"
                rows={8}
                className="font-mono text-sm"
                value={customPmsTemplate}
                placeholder={DEFAULT_PMS_CLIPBOARD_TEMPLATE}
                onChange={(e) => setCustomPmsTemplate(e.target.value)}
              />
              <div className="line mt-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setCustomPmsTemplate(DEFAULT_PMS_CLIPBOARD_TEMPLATE)
                  }
                >
                  Start from default
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!customPmsTemplate}
                  onClick={() => setCustomPmsTemplate("")}
                >
                  Reset to default
                </Button>
              </div>
            </div>
          )}

          {pmsPreset === "none" ? (
            <p className="info">
              <strong>{SA_PMS_PRESETS.none.name}</strong> — Moka is your
              front-desk system of record. The PMS quick-launch link and every
              “Copy for …” button are hidden across the workspace. Nothing is
              sent to an external system.
            </p>
          ) : (
            <>
              <p>
                Level 1 · Open the portal from the sidebar and paste details
                with Copy for {presetLabel}. Nothing syncs automatically.
              </p>
              <p>
                Level 2 ·{" "}
                {pmsPreset === "vericlaim"
                  ? "Direct integration requires partner API access from technical@vericlaim.co.za."
                  : `Direct integration requires partner API access from ${presetLabel}.`}
              </p>
            </>
          )}
        </SettingsSection>
      </form>

      {clinic && (
        <SettingsSection title="Walk-in self check-in" icon={<IconUsers size={14} />} tone="green">
          <SettingsGroup>
            <SettingsRow
              label="Walk-in QR poster"
              hint="Print this for the front desk. Patients scan it and check themselves in."
            >
              <a className="btn-outline size-default focus-ring" href={`/checkin/${clinic.slug}/poster`} target="_blank" rel="noreferrer">
                Open poster
              </a>
            </SettingsRow>
            <SettingsRow
              label="Check-in forms"
              hint="Choose your practice type, change the questions and documents patients see, then publish."
            >
              {canManage ? (
                <Button variant="outline" onClick={() => setEditingForms(true)}>
                  Open the form editor
                </Button>
              ) : (
                <span>Owner or admin only</span>
              )}
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
      )}

      <SettingsSection
        title="Team & staff profiles"
        icon={<IconUsers size={14} />}
        tone="violet"
      >
        <SettingsGroup>
          {staffProfiles.length === 0 && (
            <p className="py-3">No staff profiles loaded yet.</p>
          )}
          {staffProfiles.map((s) => {
            const isSelf = s.id === activeStaffId;
            const credentials = [
              s.hpcsaNumber ? `HPCSA ${s.hpcsaNumber}` : null,
              s.bhfNumber ? `BHF ${s.bhfNumber}` : null,
            ].filter((v): v is string => v !== null);
            return (
              <div key={s.id} className="op-row">
                <span className="sb-avatar" aria-hidden="true">
                  {initials(s.name)}
                </span>
                <div className="grow">
                  <div className="line">
                    <strong>{s.name}</strong>
                    {isSelf && <small>(you)</small>}
                  </div>
                  <small>
                    {ROLE_LABELS[s.role]} · {s.title}
                    {isClinicianRole(s.role) && credentials.length > 0
                      ? ` · ${credentials.join(" · ")}`
                      : ""}
                  </small>
                </div>
                <StatusBadge tone={s.isActive ? "success" : "warning"}>
                  {s.isActive ? "Active" : "Inactive"}
                </StatusBadge>
                {canManage && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={
                      busyStaffId === s.id || (isSelf && s.isActive)
                    }
                    title={
                      isSelf && s.isActive
                        ? "You cannot deactivate your own profile"
                        : undefined
                    }
                    onClick={() => void toggleStaff(s.id, !s.isActive)}
                  >
                    {s.isActive ? "Deactivate" : "Activate"}
                  </Button>
                )}
              </div>
            );
          })}
        </SettingsGroup>

        {canManage &&
          (adding ? (
            <form className="stack mt-4" onSubmit={submitStaff}>
              <div className="pair">
                <div>
                  <label htmlFor="staff-name">Name</label>
                  <Input
                    id="staff-name"
                    required
                    value={sName}
                    onChange={(e) => setSName(e.target.value)}
                    placeholder="Thandi K."
                  />
                </div>
                <div>
                  <label htmlFor="staff-role">Role</label>
                  <Select
                    id="staff-role"
                    value={sRole}
                    onChange={(e) => {
                      if (isMemberRole(e.target.value)) setSRole(e.target.value);
                    }}
                  >
                    {MEMBER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div>
                <label htmlFor="staff-title">Title (optional)</label>
                <Input
                  id="staff-title"
                  value={sTitle}
                  onChange={(e) => setSTitle(e.target.value)}
                  placeholder="Reception"
                />
              </div>
              {isClinicianRole(sRole) && (
                <div className="pair">
                  <div>
                    <label htmlFor="staff-hpcsa">HPCSA number (optional)</label>
                    <Input
                      id="staff-hpcsa"
                      value={sHpcsa}
                      onChange={(e) => setSHpcsa(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-bhf">BHF number (optional)</label>
                    <Input
                      id="staff-bhf"
                      value={sBhf}
                      onChange={(e) => setSBhf(e.target.value)}
                    />
                  </div>
                </div>
              )}
              <div className="line">
                <Button type="submit" disabled={saving || !sName.trim()}>
                  Add staff member
                </Button>
                <Button variant="ghost" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="mt-4">
              <Button variant="outline" onClick={() => setAdding(true)}>
                + Add staff member
              </Button>
            </div>
          ))}
      </SettingsSection>

      <RoomsSettings model={model} />

      <SettingsSection
        title="Diagnostics & activity"
        icon={<IconShield size={14} />}
        tone="orange"
      >
        <div className="font-mono text-sm">
          <section>
            <h2>Zero-PII audit trail</h2>
            <p>
              Logs IDs and event types only — personal names, phone numbers, and
              IDs are scrubbed automatically.
            </p>
            <ul>
              {auditEvents.length === 0 ? (
                <li>No audit events yet in this session.</li>
              ) : (
                auditEvents.map((ev) => (
                  <li key={ev.id}>
                    <div>
                      <strong>{ev.event_type}</strong> ·{" "}
                      {formatLocalSast(ev.created_at)}
                    </div>
                    <div>{JSON.stringify(ev.metadata_no_pii)}</div>
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
        <section>
          <h2>Recent WhatsApp activity ({whatsappMessages.length})</h2>
          <ul>
            {whatsappMessages.length === 0 ? (
              <li>No WhatsApp messages recorded yet.</li>
            ) : (
              whatsappMessages.map((m) => (
                <li key={m.id}>
                  <strong>{m.direction}</strong> ·{" "}
                  {m.template_name ?? m.message_category} ·{" "}
                  {model.mode === "demo" && m.direction === "outbound" ? "Simulated · unsent" : m.delivery_status}{" "}
                  {m.detected_language ? `(${m.detected_language})` : ""}
                </li>
              ))
            )}
          </ul>
        </section>
      </SettingsSection>
    </div>
  );
}
