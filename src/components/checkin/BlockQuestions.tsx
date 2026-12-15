"use client";
import { useState } from "react";
import { Input, Select, Textarea, SegmentedControl } from "@/components/ui";
import type { PublishedDocument } from "@/lib/checkin/form";
import { visibleQuestions, type AnswerValue, type Question, type RuleContext } from "@/lib/checkin/questions";

export type BlockValues = Record<string, AnswerValue | undefined>;

/** The practice's own questions, drawn from their definitions. "Show only if" rules are applied as the patient answers. */
export default function BlockQuestions({
  idPrefix,
  questions,
  values,
  onChange,
  ctx,
  documents,
}: {
  idPrefix: string;
  questions: readonly Question[];
  values: BlockValues;
  onChange: (questionId: string, value: AnswerValue | undefined) => void;
  ctx: RuleContext;
  documents: readonly PublishedDocument[];
}) {
  const shown = visibleQuestions(questions, ctx, values);
  return (
    <div className="ci-stack">
      {shown.map((q) => (
        <QuestionField
          key={q.id}
          id={`${idPrefix}-${q.id}`}
          q={q}
          value={values[q.id]}
          onChange={(v) => onChange(q.id, v)}
          document={q.documentKey ? documents.find((d) => d.key === q.documentKey) : undefined}
        />
      ))}
    </div>
  );
}

function QuestionField({
  id,
  q,
  value,
  onChange,
  document,
}: {
  id: string;
  q: Question;
  value: AnswerValue | undefined;
  onChange: (v: AnswerValue | undefined) => void;
  document?: PublishedDocument;
}) {
  const [reading, setReading] = useState(false);
  const label = (
    <>
      {q.label}
      {!q.required && q.type !== "agree_document" && <small> (optional)</small>}
    </>
  );
  const help = q.help ? (
    <small id={`${id}-help`} className="ci-note">
      {q.help}
    </small>
  ) : null;
  const describedBy = q.help ? `${id}-help` : undefined;

  switch (q.type) {
    case "short_text":
      return (
        <div>
          <label htmlFor={id}>{label}</label>
          <Input id={id} value={typeof value === "string" ? value : ""} maxLength={200} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case "long_text":
      return (
        <div>
          <label htmlFor={id}>{label}</label>
          <Textarea id={id} rows={4} value={typeof value === "string" ? value : ""} maxLength={2000} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case "number":
      return (
        <div>
          <label htmlFor={id}>{label}</label>
          <Input id={id} inputMode="decimal" value={value === undefined ? "" : String(value)} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value.replace(/[^\d.-]/g, "") || undefined)} />
          {help}
        </div>
      );
    case "date":
      return (
        <div>
          <label htmlFor={id}>{label}</label>
          <Input id={id} type="date" value={typeof value === "string" ? value : ""} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value || undefined)} />
          {help}
        </div>
      );
    case "yes_no":
      return (
        <div>
          <span className="ci-label">{label}</span>
          <SegmentedControl
            label={q.label}
            value={(typeof value === "string" ? value : "none") as "yes" | "no" | "none"}
            onChange={(v) => onChange(v === "none" || v === value ? undefined : v)}
            options={[
              ["yes", "Yes"],
              ["no", "No"],
            ]}
          />
          {help}
        </div>
      );
    case "pick_one":
      return q.options.length <= 4 ? (
        <div>
          <span className="ci-label">{label}</span>
          <div className="ci-chips" role="group" aria-label={q.label}>
            {q.options.map((o) => (
              <button key={o} type="button" className="ci-chip" aria-pressed={value === o} onClick={() => onChange(value === o ? undefined : o)}>
                {o}
              </button>
            ))}
          </div>
          {help}
        </div>
      ) : (
        <div>
          <label htmlFor={id}>{label}</label>
          <Select id={id} value={typeof value === "string" ? value : ""} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">Choose one</option>
            {q.options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
          {help}
        </div>
      );
    case "pick_many": {
      const picked = Array.isArray(value) ? value : [];
      return (
        <div>
          <span className="ci-label">{label}</span>
          <div className="ci-chips" role="group" aria-label={q.label}>
            {q.options.map((o) => (
              <button
                key={o}
                type="button"
                className="ci-chip"
                aria-pressed={picked.includes(o)}
                onClick={() => {
                  const next = picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o];
                  onChange(next.length ? next : undefined);
                }}
              >
                {o}
              </button>
            ))}
          </div>
          {help}
        </div>
      );
    }
    case "agree_document":
      return (
        <div className="ci-consent">
          <label htmlFor={id}>
            <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked ? true : undefined)} />
            <span>
              {q.label}
              {!q.required && <small> (optional)</small>}
            </span>
          </label>
          {document && (
            <button type="button" className="ci-link" aria-expanded={reading} onClick={() => setReading(!reading)}>
              {reading ? "Hide" : "Read"}
            </button>
          )}
          {reading && document && (
            <div className="ci-read" role="region" aria-label={document.title}>
              {document.body.split("\n\n").map((para, i) => (
                <p key={i} className={para.startsWith("PLACEHOLDER") ? "ci-placeholder" : undefined}>
                  {para}
                </p>
              ))}
            </div>
          )}
        </div>
      );
  }
}
