"use client";
import { useState } from "react";
import {
  Input,
  Button,
  SegmentedControl,
  StatusBadge,
  Toggle,
} from "@/components/ui";
import {
  CUSTOM_PHARMACY_OPTION_ID,
  hasDispensaryEmail,
  SA_PHARMACIES,
  searchSaPharmacies,
} from "@/lib/clinical/sa-pharmacies";
import { canSaveClinicSettings, isClinicianRole } from "@/lib/staff/profiles";
import {
  type Dashboard,
  type PatientItem,
  LANGUAGES,
  formatLocalSast,
  formatPaymentLabel,
  formatZar,
} from "./useDashboard";

type Mode = "directory" | "receipts";

const MODES = [
  ["directory", "Patient Directory"],
  ["receipts", "Receipts Ledger"],
] as const;

function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

/** Preferred pharmacy card: shows the saved pharmacy and an inline editor. */
function PharmacyCard({
  patient,
  save,
}: {
  patient: PatientItem;
  save: Dashboard["savePatientPreferredPharmacy"];
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [custom, setCustom] = useState(false);
  const [cName, setCName] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [saving, setSaving] = useState(false);

  const name = patient.preferred_pharmacy_name;
  const email = patient.preferred_pharmacy_email;
  const phone = patient.preferred_pharmacy_phone;

  async function commit(
    pharmacy: { name: string; email: string; phone?: string | null } | null,
  ) {
    setSaving(true);
    const ok = await save(patient, pharmacy);
    setSaving(false);
    if (ok) {
      setEditing(false);
      setCustom(false);
      setQuery("");
      setCName("");
      setCEmail("");
      setCPhone("");
    }
  }

  const results = searchSaPharmacies(query, SA_PHARMACIES.length);

  return (
    <div className="briefing-card">
      <div className="line">
        <h3 className="grow">Preferred Pharmacy</h3>
        <Button
          size="xs"
          variant="outline"
          onClick={() => setEditing((v) => !v)}
          aria-expanded={editing}
        >
          {editing ? "Close" : name ? "Change" : "Set pharmacy"}
        </Button>
        {name && !editing && (
          <Button
            size="xs"
            variant="ghost"
            disabled={saving}
            onClick={() => void commit(null)}
          >
            Clear
          </Button>
        )}
      </div>
      {name ? (
        <p>
          <strong>{name}</strong>
          <small>{email || "No dispensary email saved"}</small>
          {phone && <small>{phone}</small>}
        </p>
      ) : (
        <p>No preferred pharmacy saved yet</p>
      )}
      {editing && (
        <div className="stack mt-3">
          <SegmentedControl
            label="Pharmacy source"
            value={custom ? "custom" : "list"}
            onChange={(v) => setCustom(v === CUSTOM_PHARMACY_OPTION_ID)}
            options={
              [
                ["list", "Pharmacy list"],
                [CUSTOM_PHARMACY_OPTION_ID, "Custom / Local Pharmacy"],
              ] as const
            }
          />
          {!custom ? (
            <>
              <Input
                type="search"
                aria-label="Search pharmacies"
                placeholder="Search Clicks, Dis-Chem, Medirite, city…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <ul className="max-h-56 overflow-auto">
                {results.length === 0 && <li>No pharmacies match.</li>}
                {results.map((ph) => (
                  <li key={ph.id}>
                    <button
                      type="button"
                      className="patient w-full text-left"
                      disabled={saving}
                      onClick={() => {
                        if (!hasDispensaryEmail(ph)) {
                          // No published email: prefill Custom so staff type it in.
                          setCName(ph.name);
                          setCEmail("");
                          setCPhone(ph.phone);
                          setCustom(true);
                          return;
                        }
                        void commit({
                          name: ph.name,
                          email: ph.email,
                          phone: ph.phone,
                        });
                      }}
                    >
                      <strong>{ph.name}</strong>
                      <small>
                        {ph.city} · {hasDispensaryEmail(ph) ? ph.email : "Email needed"}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void commit({
                  name: cName,
                  email: cEmail,
                  phone: cPhone || null,
                });
              }}
            >
              <div>
                <label htmlFor="ph-name">Pharmacy name</label>
                <Input
                  id="ph-name"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="ph-email">Dispensary email</label>
                <Input
                  id="ph-email"
                  required
                  type="email"
                  value={cEmail}
                  onChange={(e) => setCEmail(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="ph-phone">Phone (optional)</label>
                <Input
                  id="ph-phone"
                  type="tel"
                  value={cPhone}
                  onChange={(e) => setCPhone(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={saving}>
                Save pharmacy
              </Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

export default function PatientsView({ model }: { model: Dashboard }) {
  const {
    setActiveModal,
    role,
    patients,
    receipts,
    staffProfiles,
    busyKey,
    defaultFee,
    pmsEnabled,
    pmsLabel,
    copyForPms,
    issueReceipt,
    invoiceSenderEnabled,
    toggleInvoiceSenderQuick,
    sendInvoice,
    patientSearch,
    setPatientSearch,
    setRcName,
    setRcPhone,
    selectedPatient,
    searchPatients,
    selectPatient,
    savePatientPreferredPharmacy,
    openPatientInTab,
    appliedSearchRef,
  } = model;

  const [mode, setMode] = useState<Mode>("directory");

  // Prefer the freshest copy of the selected patient from the loaded list.
  const patient = selectedPatient
    ? (patients.find((p) => p.id === selectedPatient.id) ?? selectedPatient)
    : null;

  const staffName = (id: string | null) =>
    id ? (staffProfiles.find((s) => s.id === id)?.name ?? "Staff member") : null;

  const patientReceipts = patient
    ? receipts.filter(
        (r) =>
          r.patient_name.trim().toLowerCase() ===
            patient.full_name.trim().toLowerCase() ||
          (r.patient_phone_e164 !== null &&
            r.patient_phone_e164 === patient.phone_e164),
      )
    : [];

  const totalReceipted = receipts.reduce((sum, r) => sum + r.amount_zar, 0);

  function sendReceiptInvoice(r: (typeof receipts)[number]) {
    void sendInvoice({
      key: `invoice-receipt-${r.id}`,
      invoiceNumber: r.receipt_number,
      patientName: r.patient_name,
      patientPhoneE164: r.patient_phone_e164,
      description: r.description,
      amountZar: r.amount_zar,
      paymentMethod: r.payment_method,
    });
  }

  function openReceiptFor(p: PatientItem) {
    setRcName(p.full_name);
    setRcPhone(p.phone_e164);
    setActiveModal("receipt");
  }

  return (
    <>

      <div className="mb-4 max-w-sm">
        <SegmentedControl
          label="Patients view"
          value={mode}
          onChange={setMode}
          options={MODES}
        />
      </div>

      {mode === "directory" ? (
        <div className="patients">
          <section>
            <div className="line">
              <p className="grow">Admin details only. No ID or membership numbers.</p>
              <Button size="sm" onClick={() => setActiveModal("patient")}>
                + Add Patient
              </Button>
            </div>
            <form onSubmit={searchPatients}>
              <Input
                type="search"
                aria-label="Search patients by name or phone"
                value={patientSearch}
                onChange={(e) => setPatientSearch(e.target.value)}
                placeholder="Search name or phone…"
              />
              <button type="submit">Search</button>
            </form>
            <ul>
              {!patients.length && (
                <li>
                  {appliedSearchRef.current
                    ? "No matches."
                    : "No patients saved yet."}
                </li>
              )}
              {patients.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="patient w-full text-left"
                    aria-pressed={patient?.id === p.id}
                    onClick={() => selectPatient(p)}
                  >
                    <strong>{p.full_name}</strong> <code>{p.phone_e164}</code>
                    <div className="line mt-1">
                      <StatusBadge>
                        {formatPaymentLabel(p.payment_type, p.medical_aid_scheme)}
                      </StatusBadge>
                      <small>{languageLabel(p.preferred_language)}</small>
                      {p.preferred_pharmacy_name && (
                        <StatusBadge tone="success">
                          ℞ {p.preferred_pharmacy_name}
                        </StatusBadge>
                      )}
                    </div>
                    {p.guardians.length > 0 && (
                      <small>
                        Guardian:{" "}
                        {p.guardians
                          .map(
                            (g) =>
                              `${g.guardian_name}${g.relationship ? ` (${g.relationship})` : ""} · ${g.phone_e164}`,
                          )
                          .join("; ")}
                      </small>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="stack">
            {!patient ? (
              <p className="empty">Select a patient to see their details.</p>
            ) : (
              <>
                <div className="line">
                  <h2 className="grow">{patient.full_name}</h2>
                  {pmsEnabled && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        copyForPms({
                          patientName: patient.full_name,
                          phoneE164: patient.phone_e164,
                          paymentType: patient.payment_type,
                          medicalAidScheme: patient.medical_aid_scheme,
                          source: "patient_directory",
                        })
                      }
                    >
                      Copy for {pmsLabel}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyKey === `receipt-patient-${patient.id}`}
                    onClick={() =>
                      issueReceipt({
                        key: `receipt-patient-${patient.id}`,
                        patientName: patient.full_name,
                        phone: patient.phone_e164,
                      })
                    }
                  >
                    Issue Receipt ({formatZar(defaultFee)})
                  </Button>
                  {isClinicianRole(role) && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openPatientInTab(patient, "notes")}
                      >
                        Open Visit Notes
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openPatientInTab(patient, "scripts")}
                      >
                        Open Scripts &amp; Certs
                      </Button>
                    </>
                  )}
                </div>

                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                  <dt className="eyebrow">Phone</dt>
                  <dd>
                    <code>{patient.phone_e164}</code>
                  </dd>
                  <dt className="eyebrow">Language</dt>
                  <dd>{languageLabel(patient.preferred_language)}</dd>
                  <dt className="eyebrow">Payment</dt>
                  <dd>
                    {formatPaymentLabel(
                      patient.payment_type,
                      patient.medical_aid_scheme,
                    )}
                  </dd>
                  <dt className="eyebrow">WhatsApp</dt>
                  <dd>
                    {patient.whatsapp_opt_in
                      ? "Opted in (text only)"
                      : "Not opted in"}
                  </dd>
                  <dt className="eyebrow">Guardian</dt>
                  <dd>
                    {patient.guardians.length === 0
                      ? "None"
                      : patient.guardians
                          .map(
                            (g) =>
                              `${g.guardian_name}${g.relationship ? ` (${g.relationship})` : ""} · ${g.phone_e164}`,
                          )
                          .join("; ")}
                  </dd>
                </dl>

                <PharmacyCard
                  key={patient.id}
                  patient={patient}
                  save={savePatientPreferredPharmacy}
                />

                <div>
                  <div className="line">
                    <h3 className="grow">Recent Receipts</h3>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => openReceiptFor(patient)}
                    >
                      + Issue Receipt
                    </Button>
                  </div>
                  {patientReceipts.length === 0 ? (
                    <p>No receipts for this patient yet.</p>
                  ) : (
                    patientReceipts.slice(0, 5).map((r) => (
                      <div key={r.id} className="op-row">
                        <div className="grow">
                          <code>{r.receipt_number}</code>
                          <small>
                            {r.description} · {formatLocalSast(r.issued_at)} SAST
                          </small>
                        </div>
                        <StatusBadge tone="success">{r.payment_method}</StatusBadge>
                        <strong>{formatZar(r.amount_zar)}</strong>
                        {invoiceSenderEnabled && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busyKey === `invoice-receipt-${r.id}`}
                            onClick={() => sendReceiptInvoice(r)}
                          >
                            Send Invoice
                          </Button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="line">
            <div className="grow">
              <span className="eyebrow">Total receipted</span>
              <h2>
                {formatZar(totalReceipted)}{" "}
                <small>
                  across {receipts.length} receipt
                  {receipts.length === 1 ? "" : "s"}
                </small>
              </h2>
            </div>
            {canSaveClinicSettings(role) ? (
              <label className="inline-flex items-center gap-2 text-xs">
                <Toggle
                  checked={invoiceSenderEnabled}
                  onChange={(e) =>
                    void toggleInvoiceSenderQuick(e.target.checked)
                  }
                />
                Invoice Sender
              </label>
            ) : (
              <StatusBadge tone={invoiceSenderEnabled ? "success" : ""}>
                Invoice Sender: {invoiceSenderEnabled ? "On" : "Off"}
              </StatusBadge>
            )}
            <Button
              onClick={() => {
                setRcName("");
                setRcPhone("");
                setActiveModal("receipt");
              }}
            >
              + Issue Receipt
            </Button>
          </div>
          {!receipts.length && <p className="empty">No receipts issued yet.</p>}
          {receipts.map((r) => {
            const issuer = staffName(r.issued_by_member_id);
            return (
              <article key={r.id} className="op-row">
                <div className="grow">
                  <div className="line">
                    <code>{r.receipt_number}</code>
                    <strong>{r.patient_name}</strong>
                  </div>
                  <small>
                    {r.description} · {formatLocalSast(r.issued_at)} SAST ·{" "}
                    {issuer ? `Issued by ${issuer}` : "Issuer not recorded"}
                  </small>
                </div>
                <StatusBadge tone="success">{r.payment_method}</StatusBadge>
                <strong className="text-right min-w-24">
                  {formatZar(r.amount_zar)}
                </strong>
                {invoiceSenderEnabled && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busyKey === `invoice-receipt-${r.id}`}
                    onClick={() => sendReceiptInvoice(r)}
                  >
                    Send Invoice
                  </Button>
                )}
              </article>
            );
          })}
        </>
      )}
    </>
  );
}
