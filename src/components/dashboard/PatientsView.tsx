import {
  Input,
  Select,
  Textarea,
  Toggle,
  Button,
  PaymentPicker,
  Dialog,
  StatusBadge,
} from "@/components/ui";
import {
  type Dashboard,
  LANGUAGES,
  formatLocalSast,
  formatPaymentLabel,
} from "./useDashboard";
export default function PatientsView({ model }: { model: Dashboard }) {
  const {
    modal,
    setModal,
    role,
    patients,
    error,
    setError,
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
    gName,
    setGName,
    gPhone,
    setGPhone,
    gRelationship,
    setGRelationship,
    selectedPatient,
    notes,
    notesStatus,
    visitSummary,
    setVisitSummary,
    followUpPlan,
    setFollowUpPlan,
    copyForVericlaim,
    searchPatients,
    submitPatient,
    selectPatient,
    saveNote,
    appliedSearchRef,
  } = model;
  return (
    <div className="patients">
      {modal && (
        <Dialog
          error={error}
          close={() => {
            setModal(false);
            setError(null);
          }}
        >
          {" "}
          <form onSubmit={submitPatient}>
            <h3>Add Patient</h3>
            <div>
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
              Patient agreed to neutral WhatsApp messages
            </label>

            <details>
              <summary>Minor? Add Parent / Guardian (optional)</summary>
              <div>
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
              </div>
            </details>

            <Button type="submit">Save Patient</Button>
          </form>
        </Dialog>
      )}
      <section>
        <p>Admin details only. No ID or membership numbers.</p>{" "}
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
                className="patient"
                aria-pressed={selectedPatient?.id === p.id}
                onClick={() => selectPatient(p)}
              >
                <strong>{p.full_name}</strong> <code>{p.phone_e164}</code>
                <div className="line mt-1">
                  <StatusBadge>
                    {formatPaymentLabel(p.payment_type, p.medical_aid_scheme)}
                  </StatusBadge>{" "}
                  {LANGUAGES.find((l) => l.code === p.preferred_language)
                    ?.label ?? p.preferred_language}
                </div>{" "}
                {p.guardians.length > 0 && (
                  <p>
                    <strong>Guardian:</strong>{" "}
                    {p.guardians
                      .map(
                        (g) =>
                          `${g.guardian_name}${g.relationship ? ` (${g.relationship})` : ""} · ${g.phone_e164}`,
                      )
                      .join("; ")}
                  </p>
                )}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="stack">
        {selectedPatient && (
          <div className="line">
            <h2 className="grow">{selectedPatient.full_name}</h2>{" "}
            <button
              type="button"
              onClick={() =>
                copyForVericlaim({
                  patientName: selectedPatient.full_name,
                  phoneE164: selectedPatient.phone_e164,
                  paymentType: selectedPatient.payment_type,
                  medicalAidScheme: selectedPatient.medical_aid_scheme,
                  source: "patient_directory",
                })
              }
            >
              Copy for VeriClaim
            </button>
          </div>
        )}{" "}
        <h2>Clinician-Only Visit Notes</h2>
        <div>
          <strong>POPIA notice:</strong> Clinical notes are medical records —
          restricted to doctors/owners only, and recommended for clinic-PC local
          hosting in SA.
        </div>
        {!selectedPatient ? (
          <p>
            Select a patient to view or add visit notes.{" "}
            {role === "reception" &&
              " (You are in the Reception role — notes will be locked.)"}
          </p>
        ) : (
          <>
            {notesStatus === "loading" && <p>Checking access…</p>}

            {notesStatus === "forbidden" && (
              <div role="alert" className="notice danger">
                {" "}
                <strong>Access denied (403).</strong> Reception staff cannot
                view or write clinical notes. Switch the role to{" "}
                <em>Owner / Clinician</em> to open them.
              </div>
            )}

            {notesStatus === "error" && <p>Could not load clinical notes.</p>}

            {notesStatus === "ok" && role !== "reception" && (
              <>
                <form onSubmit={saveNote}>
                  <div>
                    <label htmlFor="note-summary">Visit summary</label>
                    <Textarea
                      id="note-summary"
                      required
                      rows={4}
                      value={visitSummary}
                      onChange={(e) => setVisitSummary(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="note-follow">
                      Follow-up plan (optional)
                    </label>
                    <Textarea
                      id="note-follow"
                      rows={2}
                      value={followUpPlan}
                      onChange={(e) => setFollowUpPlan(e.target.value)}
                    />
                  </div>
                  <button type="submit">Save Clinical Note</button>
                </form>

                <ul>
                  {notes.length === 0 ? (
                    <li>No notes for this patient yet.</li>
                  ) : (
                    notes.map((n) => (
                      <li key={n.id}>
                        <p>
                          {n.author_name} · {formatLocalSast(n.created_at)}
                        </p>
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
  );
}
