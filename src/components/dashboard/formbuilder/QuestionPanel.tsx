"use client";
import { Button, Input, Select, Toggle } from "@/components/ui";
import {
  PATIENT_FIELD_LABELS,
  PATIENT_FIELD_WHITELIST,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  VISIBILITY_LABELS,
  ANSWER_VISIBILITIES,
  LIMITS,
  type PatientFieldKey,
  type Question,
  type QuestionType,
  type ShowIf,
} from "@/lib/checkin/questions";
import type { EditorDocument } from "@/lib/checkin/forms-service";

const RULES: Array<{ value: string; label: string }> = [
  { value: "always", label: "Always shown" },
  { value: "under_18", label: "Patient is under 18" },
  { value: "payment_medical_aid", label: "Paying by medical aid" },
  { value: "sex", label: "Patient's sex is" },
  { value: "answer", label: "An earlier answer is" },
];

/** The right-hand panel: every setting of one question. Changes go straight back through onChange. */
export default function QuestionPanel({
  question,
  earlier,
  documents,
  onChange,
  onClose,
}: {
  question: Question;
  /** Questions above this one in the same block (a rule can only look back). */
  earlier: Question[];
  documents: EditorDocument[];
  onChange: (q: Question) => void;
  onClose: () => void;
}) {
  const set = (patch: Partial<Question>) => onChange({ ...question, ...patch });
  const pick = question.type === "pick_one" || question.type === "pick_many";
  const savesToPatient = question.saveTo.kind === "patient";
  const rule = question.showIf?.kind ?? "always";

  function changeType(type: QuestionType) {
    const next: Question = { ...question, type };
    if (type === "pick_one" || type === "pick_many") {
      if (next.options.length < 2) next.options = ["Option 1", "Option 2"];
    } else {
      next.options = [];
    }
    if (type !== "short_text") next.saveTo = { kind: "answers" };
    if (type === "agree_document") next.documentKey = next.documentKey ?? documents[0]?.key;
    else delete next.documentKey;
    onChange(next);
  }

  function changeRule(kind: string) {
    let showIf: ShowIf | null = null;
    if (kind === "under_18" || kind === "payment_medical_aid") showIf = { kind };
    else if (kind === "sex") showIf = { kind: "sex", value: "female" };
    else if (kind === "answer" && earlier[0]) showIf = { kind: "answer", questionId: earlier[0].id, equals: earlier[0].options[0] ?? (earlier[0].type === "yes_no" ? "yes" : "") };
    set({ showIf });
  }

  function changeSaveTo(value: string) {
    if (value === "answers") return set({ saveTo: { kind: "answers" } });
    // Reception can read the patient record, so the answer must be visible to them too.
    set({ saveTo: { kind: "patient", field: value as PatientFieldKey }, visibility: "reception_and_clinician" });
  }

  const target = question.showIf?.kind === "answer" ? earlier.find((e) => e.id === (question.showIf as Extract<ShowIf, { kind: "answer" }>).questionId) : undefined;
  const targetChoices = target ? (target.type === "yes_no" ? ["yes", "no"] : target.options) : [];

  return (
    <aside className="fb-panel" aria-label="Question settings">
      <div className="fb-panel-head">
        <span className="fb-eyebrow">QUESTION</span>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      <div>
        <label htmlFor="fb-q-label">Question</label>
        <Input id="fb-q-label" value={question.label} maxLength={LIMITS.label} onChange={(e) => set({ label: e.target.value })} />
      </div>
      <div>
        <label htmlFor="fb-q-help">Help text</label>
        <Input id="fb-q-help" value={question.help} maxLength={LIMITS.help} placeholder="Optional" onChange={(e) => set({ help: e.target.value })} />
      </div>
      <div>
        <label htmlFor="fb-q-type">Answer type</label>
        <Select id="fb-q-type" value={question.type} onChange={(e) => changeType(e.target.value as QuestionType)}>
          {QUESTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {QUESTION_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </div>

      {pick && (
        <fieldset className="fb-options">
          <legend>Options</legend>
          {question.options.map((o, i) => (
            <div className="fb-option" key={i}>
              <Input
                aria-label={`Option ${i + 1}`}
                value={o}
                maxLength={LIMITS.option}
                onChange={(e) => set({ options: question.options.map((x, j) => (j === i ? e.target.value : x)) })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove option ${i + 1}`}
                disabled={question.options.length <= 2}
                onClick={() => set({ options: question.options.filter((_, j) => j !== i) })}
              >
                Remove
              </Button>
            </div>
          ))}
          {question.options.length < LIMITS.options && (
            <Button variant="outline" size="sm" onClick={() => set({ options: [...question.options, `Option ${question.options.length + 1}`] })}>
              + Add option
            </Button>
          )}
        </fieldset>
      )}

      {question.type === "agree_document" && (
        <div>
          <label htmlFor="fb-q-doc">Document they agree to</label>
          <Select id="fb-q-doc" value={question.documentKey ?? ""} onChange={(e) => set({ documentKey: e.target.value })}>
            {documents.map((d) => (
              <option key={d.key} value={d.key}>
                {d.title}
              </option>
            ))}
          </Select>
          <small className="fb-hint">The agreement is recorded with their signature, with the version they saw.</small>
        </div>
      )}

      <label className="fb-switch-row">
        <span>Must answer</span>
        <Toggle checked={question.required} onChange={(e) => set({ required: e.target.checked })} />
      </label>

      <div>
        <label htmlFor="fb-q-rule">Show only if</label>
        <Select id="fb-q-rule" value={rule} onChange={(e) => changeRule(e.target.value)}>
          {RULES.filter((r) => r.value !== "answer" || earlier.length > 0).map((r) => (
            <option key={r.value} value={r.value}>
              {r.value === "always" ? "Always shown" : r.label}
            </option>
          ))}
        </Select>
        {question.showIf?.kind === "sex" && (
          <Select
            aria-label="Sex"
            className="mt-2"
            value={question.showIf.value}
            onChange={(e) => set({ showIf: { kind: "sex", value: e.target.value as "female" | "male" | "other" } })}
          >
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
          </Select>
        )}
        {question.showIf?.kind === "answer" && (
          <div className="fb-rule-answer">
            <Select
              aria-label="Earlier question"
              value={question.showIf.questionId}
              onChange={(e) => {
                const q = earlier.find((x) => x.id === e.target.value);
                set({ showIf: { kind: "answer", questionId: e.target.value, equals: q ? (q.type === "yes_no" ? "yes" : (q.options[0] ?? "")) : "" } });
              }}
            >
              {earlier.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </Select>
            {targetChoices.length > 0 ? (
              <Select
                aria-label="Equals"
                value={question.showIf.equals}
                onChange={(e) => set({ showIf: { kind: "answer", questionId: (question.showIf as Extract<ShowIf, { kind: "answer" }>).questionId, equals: e.target.value } })}
              >
                {targetChoices.map((c) => (
                  <option key={c} value={c}>
                    {c === "yes" ? "Yes" : c === "no" ? "No" : c}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                aria-label="Equals"
                value={question.showIf.equals}
                maxLength={LIMITS.option}
                onChange={(e) => set({ showIf: { kind: "answer", questionId: (question.showIf as Extract<ShowIf, { kind: "answer" }>).questionId, equals: e.target.value } })}
              />
            )}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="fb-q-save">Save the answer to</label>
        <Select id="fb-q-save" value={question.saveTo.kind === "patient" ? question.saveTo.field : "answers"} onChange={(e) => changeSaveTo(e.target.value)}>
          <option value="answers">This check-in's answers only</option>
          {PATIENT_FIELD_WHITELIST.map((f) => (
            <option key={f} value={f} disabled={question.type !== "short_text"}>
              Patient record · {PATIENT_FIELD_LABELS[f]}
            </option>
          ))}
        </Select>
        {question.type !== "short_text" && <small className="fb-hint">Only short-text answers can be saved to the patient record.</small>}
      </div>

      <div>
        <label htmlFor="fb-q-vis">Who sees the answer</label>
        <Select
          id="fb-q-vis"
          value={question.visibility}
          disabled={savesToPatient}
          onChange={(e) => set({ visibility: e.target.value as Question["visibility"] })}
        >
          {ANSWER_VISIBILITIES.map((v) => (
            <option key={v} value={v}>
              {VISIBILITY_LABELS[v]}
            </option>
          ))}
        </Select>
        <small className="fb-hint">
          {savesToPatient
            ? "Answers saved to the patient record can be read by reception."
            : question.visibility === "clinician"
              ? "Reception cannot read this answer."
              : "Reception can read this answer."}
        </small>
      </div>
    </aside>
  );
}
