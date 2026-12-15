"use client";

import { Button, Input, StatusBadge, Textarea } from "@/components/ui";
import { IconPrescription, IconSearch, IconShield } from "@/components/icons";
import { canViewClinicianNav } from "@/lib/staff/profiles";
import RoomControl from "./RoomControl";
import {
  formatLocalSast,
  formatPaymentLabel,
  type Dashboard,
} from "./useDashboard";

export default function VisitNotesView({ model }: { model: Dashboard }) {
  const {
    role,
    patients,
    patientSearch,
    setPatientSearch,
    searchPatients,
    selectPatient,
    selectedPatient,
    openPatientInTab,
    notes,
    notesStatus,
    visitSummary,
    setVisitSummary,
    followUpPlan,
    setFollowUpPlan,
    saveNote,
    appliedSearchRef,
  } = model;

  // Defense in depth: the nav already hides this tab from reception.
  if (!canViewClinicianNav(role)) {
    return (
      <div className="notice danger" role="alert">
        <strong>Access denied (403).</strong> Visit notes are POPIA medical
        records — clinician/owner only. Switch to an Owner / Clinician profile
        to open them.
      </div>
    );
  }

  // Chronological (oldest first) append-only history.
  const history = [...notes].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );

  return (
    <>
    <RoomControl model={model} />
    <div className="patients">
      <section>
        <h2>Patients</h2>
        <form onSubmit={(e) => void searchPatients(e)}>
          <Input
            type="search"
            aria-label="Search patients by name or phone"
            value={patientSearch}
            onChange={(e) => setPatientSearch(e.target.value)}
            placeholder="Search name or phone…"
          />
          <Button type="submit" variant="outline" aria-label="Search">
            <IconSearch size={14} />
          </Button>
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
                className="patient"
                aria-pressed={selectedPatient?.id === p.id}
                onClick={() => selectPatient(p)}
              >
                <strong>{p.full_name}</strong> <code>{p.phone_e164}</code>
                <div className="line mt-1">
                  <StatusBadge>
                    {formatPaymentLabel(p.payment_type, p.medical_aid_scheme)}
                  </StatusBadge>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="stack">
        {!selectedPatient ? (
          <div className="empty">
            <h3>Select a patient</h3>
            <p>Choose a patient on the left to read or add visit notes.</p>
          </div>
        ) : (
          <>
            <div className="line">
              <div className="grow">
                <h2>{selectedPatient.full_name}</h2>
                <div className="line mt-1">
                  <code>{selectedPatient.phone_e164}</code>
                  <StatusBadge>
                    {formatPaymentLabel(
                      selectedPatient.payment_type,
                      selectedPatient.medical_aid_scheme,
                    )}
                  </StatusBadge>
                </div>
              </div>
              <Button
                variant="outline"
                onClick={() => openPatientInTab(selectedPatient, "scripts")}
              >
                <IconPrescription size={14} /> Open in Scripts &amp; Certs
              </Button>
            </div>

            <div className="clinical-banner" role="note">
              <IconShield size={16} />
              <p>
                POPIA medical record — clinician/owner only (403 for
                reception). Saving or approving a visit note never auto-signs
                or issues a prescription.
              </p>
            </div>

            {notesStatus === "loading" && <p>Checking access…</p>}

            {notesStatus === "forbidden" && (
              <div role="alert" className="notice danger">
                <strong>Access denied (403).</strong> Your profile cannot view
                or write clinical notes for this patient.
              </div>
            )}

            {notesStatus === "error" && (
              <div role="alert" className="notice danger">
                Could not load clinical notes.
              </div>
            )}

            {notesStatus === "ok" && (
              <>
                <form onSubmit={(e) => void saveNote(e)} className="stack">
                  <div>
                    <label htmlFor="vn-summary">Visit summary</label>
                    <Textarea
                      id="vn-summary"
                      required
                      rows={5}
                      value={visitSummary}
                      onChange={(e) => setVisitSummary(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="vn-follow">Follow-up plan (optional)</label>
                    <Textarea
                      id="vn-follow"
                      rows={2}
                      value={followUpPlan}
                      onChange={(e) => setFollowUpPlan(e.target.value)}
                    />
                  </div>
                  <small>
                    Notes are append-only: saved entries cannot be edited or
                    deleted.
                  </small>
                  <Button type="submit" disabled={!visitSummary.trim()}>
                    Save Visit Note
                  </Button>
                </form>

                <h3>History</h3>
                <ul>
                  {history.length === 0 ? (
                    <li>No notes for this patient yet.</li>
                  ) : (
                    history.map((n) => (
                      <li key={n.id} className="mt-3">
                        <small>
                          {n.author_name} · {formatLocalSast(n.created_at)}
                        </small>
                        <p>{n.visit_summary}</p>
                        {n.follow_up_plan && (
                          <p>
                            <strong>Follow-up:</strong> {n.follow_up_plan}
                          </p>
                        )}
                      </li>
                    ))
                  )}
                </ul>
              </>
            )}
          </>
        )}
      </section>
    </div>
    </>
  );
}
