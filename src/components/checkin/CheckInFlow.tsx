"use client";
import { useMemo, useState } from "react";
import { BrailleSpinner, Button, Input, Select, SegmentedControl } from "@/components/ui";
import { ThemeToggle } from "@/components/shell";
import { CHECKIN_LANGUAGES, PASSPORT_COUNTRIES } from "@/lib/checkin/content";
import { consentField } from "@/lib/checkin/documents";
import {
  documentOf,
  formForMode,
  mokaEnabled,
  practiceSteps,
  type CheckInForms,
  type PublishedForm,
} from "@/lib/checkin/form";
import type { MokaBlockId } from "@/lib/checkin/blocks";
import { validateBlockAnswers, type RuleContext } from "@/lib/checkin/questions";
import { ageFromDateOfBirth, normaliseSaPhone, parseSaId } from "@/lib/identity/sa-id";
import BlockQuestions, { type BlockValues } from "./BlockQuestions";
import ConsentBlock from "./ConsentBlock";
import {
  EMPTY_HEALTH,
  EMPTY_PAYMENT,
  HealthFields,
  PaymentFields,
  type HealthState,
  type PaymentState,
} from "./fields";
import SignaturePad from "./SignaturePad";

type Screen =
  | "welcome"
  | "lookup"
  | "review"
  | "who"
  | "contact"
  | "emergency"
  | "guardians"
  | "pay"
  | "health"
  | "sign"
  | "done"
  | `practice:${string}`;

const MOKA_SCREEN: Record<MokaBlockId, Screen> = {
  identity: "who",
  contact: "contact",
  emergency: "emergency",
  guardians: "guardians",
  medical_aid: "pay",
  health: "health",
  privacy: "sign",
};
type Mode = "first" | "child" | "returning";

interface GuardianForm {
  name: string;
  relationship: "mother" | "father" | "guardian";
  idNumber: string;
  phone: string;
  signsToday: boolean;
}

interface Summary {
  firstName: string;
  isMinor: boolean;
  consentExpired: boolean;
  rows: Array<{ key: "phone" | "email" | "address" | "payment"; label: string; masked: string | null }>;
  ruleContext?: { paymentType: "cash" | "medical_aid" | null; sex: string | null };
}

