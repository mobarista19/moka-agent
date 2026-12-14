import {
  Input,
  Select,
  Toggle,
  SettingsSection,
  SettingsGroup,
  SettingsRow,
} from "@/components/ui";
import {
  type Dashboard,
  formatLocalSast,
  type BookingMode,
} from "./useDashboard";
export default function SettingsView({ model }: { model: Dashboard }) {
  const {
    role,
    clinic,
    auditEvents,
    whatsappMessages,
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
    saveSettings,
  } = model;
  return (
    <div className="settings">
      <form id="settings" onSubmit={saveSettings}>
        {role === "reception" && (
          <p className="notice danger">
            Owner only. Reception cannot save settings (403).
          </p>
        )}
        <SettingsSection title="Packages & Booking Mode">
          <SettingsGroup>
            <SettingsRow label="Booking mode">
              {" "}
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
              {" "}
              <Toggle
                checked={hasVoiceAi}
                onChange={(e) => setHasVoiceAi(e.target.checked)}
              />
            </SettingsRow>
            <SettingsRow label="Callback SLA (minutes)">
              {" "}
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
              {" "}
              <Input
                id="transfer"
                type="tel"
                value={transferNumber}
                onChange={(e) => setTransferNumber(e.target.value)}
              />
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
        <SettingsSection title="VeriClaim Quick-Bridge & Fees">
          <SettingsGroup>
            <SettingsRow label="PMS name">
              {" "}
              <Input
                id="pmsName"
                value={pmsName}
                onChange={(e) => setPmsName(e.target.value)}
                placeholder="VeriClaim"
              />
            </SettingsRow>
            <SettingsRow label="PMS portal URL">
              {" "}
              <Input
                id="pmsUrl"
                type="url"
                value={pmsPortalUrl}
                onChange={(e) => setPmsPortalUrl(e.target.value)}
                placeholder="https://www.vericlaim.co.za"
              />
            </SettingsRow>
            <SettingsRow label="Default consultation fee (ZAR)">
              {" "}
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
          <p>
            Level 1 · Open the portal from the sidebar and paste details with
            Copy for VeriClaim. Nothing syncs automatically.
          </p>
          <p>
            Level 2 · Direct integration requires partner API access from
            technical@vericlaim.co.za.
          </p>
        </SettingsSection>
      </form>
      <SettingsSection title="Diagnostics & Activity">
        <div className="font-mono text-sm">
          {" "}
          <section>
            <h2>Zero-PII Audit Trail</h2>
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
        </div>{" "}
        <section>
          <h2>Recent WhatsApp Activity ({whatsappMessages.length})</h2>
          <ul>
            {whatsappMessages.length === 0 ? (
              <li>No WhatsApp messages recorded yet.</li>
            ) : (
              whatsappMessages.map((m) => (
                <li key={m.id}>
                  <strong>{m.direction}</strong> ·{" "}
                  {m.template_name ?? m.message_category} · {m.delivery_status}{" "}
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
