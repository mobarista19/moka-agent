"use client";
import { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "@/components/ui";
import { ageFromDateOfBirth } from "@/lib/identity/sa-id";
import { SA_MEDICAL_AID_SCHEMES } from "@/lib/pms/adapter";
import { type Dashboard, type PatientItem, LANGUAGES } from "./useDashboard";

type SaveResult = { ok: true } | { ok: false; error: string };
type Save = (patch: Record<string, unknown>) => Promise<SaveResult>;

interface FieldProps {
  label: string;
  /** Text shown when not editing. Empty shows "Add". */
  display: string;
  /** Starting value of the editor. */
  initial: string;
  kind?: "text" | "email" | "tel" | "date" | "select";
  options?: readonly (readonly [string, string])[];
  hint?: string;
  placeholder?: string;
  onSave: (value: string) => Promise<SaveResult>;
}

/** One click-to-edit row. Enter saves, Esc cancels, a short message shows when the server rejects it. */
function EditableField({
  label,
  display,
  initial,
  kind = "text",
  options,
  hint,
  placeholder,
  onSave,
}: FieldProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fieldRef = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const id = `pd-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  useEffect(() => {
    if (editing) fieldRef.current?.focus();
  }, [editing]);

  function open() {
    setValue(initial);
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setError(null);
  }

  async function commit(next: string) {
    if (saving) return;
    if (next === initial) {
      cancel();
      return;
    }
    setSaving(true);
    const result = await onSave(next);
    setSaving(false);
    if (result.ok) cancel();
    else setError(result.error);
  }

  if (!editing) {
    return (
      <button type="button" className="pd-row" onClick={open}>
        <span className="pd-label">{label}</span>
        <span className={display ? "pd-value" : "pd-value pd-empty"}>
          {display || "Add"}
        </span>
      </button>
    );
  }

  return (
    <div className="pd-edit" data-invalid={error ? "true" : undefined}>
      <label htmlFor={id}>{label}</label>
      {kind === "select" ? (
        <select
          id={id}
          ref={fieldRef}
          value={value}
          disabled={saving}
          onChange={(e) => {
            setValue(e.target.value);
            void commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              cancel();
            }
          }}
          onBlur={() => !saving && !error && cancel()}
        >
          {options?.map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          ref={fieldRef}
          type={kind}
          value={value}
          disabled={saving}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit(value.trim());
            } else if (e.key === "Escape") {
              // Don't let the workspace treat this as "close the drawer".
              e.stopPropagation();
              cancel();
            }
          }}
          onBlur={() => !saving && !error && cancel()}
        />
      )}
      <span
        id={`${id}-hint`}
        className={error ? "pd-hint pd-error" : "pd-hint"}
        role={error ? "alert" : undefined}
      >
        {error ?? hint ?? "Enter to save · Esc to cancel"}
      </span>
    </div>
  );
}

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="pd-row pd-static">
      <span className="pd-label">{label}</span>
      <span className={value ? "pd-value" : "pd-value pd-empty"}>
        {value || "Fills in from the ID"}
      </span>
    </div>
  );
}

const SEX_LABEL: Record<string, string> = {
  female: "Female",
  male: "Male",
  other: "Other",
};
const INVOICE_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  both: "WhatsApp and email",
};
const SEX_OPTIONS = [
  ["female", "Female"],
  ["male", "Male"],
  ["other", "Other"],
] as const;

function formatDob(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-ZA", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}

export default function PatientDetailsPanel({
  patient,
  save,
}: {
  patient: PatientItem;
  save: Dashboard["savePatientDetails"];
}) {
  const [idMode, setIdMode] = useState<"sa_id" | "passport">(
    patient.id_type ?? "sa_id",
  );
  const patch: Save = (p) => save(patient, p);
  /** Field helper: a blank value clears (null). */
  const field = (key: string) => (v: string) => patch({ [key]: v || null });

  const age = patient.date_of_birth
    ? ageFromDateOfBirth(patient.date_of_birth)
    : null;
  const idNumber = patient.id_type === idMode ? (patient.id_number ?? "") : "";
  const isMedicalAid = patient.payment_type === "medical_aid";

  return (
    <div className="pd-panel" aria-label="Patient details">
      <p className="pd-intro">Click any detail to change it. Changes save on Enter.</p>

      <section>
        <h3 className="eyebrow">Contact</h3>
        <EditableField
          label="Cellphone"
          kind="tel"
          display={patient.phone_e164}
          initial={patient.phone_e164}
          placeholder="082 123 4567"
          hint="Enter to save · 082… or +27… both work"
          onSave={(v) => patch({ phoneE164: v })}
        />
        <EditableField
          label="Email"
          kind="email"
          display={patient.email ?? ""}
          initial={patient.email ?? ""}
          placeholder="name@example.com"
          hint="Enter to save · Esc to cancel · used for invoices"
          onSave={field("email")}
        />
        <EditableField
          label="Language"
          kind="select"
          display={
            LANGUAGES.find((l) => l.code === patient.preferred_language)
              ?.label ?? patient.preferred_language
          }
          initial={patient.preferred_language}
          options={LANGUAGES.map((l) => [l.code, l.label] as const)}
          onSave={(v) => patch({ preferredLanguage: v })}
        />
        <EditableField
          label="Send invoices by"
          kind="select"
          display={
            INVOICE_LABEL[patient.preferred_invoice_channel ?? "whatsapp"] ?? ""
          }
          initial={patient.preferred_invoice_channel ?? "whatsapp"}
          options={Object.entries(INVOICE_LABEL)}
          onSave={(v) => patch({ preferredInvoiceChannel: v })}
        />
      </section>

      <section>
        <h3 className="eyebrow">Identity</h3>
        <SegmentedControl
          label="Identity document"
          value={idMode}
          onChange={(next) => {
            if (next === idMode) return;
            setIdMode(next);
            void patch({ idType: next });
          }}
          options={
            [
              ["sa_id", "SA ID"],
              ["passport", "Passport"],
            ] as const
          }
        />
        {idMode === "sa_id" ? (
          <>
            <EditableField
              label="ID number"
              display={idNumber}
              initial={idNumber}
              placeholder="13 digits"
              hint="Enter to save · date of birth and sex fill in from the ID"
              onSave={(v) => patch({ idType: "sa_id", idNumber: v || null })}
            />
            <ReadOnlyRow
              label="Date of birth"
              value={formatDob(patient.date_of_birth)}
            />
            <ReadOnlyRow
              label="Age"
              value={age === null ? "" : `${age} years`}
            />
            <ReadOnlyRow
              label="Sex"
              value={patient.sex ? (SEX_LABEL[patient.sex] ?? "") : ""}
            />
          </>
        ) : (
          <>
            <EditableField
              label="Passport number"
              display={idNumber}
              initial={idNumber}
              onSave={(v) => patch({ idType: "passport", idNumber: v || null })}
            />
            <EditableField
              label="Country"
              display={patient.passport_country ?? ""}
              initial={patient.passport_country ?? ""}
              placeholder="e.g. Zimbabwe"
              onSave={field("passportCountry")}
            />
            <EditableField
              label="Date of birth"
              kind="date"
              display={formatDob(patient.date_of_birth)}
              initial={patient.date_of_birth ?? ""}
              hint="Enter to save · Esc to cancel"
              onSave={field("dateOfBirth")}
            />
            {age !== null && <ReadOnlyRow label="Age" value={`${age} years`} />}
            <EditableField
              label="Sex"
              kind="select"
              display={patient.sex ? (SEX_LABEL[patient.sex] ?? "") : ""}
              initial={patient.sex ?? "female"}
              options={SEX_OPTIONS}
              onSave={(v) => patch({ sex: v })}
            />
          </>
        )}
      </section>

      <section>
        <h3 className="eyebrow">Address</h3>
        <EditableField
          label="Street"
          display={patient.address_line ?? ""}
          initial={patient.address_line ?? ""}
          onSave={field("addressLine")}
        />
        <EditableField
          label="City"
          display={patient.city ?? ""}
          initial={patient.city ?? ""}
          onSave={field("city")}
        />
        <EditableField
          label="Postal code"
          display={patient.postal_code ?? ""}
          initial={patient.postal_code ?? ""}
          onSave={field("postalCode")}
        />
      </section>

      <section>
        <h3 className="eyebrow">Emergency contact</h3>
        <EditableField
          label="Name"
          display={patient.emergency_contact_name ?? ""}
          initial={patient.emergency_contact_name ?? ""}
          onSave={field("emergencyContactName")}
        />
        <EditableField
          label="Cellphone"
          kind="tel"
          display={patient.emergency_contact_phone_e164 ?? ""}
          initial={patient.emergency_contact_phone_e164 ?? ""}
          placeholder="082 123 4567"
          onSave={field("emergencyContactPhoneE164")}
        />
        <EditableField
          label="Relationship"
          display={patient.emergency_contact_relationship ?? ""}
          initial={patient.emergency_contact_relationship ?? ""}
          placeholder="e.g. Spouse"
          onSave={field("emergencyContactRelationship")}
        />
      </section>

      <section>
        <h3 className="eyebrow">Billing</h3>
        <EditableField
          label="Pays by"
          kind="select"
          display={
            isMedicalAid
              ? "Medical aid"
              : patient.payment_type === "cash"
                ? "Cash / private pay"
                : "Not set"
          }
          initial={patient.payment_type === "unknown" ? "cash" : patient.payment_type}
          options={
            [
              ["cash", "Cash / private pay"],
              ["medical_aid", "Medical aid"],
            ] as const
          }
          onSave={(v) => patch({ paymentType: v })}
        />
        {isMedicalAid && (
          <EditableField
            label="Medical aid"
            kind="select"
            display={patient.medical_aid_scheme ?? ""}
            initial={patient.medical_aid_scheme ?? SA_MEDICAL_AID_SCHEMES[0]}
            options={SA_MEDICAL_AID_SCHEMES.map((s) => [s, s] as const)}
            onSave={(v) => patch({ medicalAidScheme: v })}
          />
        )}
      </section>
    </div>
  );
}