interface Done {
  firstName: string;
  position: number;
  estimatedWaitMinutes: number;
  urgent: boolean;
  emailCopyRequested: boolean;
  deskFollowUp: boolean;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELD_SCREEN: Record<string, Screen> = {
  idType: "who", idNumber: "who", passportCountry: "who", dateOfBirth: "who", sex: "who", firstNames: "who", surname: "who",
  phone: "contact", email: "contact", addressLine: "contact", city: "contact", postalCode: "contact",
  emergencyName: "emergency", emergencyPhone: "emergency", emergencyRelationship: "emergency",
  guardians: "guardians", guardianName: "guardians", guardianPhone: "guardians", guardianRelationship: "guardians", guardianIdNumber: "guardians",
  payment: "pay", scheme: "pay", memberNumber: "pay", dependantCode: "pay", mainMember: "pay", mainMemberName: "pay", mainMemberIdNumber: "pay",
  signature: "sign",
};

const newGuardian = (relationship: GuardianForm["relationship"], signs = false): GuardianForm => ({
  name: "", relationship, idNumber: "", phone: "", signsToday: signs,
});

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

export default function CheckInFlow({
  slug,
  clinicName,
  forms,
  preview = false,
}: {
  slug: string;
  clinicName: string;
  /** The clinic's published forms (the standard GP form when it has not published one). */
  forms: CheckInForms;
  /** The form editor's phone preview: nothing is sent anywhere. */
  preview?: boolean;
}) {
  const [screen, setScreen] = useState<Screen>("welcome");
  const [trail, setTrail] = useState<Screen[]>([]);
  const [mode, setMode] = useState<Mode>("first");
  const [language, setLanguage] = useState("en");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  // ---- first-visit form
  const [idType, setIdType] = useState<"sa_id" | "passport">("sa_id");
  const [idNumber, setIdNumber] = useState("");
  const [passportCountry, setPassportCountry] = useState("");
  const [dobDay, setDobDay] = useState("");
  const [dobMonth, setDobMonth] = useState("");
  const [dobYear, setDobYear] = useState("");
  const [sex, setSex] = useState<"" | "female" | "male" | "other">("");
  const [firstNames, setFirstNames] = useState("");
  const [surname, setSurname] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [emName, setEmName] = useState("");
  const [emPhone, setEmPhone] = useState("");
  const [emRel, setEmRel] = useState("");
  const [guardians, setGuardians] = useState<GuardianForm[]>([newGuardian("mother", true), newGuardian("father")]);
  const [payment, setPayment] = useState<PaymentState>(EMPTY_PAYMENT);
  const [health, setHealth] = useState<HealthState>(EMPTY_HEALTH);
  const [reason, setReason] = useState("");
  const [consents, setConsents] = useState<Record<string, boolean>>({});
  const [blockAnswers, setBlockAnswers] = useState<Record<string, BlockValues>>({});
  const [signature, setSignature] = useState("");

  // ---- returning
  const [lookupId, setLookupId] = useState("");
  const [last4, setLast4] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [rPhone, setRPhone] = useState("");
  const [rEmail, setREmail] = useState("");
  const [rAddress, setRAddress] = useState({ addressLine: "", city: "", postalCode: "" });
  const [rPayment, setRPayment] = useState<PaymentState>(EMPTY_PAYMENT);
  const [rHealth, setRHealth] = useState<HealthState>(EMPTY_HEALTH);
  const [signerName, setSignerName] = useState("");
  const [rAnswers, setRAnswers] = useState<Record<string, BlockValues>>({});

  // ---- derived from the ID
  const sa = useMemo(() => (idType === "sa_id" ? parseSaId(idNumber) : null), [idType, idNumber]);
  const passportDob =
    dobDay && dobMonth && dobYear.length === 4
      ? `${dobYear}-${String(Number(dobMonth)).padStart(2, "0")}-${String(Number(dobDay)).padStart(2, "0")}`
      : "";
  const dob = idType === "sa_id" ? (sa?.valid ? sa.dateOfBirth : undefined) : passportDob || undefined;
  const age = dob ? ageFromDateOfBirth(dob) : null;
  const derivedSex = idType === "sa_id" ? sa?.sex : sex || undefined;
  const isMinor = mode === "child" || (age !== null && age < 18);
  const askPregnancy = derivedSex === "female" && age !== null && age >= 12 && age <= 55;
  const form: PublishedForm = formForMode(forms, mode);
  const steps: Screen[] = form.steps
    .filter((st) => !(st.kind === "moka" && st.id === "guardians" && !isMinor))
    .map((st) => (st.kind === "moka" ? MOKA_SCREEN[st.id] : (`practice:${st.block.id}` as Screen)));
  const totalSteps = steps.length;
  const stepNo = screen === "done" ? totalSteps : Math.max(1, steps.indexOf(screen) + 1);
  const inFlow = !["welcome", "lookup", "review"].includes(screen);
  const ruleCtx: RuleContext = {
    isMinor,
    paymentType: mokaEnabled(form, "medical_aid") ? payment.type : null,
    sex: derivedSex ?? null,
  };
  const practiceById = new Map(practiceSteps(form).map((st) => [st.block.id, st.block]));
  const questionScreen = new Map<string, Screen>();
  for (const st of practiceSteps(form)) for (const q of st.block.questions) questionScreen.set(`q:${q.id}`, `practice:${st.block.id}` as Screen);
  const signDocs = form.sign
    .map((e) => ({ entry: e, doc: documentOf(form, e.key) }))
    .filter((x): x is { entry: (typeof form.sign)[number]; doc: NonNullable<ReturnType<typeof documentOf>> } => Boolean(x.doc));
  const returningForm = forms.returning;
  const returningBlocks = practiceSteps(returningForm).map((st) => st.block);
  const returningWantsSignature = returningBlocks.some((b) => b.questions.some((q) => q.type === "agree_document"));

  function go(next: Screen) {
    setError(null);
    setTrail((t) => [...t, screen]);
    setScreen(next);
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  }
  function back() {
    setError(null);
    setTrail((t) => {
      const prev = t[t.length - 1];
      if (prev) setScreen(prev);
      return t.slice(0, -1);
    });
  }
  function start(m: Mode) {
    setMode(m);
    setError(null);
    if (m === "returning") go("lookup");
    else go("who");
  }

  // ---- step validation (the server validates everything again)
  function validateStep(s: Screen): string | null {
    if (s === "who") {
      if (!idNumber.trim()) return idType === "sa_id" ? "Enter the SA ID number." : "Enter the passport number.";
      if (idType === "sa_id" && !sa?.valid) return sa?.reason ?? "That ID number is not valid.";
      if (idType === "passport") {
        if (!/^[A-Za-z0-9 ]{5,20}$/.test(idNumber.trim())) return "A passport number is 5 to 20 letters and digits.";
        if (!passportCountry) return "Choose the country that issued the passport.";
        if (!passportDob) return "Enter the date of birth.";
        if (!sex) return "Choose female, male or other.";
      }
      if (!firstNames.trim()) return "Enter first names.";
      if (!surname.trim()) return "Enter the surname.";
    }
    if (s === "contact") {
      if (!normaliseSaPhone(phone)) return "Enter a valid cellphone number, e.g. 082 123 4567.";
      if (email.trim() && !EMAIL_RE.test(email.trim())) return "That email address looks wrong.";
      if (!addressLine.trim() || !city.trim()) return "Enter the home address and city.";
    }
    if (s === "emergency") {
      if (!isMinor || emName.trim() || emPhone.trim() || emRel.trim()) {
        if (!emName.trim() || !emRel.trim()) return "Enter an emergency contact's name and how they are related to you.";
        if (!normaliseSaPhone(emPhone)) return "Enter a valid cellphone number for the emergency contact.";
      }
    }
    if (s.startsWith("practice:")) {
      const block = practiceById.get(s.slice("practice:".length));
      if (block) {
        const r = validateBlockAnswers([block], { [block.id]: blockAnswers[block.id] ?? {} }, ruleCtx);
        if (!r.ok) return r.error;
      }
    }
    if (s === "guardians") {
      const filled = guardians.filter((g) => g.name.trim() || g.phone.trim());
      if (filled.length === 0) return "Add at least one parent or guardian.";
      for (const g of filled) {
        if (g.name.trim().length < 2) return "Enter each parent or guardian's name.";
        if (!normaliseSaPhone(g.phone)) return "Enter a valid cellphone number for each parent or guardian.";
      }
      if (!filled.some((g) => g.signsToday)) return "Choose who is signing today.";
    }
    if (s === "pay" && payment.type === "medical_aid") {
      if (!payment.memberNumber.trim()) return "Enter your medical aid member number.";
      if (payment.mainMember === "other" && (!payment.mainMemberName.trim() || !payment.mainMemberIdNumber.trim())) {
        return "Enter the main member's name and ID number.";
      }
    }
    return null;
  }

  function next() {
    const problem = validateStep(screen);
    if (problem) return setError(problem);
    const i = steps.indexOf(screen);
    go(steps[i + 1] ?? "sign");
  }

  // ---- network
  async function post(path: string, body: Record<string, unknown>) {
    if (preview) {
      // The editor's preview never sends anything.
      if (path.endsWith("/lookup")) {
        return {
          ok: true,
          status: 200,
          json: {
            patient: {
              firstName: "Sam",
              isMinor: false,
              consentExpired: false,
              rows: [
                { key: "phone", label: "Cellphone", masked: "*** *** 4567" },
                { key: "email", label: "Email", masked: "s***@example.co.za" },
                { key: "address", label: "Address", masked: "*** Johannesburg" },
                ...(mokaEnabled(forms.returning, "medical_aid") ? [{ key: "payment", label: "How you pay", masked: "Cash / card" }] : []),
              ],
            },
          } as Record<string, unknown>,
        };
      }
      return {
        ok: true,
        status: 201,
        json: { firstName: firstNames.trim() || "Sam", position: 1, estimatedWaitMinutes: 0, urgent: false, emailCopyRequested: false, deskFollowUp: false } as Record<string, unknown>,
      };
    }
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, ...body }),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok, status: res.status, json };
    } catch {
      return { ok: false, status: 0, json: { error: "No connection. Check your signal and try again." } as Record<string, unknown> };
    }
  }

  function healthBody(h: HealthState) {
    return {
      allergies: h.allergies,
      allergiesOther: h.allergiesOther,
      conditions: h.conditions,
      conditionsOther: h.conditionsOther,
      medicine: h.medicine,
      pregnant: askPregnancy ? h.pregnant : undefined,
    };
  }

  async function submitFirst() {
    const problem = validateStep("sign");
    if (problem) return setError(problem);
    if (signDocs.some(({ entry, doc }) => doc.requiresSignature && entry.required && !consents[consentField(doc.key)])) {
      return setError("Please agree to the required documents.");
    }
    if (!signature) return setError("Please sign in the box.");
    setBusy(true);
    setError(null);
    const r = await post("/api/checkin", {
      mode,
      language,
      idType,
      idNumber,
      passportCountry: idType === "passport" ? passportCountry : undefined,
      dateOfBirth: idType === "passport" ? passportDob : undefined,
      sex: idType === "passport" ? sex : undefined,
      firstNames,
      surname,
      preferredName,
      phone,
      email,
      addressLine,
      city,
      postalCode,
      emergencyContact: { name: emName, phone: emPhone, relationship: emRel },
      guardians: isMinor && mokaEnabled(form, "guardians") ? guardians.filter((g) => g.name.trim() || g.phone.trim()) : undefined,
      payment: mokaEnabled(form, "medical_aid") ? payment : undefined,
      health: mokaEnabled(form, "health") ? healthBody(health) : undefined,
      reason: mokaEnabled(form, "health") ? reason : undefined,
      consents,
      signature,
      blocks: blockAnswers,
    });
    setBusy(false);
    if (r.ok) {
      setDone(r.json as unknown as Done);
      setTrail([]);
      setScreen("done");
      return;
    }
    setError((r.json.error as string) ?? "We could not check you in. Please ask at the desk.");
    const field = r.json.field as string;
    const target = FIELD_SCREEN[field] ?? questionScreen.get(field);
    if (target && target !== "sign") {
      setScreen(target);
    }
  }

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await post("/api/checkin/lookup", { idNumber: lookupId, phoneLast4: last4 });
    setBusy(false);
    if (!r.ok) return setError((r.json.error as string) ?? "Something went wrong. Please try again.");
    setSummary((r.json as { patient: Summary }).patient);
    setEditing({});
    go("review");
  }

  async function submitReturning() {
    if (!summary) return;
    const returningCtx: RuleContext = {
      isMinor: summary.isMinor,
      paymentType: summary.ruleContext?.paymentType ?? null,
      sex: summary.ruleContext?.sex ?? null,
    };
    const check = validateBlockAnswers(returningBlocks, rAnswers, returningCtx);
    if (!check.ok) return setError(check.error);
    setBusy(true);
    setError(null);
    const updates: Record<string, unknown> = {};
    if (editing.phone) updates.phone = rPhone;
    if (editing.email) updates.email = rEmail;
    if (editing.address) Object.assign(updates, rAddress);
    if (editing.payment) updates.payment = rPayment;
    if (editing.health && mokaEnabled(returningForm, "health")) updates.health = healthBody(rHealth);
    const r = await post("/api/checkin", {
      mode: "returning",
      idNumber: lookupId,
      phoneLast4: last4,
      updates,
      reason,
      consents: summary.consentExpired ? { privacy: consents.privacy } : undefined,
      signature: summary.consentExpired || returningWantsSignature ? signature : undefined,
      signerName: summary.isMinor ? signerName : undefined,
      blocks: rAnswers,
    });
    setBusy(false);
    if (r.ok) {
      setDone(r.json as unknown as Done);
      setTrail([]);
      setScreen("done");
    } else {
      setError((r.json.error as string) ?? "We could not check you in. Please ask at the desk.");
    }
  }

  // ---- render helpers
  const sexLabel = sa?.sex === "female" ? "Female" : "Male";
  const dobLabel = sa?.dateOfBirth
    ? new Date(`${sa.dateOfBirth}T00:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : "";

  const header = (
    <header className="ci-head">
      <div>
        {trail.length > 0 && screen !== "done" ? (
          <Button type="button" variant="ghost" size="sm" onClick={back}>
            ← Back
          </Button>
        ) : (
          <span className="ci-clinic">{clinicName}</span>
        )}
      </div>
      <div className="ci-head-right">
        {inFlow && <span className="ci-step">Step {stepNo} of {totalSteps}</span>}
        {!preview && <ThemeToggle compact />}
      </div>
    </header>
  );

  const errorBox = error && (
    <div className="notice danger" role="alert">
      {error}
    </div>
  );

  function nav(label: string, onClick: () => void) {
    return (
      <Button type="button" className="ci-next" onClick={onClick} disabled={busy}>
        {busy ? <BrailleSpinner /> : label}
      </Button>
    );
  }

  return (
    <main className="ci">
      {header}
      {inFlow && screen !== "done" && (
        <div className="ci-progress" aria-hidden="true">
          <span style={{ width: `${(stepNo / totalSteps) * 100}%` }} />
        </div>
      )}

      {screen === "welcome" && (
        <section className="ci-card">
          <p className="ci-clinic">{clinicName}</p>
          <h1>Welcome. Let&apos;s check you in.</h1>
          <p className="ci-sub">About 3 minutes. Have your ID and medical aid card nearby.</p>
          <div className="ci-chips" role="group" aria-label="Language">
            {CHECKIN_LANGUAGES.map((l) => (
              <button key={l.code} type="button" className="ci-chip" aria-pressed={language === l.code} onClick={() => setLanguage(l.code)}>
                {l.label}
              </button>
            ))}
          </div>
          <small className="ci-note">More languages are coming. For now this form is in English; we save your choice.</small>
          <div className="ci-choices">
            <button type="button" className="ci-choice" onClick={() => start("first")}>
              <strong>This is my first visit</strong>
              <span>We&apos;ll take your details once, then never again</span>
            </button>
            <button type="button" className="ci-choice" onClick={() => start("returning")}>
              <strong>I&apos;ve been here before</strong>
              <span>Enter your ID, check your details, done</span>
            </button>
            <button type="button" className="ci-choice" onClick={() => start("child")}>
              <strong>I&apos;m checking in my child</strong>
              <span>You&apos;ll fill in as parent or guardian</span>
            </button>
          </div>
          <div className="notice danger" role="note">
            <strong>Medical emergency?</strong> Tell reception right now, or call <strong>10177</strong> or <strong>112</strong>.
          </div>
        </section>
      )}

      {screen === "who" && (
        <section className="ci-card">
          <h1>{mode === "child" ? "Who is your child?" : "Who are you?"}</h1>
          <SegmentedControl
            label="ID type"
            value={idType}
            onChange={(t) => {
              setIdType(t);
              setIdNumber("");
            }}
            options={[
              ["sa_id", "SA ID"],
              ["passport", "Passport"],
            ]}
          />
          <div className="ci-stack">
            <div>
              <label htmlFor="ci-id">{idType === "sa_id" ? "ID number" : "Passport number"}</label>
              <Input
                id="ci-id"
                value={idNumber}
                inputMode={idType === "sa_id" ? "numeric" : "text"}
                autoComplete="off"
                maxLength={idType === "sa_id" ? 17 : 20}
                onChange={(e) => setIdNumber(e.target.value)}
              />
              {idType === "sa_id" && idNumber.trim() !== "" && sa && (
                sa.valid ? (
                  <div className="notice success" role="status">
                    <strong>✓ Valid ID number</strong>
                    <p>
                      Born {dobLabel} · {age} {age === 1 ? "year" : "years"} old
                    </p>
                    <p>
                      {sexLabel} · {sa.citizen ? "South African citizen" : "Permanent resident"}
                    </p>
                  </div>
                ) : idNumber.replace(/[\s-]/g, "").length >= 13 || /[^\d\s-]/.test(idNumber) ? (
                  <div className="notice warning" role="status">
                    {sa.reason}
                  </div>
                ) : (
                  <small className="ci-note">An SA ID number has 13 digits.</small>
                )
              )}
            </div>
            {idType === "passport" && (
              <>
                <div>
                  <label htmlFor="ci-country">Country that issued it</label>
                  <Select id="ci-country" value={passportCountry} onChange={(e) => setPassportCountry(e.target.value)}>
                    <option value="">Choose a country</option>
                    {PASSPORT_COUNTRIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <span className="ci-label">Date of birth (a passport number doesn&apos;t include it)</span>
                  <div className="ci-dob">
                    <Select aria-label="Day" value={dobDay} onChange={(e) => setDobDay(e.target.value)}>
                      <option value="">Day</option>
                      {Array.from({ length: 31 }, (_, i) => (
                        <option key={i + 1}>{i + 1}</option>
                      ))}
                    </Select>
                    <Select aria-label="Month" value={dobMonth} onChange={(e) => setDobMonth(e.target.value)}>
                      <option value="">Month</option>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </Select>
                    <Input aria-label="Year" inputMode="numeric" maxLength={4} placeholder="Year" value={dobYear} onChange={(e) => setDobYear(e.target.value.replace(/\D/g, ""))} />
                  </div>
                </div>
                <div>
                  <span className="ci-label">Sex</span>
                  <SegmentedControl
                    label="Sex"
                    value={(sex || "none") as "female" | "male" | "other" | "none"}
                    onChange={(v) => setSex(v === "none" ? "" : v)}
                    options={[
                      ["female", "Female"],
                      ["male", "Male"],
                      ["other", "Other"],
                    ]}
                  />
                </div>
              </>
            )}
            <div>
              <label htmlFor="ci-first">{idType === "passport" ? "First names, as in passport" : "First names"}</label>
              <Input id="ci-first" autoComplete="given-name" value={firstNames} onChange={(e) => setFirstNames(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ci-last">Surname</label>
              <Input id="ci-last" autoComplete="family-name" value={surname} onChange={(e) => setSurname(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ci-pref">What should we call {mode === "child" ? "them" : "you"}? (optional)</label>
              <Input id="ci-pref" value={preferredName} onChange={(e) => setPreferredName(e.target.value)} />
            </div>
          </div>
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen === "contact" && (
        <section className="ci-card">
          <h1>{isMinor ? "How do we reach the parent or guardian?" : "How do we reach you?"}</h1>
          <div className="ci-stack">
            <div>
              <label htmlFor="ci-phone">Cellphone</label>
              <Input id="ci-phone" type="tel" autoComplete="tel" placeholder="082 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ci-email">Email, for invoices and receipts</label>
              <Input id="ci-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ci-addr">Home address</label>
              <Input id="ci-addr" autoComplete="street-address" value={addressLine} onChange={(e) => setAddressLine(e.target.value)} />
            </div>
            <div className="pair">
              <div>
                <label htmlFor="ci-city">City</label>
                <Input id="ci-city" autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ci-code">Code</label>
                <Input id="ci-code" inputMode="numeric" autoComplete="postal-code" maxLength={10} value={postalCode} onChange={(e) => setPostalCode(e.target.value)} />
              </div>
            </div>
          </div>
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen === "emergency" && (
        <section className="ci-card">
          <h1>Emergency contact</h1>
          {isMinor && <p className="ci-sub">Optional for children.</p>}
          <div className="ci-stack">
            <div>
              <label htmlFor="ci-em-name">Name</label>
              <Input id="ci-em-name" value={emName} onChange={(e) => setEmName(e.target.value)} />
            </div>
            <div className="pair">
              <div>
                <label htmlFor="ci-em-phone">Cellphone</label>
                <Input id="ci-em-phone" type="tel" value={emPhone} onChange={(e) => setEmPhone(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ci-em-rel">Relation</label>
                <Input id="ci-em-rel" placeholder="e.g. Brother" value={emRel} onChange={(e) => setEmRel(e.target.value)} />
              </div>
            </div>
          </div>
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen === "guardians" && (
        <section className="ci-card">
          <h1>Parents or guardians</h1>
          <p className="ci-sub">
            {mode === "child" ? "You are checking in a child." : "The ID says this patient is under 18."} The person signing must be one of these.
          </p>
          <div className="ci-stack">
            {guardians.map((g, i) => {
              const set = (patch: Partial<GuardianForm>) => setGuardians(guardians.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <fieldset key={i} className="ci-guardian">
                  <legend>{g.relationship === "mother" ? "Mother" : g.relationship === "father" ? "Father" : "Guardian"}</legend>
                  <div>
                    <label htmlFor={`ci-g-name-${i}`}>Full name</label>
                    <Input id={`ci-g-name-${i}`} value={g.name} onChange={(e) => set({ name: e.target.value })} />
                  </div>
                  <div className="pair">
                    <div>
                      <label htmlFor={`ci-g-id-${i}`}>ID number</label>
                      <Input id={`ci-g-id-${i}`} inputMode="numeric" value={g.idNumber} onChange={(e) => set({ idNumber: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor={`ci-g-phone-${i}`}>Cellphone</label>
                      <Input id={`ci-g-phone-${i}`} type="tel" value={g.phone} onChange={(e) => set({ phone: e.target.value })} />
                    </div>
                  </div>
                  <label>
                    <input
                      type="radio"
                      name="signer"
                      checked={g.signsToday}
                      onChange={() => setGuardians(guardians.map((x, j) => ({ ...x, signsToday: j === i })))}
                    />
                    Signing today
                  </label>
                </fieldset>
              );
            })}
            {guardians.length < 4 && (
              <Button type="button" variant="outline" onClick={() => setGuardians([...guardians, newGuardian("guardian")])}>
                + Add another guardian
              </Button>
            )}
          </div>
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen === "pay" && (
        <section className="ci-card">
          <h1>How will you pay?</h1>
          <PaymentFields value={payment} onChange={setPayment} />
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen === "health" && (
        <section className="ci-card">
          <h1>{isMinor ? "Their health" : "Your health"}</h1>
          <p className="ci-sub">Only the doctor sees this. Reception cannot.</p>
          <HealthFields value={health} onChange={setHealth} askPregnancy={askPregnancy} />
          <div className="ci-stack">
            <div>
              <label htmlFor="ci-reason">What brings you in today? (optional)</label>
              <Input id="ci-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>
          {errorBox}
          {nav("Next", next)}
        </section>
      )}

      {screen.startsWith("practice:") && practiceById.get(screen.slice("practice:".length)) && (() => {
        const block = practiceById.get(screen.slice("practice:".length))!;
        return (
          <section className="ci-card">
            <h1>{block.title}</h1>
            {block.description && <p className="ci-sub">{block.description}</p>}
            <BlockQuestions
              idPrefix={`ci-p-${block.id}`}
              questions={block.questions}
              values={blockAnswers[block.id] ?? {}}
              ctx={ruleCtx}
              documents={form.documents}
              onChange={(qid, v) =>
                setBlockAnswers((cur) => ({ ...cur, [block.id]: { ...(cur[block.id] ?? {}), [qid]: v } }))
              }
            />
            {errorBox}
            {nav("Next", next)}
          </section>
        );
      })()}

      {screen === "sign" && (
        <section className="ci-card">
          <h1>Read and sign</h1>
          {signDocs.map(({ entry, doc }) => (
            <ConsentBlock
              key={doc.key}
              doc={doc}
              required={entry.required}
              checked={consents[consentField(doc.key)] === true}
              onChange={(v) => setConsents({ ...consents, [consentField(doc.key)]: v })}
            />
          ))}
          <h2>Sign with your finger</h2>
          <p className="ci-sub">
            {isMinor && mokaEnabled(form, "guardians") ? (guardians.find((g) => g.signsToday)?.name || "Parent or guardian") : `${firstNames} ${surname}`.trim()}
          </p>
          <SignaturePad label="Signature" onChange={setSignature} />
          {errorBox}
          {nav("Sign and check in", () => void submitFirst())}
        </section>
      )}

      {screen === "lookup" && (
        <section className="ci-card">
          <h1>Welcome back</h1>
          <p className="ci-sub">We&apos;ll find you with your ID or passport number and the last 4 digits of the cellphone number we have for you.</p>
          <form onSubmit={lookup} className="ci-stack">
            <div>
              <label htmlFor="ci-l-id">ID or passport number</label>
              <Input id="ci-l-id" autoComplete="off" value={lookupId} onChange={(e) => setLookupId(e.target.value)} required />
            </div>
            <div>
              <label htmlFor="ci-l-4">Last 4 digits of your cellphone</label>
              <Input id="ci-l-4" inputMode="numeric" maxLength={4} autoComplete="off" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))} required />
            </div>
            {errorBox}
            <Button type="submit" className="ci-next" disabled={busy || last4.length !== 4 || !lookupId.trim()}>
              {busy ? <BrailleSpinner /> : "Find me"}
            </Button>
          </form>
        </section>
      )}

      {screen === "review" && summary && (
        <section className="ci-card">
          <h1>Hi {summary.firstName}. Is this still right?</h1>
          <p className="ci-sub">We found you by your ID number. Tap Edit on anything that changed.</p>
          <div className="ci-rows">
            {summary.rows.map((r) => (
              <div key={r.key} className="ci-row">
                <div className="ci-row-head">
                  <div>
                    <small>{r.label}</small>
                    <strong>{r.masked ?? "Not on file"}</strong>
                  </div>
                  <button type="button" className="ci-link" onClick={() => setEditing({ ...editing, [r.key]: !editing[r.key] })}>
                    {editing[r.key] ? "Keep" : "Edit"}
                  </button>
                </div>
                {editing[r.key] && r.key === "phone" && (
                  <Input aria-label="New cellphone" type="tel" placeholder="082 123 4567" value={rPhone} onChange={(e) => setRPhone(e.target.value)} />
                )}
                {editing[r.key] && r.key === "email" && (
                  <Input aria-label="New email" type="email" value={rEmail} onChange={(e) => setREmail(e.target.value)} />
                )}
                {editing[r.key] && r.key === "address" && (
                  <div className="ci-stack">
                    <Input aria-label="Home address" placeholder="Home address" value={rAddress.addressLine} onChange={(e) => setRAddress({ ...rAddress, addressLine: e.target.value })} />
                    <div className="pair">
                      <Input aria-label="City" placeholder="City" value={rAddress.city} onChange={(e) => setRAddress({ ...rAddress, city: e.target.value })} />
                      <Input aria-label="Postal code" placeholder="Code" value={rAddress.postalCode} onChange={(e) => setRAddress({ ...rAddress, postalCode: e.target.value })} />
                    </div>
                  </div>
                )}
                {editing[r.key] && r.key === "payment" && <PaymentFields value={rPayment} onChange={setRPayment} />}
              </div>
            ))}
            {mokaEnabled(returningForm, "health") && (
              <div className="ci-row">
                <div className="ci-row-head">
                  <div>
                    <small>Health answers</small>
                    <strong>Only the doctor can see these</strong>
                  </div>
                  <button type="button" className="ci-link" onClick={() => setEditing({ ...editing, health: !editing.health })}>
                    {editing.health ? "Keep" : "Update"}
                  </button>
                </div>
                {editing.health && <HealthFields value={rHealth} onChange={setRHealth} askPregnancy={false} />}
              </div>
            )}
          </div>
          {returningBlocks.map((block) => (
            <fieldset key={block.id} className="ci-guardian">
              <legend>{block.title}</legend>
              {block.description && <p className="ci-sub">{block.description}</p>}
              <BlockQuestions
                idPrefix={`ci-r-${block.id}`}
                questions={block.questions}
                values={rAnswers[block.id] ?? {}}
                ctx={{ isMinor: summary.isMinor, paymentType: summary.ruleContext?.paymentType ?? null, sex: summary.ruleContext?.sex ?? null }}
                documents={returningForm.documents}
                onChange={(qid, v) => setRAnswers((cur) => ({ ...cur, [block.id]: { ...(cur[block.id] ?? {}), [qid]: v } }))}
              />
            </fieldset>
          ))}
          {mokaEnabled(returningForm, "health") && (
            <div className="ci-stack">
              <div>
                <label htmlFor="ci-r-reason">What brings you in today? (optional)</label>
                <Input id="ci-r-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              </div>
            </div>
          )}
          {summary.consentExpired && (
            <div className="ci-resign">
              <div className="notice warning" role="status">
                Your privacy consent is over a year old. Please sign it again (one tap).
              </div>
              <ConsentBlock
                doc={documentOf(returningForm, "privacy_popia") ?? { key: "privacy_popia", title: "Privacy notice", body: "", requiresSignature: true }}
                required
                checked={consents.privacy === true}
                onChange={(v) => setConsents({ ...consents, privacy: v })}
              />
              {summary.isMinor && (
                <div>
                  <label htmlFor="ci-signer">Name of the parent or guardian signing</label>
                  <Input id="ci-signer" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
                </div>
              )}
              <SignaturePad label="Signature" onChange={setSignature} />
            </div>
          )}
          {!summary.consentExpired && returningWantsSignature && (
            <div className="ci-resign">
              <h2>Sign with your finger</h2>
              <SignaturePad label="Signature" onChange={setSignature} />
            </div>
          )}
          {errorBox}
          {nav("Yes, check me in", () => void submitReturning())}
        </section>
      )}

      {screen === "done" && done && (
        <section className="ci-card ci-done">
          <h1>You&apos;re checked in, {done.firstName}.</h1>
          {done.urgent && (
            <div className="notice danger" role="alert">
              <strong>Please tell reception right now</strong> that you have urgent symptoms. If it is life-threatening call 10177 or 112.
            </div>
          )}
          {done.deskFollowUp ? (
            <p>Please take a seat. Reception will finish a few details with you at the desk.</p>
          ) : (
            <p className="ci-queue">
              Please take a seat. You&apos;re <strong>{done.position === 1 ? "next in line" : `${ordinal(done.position)} in line`}</strong>
              {done.estimatedWaitMinutes > 0 && <>, about {Math.max(5, Math.round(done.estimatedWaitMinutes / 5) * 5)} minutes</>}.
            </p>
          )}
          <p>Reception will check your ID when you&apos;re called.</p>
          {done.emailCopyRequested && (
            <p>
              A copy of what you signed will be emailed to {mode === "returning" ? "the email we have for you" : email.trim() || "you"}. Next time, this takes 20 seconds.
            </p>
          )}
        </section>
      )}
    </main>
  );
}
