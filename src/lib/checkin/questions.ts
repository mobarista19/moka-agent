/**
 * Practice-block questions: the types, "show only if" rules, parsing of a
 * question list saved by the editor, and validation of a patient's answers.
 *
 * Pure and PII-safe: error messages quote the practice-authored question label,
 * never the patient's answer.
 */

import type { AnswerVisibility, Json } from "../supabase/types";

export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "pick_one",
  "pick_many",
  "yes_no",
  "date",
  "number",
  "agree_document",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  short_text: "Short text",
  long_text: "Long text",
  pick_one: "Pick one",
  pick_many: "Pick many",
  yes_no: "Yes / No",
  date: "Date",
  number: "Number",
  agree_document: "Agree to a document",
};

export const ANSWER_VISIBILITIES: readonly AnswerVisibility[] = ["clinician", "reception_and_clinician"];
export const VISIBILITY_LABELS: Record<AnswerVisibility, string> = {
  clinician: "Clinician only",
  reception_and_clinician: "Reception and clinician",
};

/** Patient fields a question may save to (all existing columns). Everything else stays in the answers. */
export const PATIENT_FIELD_WHITELIST = ["preferredName", "email", "addressLine", "city", "postalCode"] as const;
export type PatientFieldKey = (typeof PATIENT_FIELD_WHITELIST)[number];
export const PATIENT_FIELD_LABELS: Record<PatientFieldKey, string> = {
  preferredName: "Preferred name",
  email: "Email",
  addressLine: "Home address",
  city: "City",
  postalCode: "Postal code",
};

export type SaveTo = { kind: "answers" } | { kind: "patient"; field: PatientFieldKey };

export type ShowIf =
  | { kind: "under_18" }
  | { kind: "payment_medical_aid" }
  | { kind: "sex"; value: "female" | "male" | "other" }
  | { kind: "answer"; questionId: string; equals: string };

export interface Question {
  id: string;
  label: string;
  help: string;
  type: QuestionType;
  options: string[];
  required: boolean;
  showIf: ShowIf | null;
  saveTo: SaveTo;
  visibility: AnswerVisibility;
  /** agree_document only: the clinic document the patient agrees to. */
  documentKey?: string;
}

export type AnswerValue = string | string[] | number | boolean;

export const LIMITS = {
  questionsPerBlock: 30,
  options: 12,
  label: 160,
  help: 200,
  option: 60,
  shortText: 200,
  longText: 2000,
  title: 80,
  description: 300,
} as const;

const ID_RE = /^[a-z][a-z0-9_]{1,39}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEXES = ["female", "male", "other"] as const;

/** A fresh, unique-enough question id. */
export function newQuestionId(): string {
  return `q_${Math.random().toString(36).slice(2, 10)}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cleanText = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

export type QuestionsParse = { ok: true; questions: Question[] } | { ok: false; error: string };

/** Validates and normalises a question list from the editor. Rejects instead of silently dropping. */
export function parseQuestions(raw: unknown): QuestionsParse {
  if (!Array.isArray(raw)) return { ok: false, error: "Questions must be a list." };
  if (raw.length > LIMITS.questionsPerBlock) {
    return { ok: false, error: `A block can have at most ${LIMITS.questionsPerBlock} questions.` };
  }
  const questions: Question[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isObj(item)) return { ok: false, error: "A question is malformed." };
    const id = typeof item.id === "string" ? item.id : "";
    if (!ID_RE.test(id) || seen.has(id)) return { ok: false, error: "Each question needs its own id." };
    const label = cleanText(item.label, LIMITS.label);
    if (!label) return { ok: false, error: "Every question needs some wording." };
    const type = item.type as QuestionType;
    if (!QUESTION_TYPES.includes(type)) return { ok: false, error: `"${label}": choose an answer type.` };

    let options: string[] = [];
    if (type === "pick_one" || type === "pick_many") {
      options = (Array.isArray(item.options) ? item.options : [])
        .map((o) => cleanText(o, LIMITS.option))
        .filter((o, i, arr) => o && arr.indexOf(o) === i)
        .slice(0, LIMITS.options);
      if (options.length < 2) return { ok: false, error: `"${label}": add at least two options.` };
    }

    const visibility = item.visibility as AnswerVisibility;
    if (!ANSWER_VISIBILITIES.includes(visibility)) return { ok: false, error: `"${label}": choose who sees the answer.` };

    let saveTo: SaveTo = { kind: "answers" };
    if (isObj(item.saveTo) && item.saveTo.kind === "patient") {
      const field = item.saveTo.field as PatientFieldKey;
      if (!PATIENT_FIELD_WHITELIST.includes(field)) return { ok: false, error: `"${label}": that patient field can't be filled from a question.` };
      if (type !== "short_text") return { ok: false, error: `"${label}": only short-text answers can be saved to the patient record.` };
      // Reception can read the patient record, so a clinician-only answer must never be copied there.
      if (visibility !== "reception_and_clinician") {
        return { ok: false, error: `"${label}": answers saved to the patient record are visible to reception.` };
      }
      saveTo = { kind: "patient", field };
    }

    let showIf: ShowIf | null = null;
    if (isObj(item.showIf)) {
      const k = item.showIf.kind;
      if (k === "under_18" || k === "payment_medical_aid") showIf = { kind: k };
      else if (k === "sex" && SEXES.includes(item.showIf.value as (typeof SEXES)[number])) {
        showIf = { kind: "sex", value: item.showIf.value as (typeof SEXES)[number] };
      } else if (k === "answer") {
        const questionId = typeof item.showIf.questionId === "string" ? item.showIf.questionId : "";
        const equals = cleanText(item.showIf.equals, LIMITS.option);
        // The rule may only look back at an earlier question in the same block.
        if (!seen.has(questionId) || !equals) return { ok: false, error: `"${label}": the "show only if" rule must use an earlier question.` };
        showIf = { kind: "answer", questionId, equals };
      } else {
        return { ok: false, error: `"${label}": that "show only if" rule is not valid.` };
      }
    }

    const question: Question = {
      id,
      label,
      help: cleanText(item.help, LIMITS.help),
      type,
      options,
      required: item.required === true,
      showIf,
      saveTo,
      visibility,
    };
    if (type === "agree_document") {
      const documentKey = typeof item.documentKey === "string" ? item.documentKey : "";
      if (!/^[a-z][a-z0-9_]{1,59}$/.test(documentKey)) return { ok: false, error: `"${label}": choose the document to agree to.` };
      question.documentKey = documentKey;
    }
    seen.add(id);
    questions.push(question);
  }
  return { ok: true, questions };
}

/** What the visible patient looks like to a "show only if" rule. */
export interface RuleContext {
  isMinor: boolean;
  paymentType: "cash" | "medical_aid" | null;
  sex: string | null;
}

function answerEquals(value: AnswerValue | undefined, equals: string): boolean {
  if (value === undefined) return false;
  if (Array.isArray(value)) return value.includes(equals);
  return String(value) === equals;
}

export function ruleApplies(rule: ShowIf | null, ctx: RuleContext, answers: Record<string, AnswerValue>): boolean {
  if (!rule) return true;
  switch (rule.kind) {
    case "under_18":
      return ctx.isMinor;
    case "payment_medical_aid":
      return ctx.paymentType === "medical_aid";
    case "sex":
      return ctx.sex === rule.value;
    case "answer":
      return answerEquals(answers[rule.questionId], rule.equals);
  }
}

/** Questions of one block the patient should currently see, in order. A hidden question's answer does not count. */
export function visibleQuestions(
  questions: readonly Question[],
  ctx: RuleContext,
  answers: Record<string, AnswerValue | undefined>,
): Question[] {
  const live: Record<string, AnswerValue> = {};
  const out: Question[] = [];
  for (const q of questions) {
    if (!ruleApplies(q.showIf, ctx, live)) continue;
    out.push(q);
    const a = answers[q.id];
    if (a !== undefined) live[q.id] = a;
  }
  return out;
}

export function isEmptyAnswer(v: unknown): boolean {
  return v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
}

function realDate(value: string): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && y >= 1900 && y <= 2100;
}

/** Normalises one answer. Returns undefined for empty, null for invalid. */
export function normaliseAnswer(q: Question, raw: unknown): AnswerValue | undefined | null {
  if (isEmptyAnswer(raw)) return undefined;
  switch (q.type) {
    case "short_text":
      return typeof raw === "string" && raw.trim().length <= LIMITS.shortText ? raw.trim() : null;
    case "long_text":
      return typeof raw === "string" && raw.trim().length <= LIMITS.longText ? raw.trim() : null;
    case "pick_one":
      return typeof raw === "string" && q.options.includes(raw) ? raw : null;
    case "pick_many": {
      if (!Array.isArray(raw)) return null;
      const picked = raw.filter((x): x is string => typeof x === "string");
      if (picked.length !== raw.length || picked.some((p) => !q.options.includes(p))) return null;
      return picked.filter((p, i) => picked.indexOf(p) === i);
    }
    case "yes_no":
      return raw === "yes" || raw === "no" ? raw : null;
    case "date":
      return typeof raw === "string" && realDate(raw) ? raw : null;
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      return Number.isFinite(n) && Math.abs(n) <= 1e9 ? n : null;
    }
    case "agree_document":
      return raw === true ? true : null;
  }
}

/** One stored answer with the wording that was on screen when it was given. */
export interface ValidAnswer {
  blockId: string;
  blockTitle: string;
  question: Question;
  value: AnswerValue;
}

export interface BlockForAnswers {
  id: string;
  title: string;
  questions: readonly Question[];
}

export type BlockAnswersResult =
  | { ok: true; answers: ValidAnswer[] }
  | { ok: false; field: string; error: string };

/**
 * Validates the answers for a list of blocks. `raw` is `{ [blockId]: { [questionId]: value } }`.
 * Questions hidden by a rule are ignored (and their answers dropped); required visible ones must be answered.
 */
export function validateBlockAnswers(
  blocks: readonly BlockForAnswers[],
  raw: unknown,
  ctx: RuleContext,
): BlockAnswersResult {
  const byBlock = isObj(raw) ? raw : {};
  const answers: ValidAnswer[] = [];
  for (const block of blocks) {
    const given = isObj(byBlock[block.id]) ? (byBlock[block.id] as Record<string, unknown>) : {};
    const asked = visibleQuestions(block.questions, ctx, normalisedSoFar(block.questions, given));
    for (const q of asked) {
      const value = normaliseAnswer(q, given[q.id]);
      if (value === null) return { ok: false, field: `q:${q.id}`, error: `Check your answer to "${q.label}".` };
      if (value === undefined) {
        if (q.required) return { ok: false, field: `q:${q.id}`, error: `Please answer "${q.label}".` };
        continue;
      }
      answers.push({ blockId: block.id, blockTitle: block.title, question: q, value });
    }
  }
  return { ok: true, answers };
}

/** Answers normalised without failing: used only to evaluate "show only if" rules. */
function normalisedSoFar(questions: readonly Question[], given: Record<string, unknown>): Record<string, AnswerValue | undefined> {
  const out: Record<string, AnswerValue | undefined> = {};
  for (const q of questions) {
    const v = normaliseAnswer(q, given[q.id]);
    if (v !== null && v !== undefined) out[q.id] = v;
  }
  return out;
}

/** Splits valid answers by who may read them, in the shape stored in checkin_answers.answers. */
export function splitAnswersByVisibility(answers: readonly ValidAnswer[]): Partial<Record<AnswerVisibility, Record<string, Json>>> {
  const out: Partial<Record<AnswerVisibility, Record<string, Json>>> = {};
  for (const a of answers) {
    if (a.question.type === "agree_document") continue; // recorded as a signed consent instead
    const bucket = (out[a.question.visibility] ??= {});
    bucket[a.question.id] = { block: a.blockTitle, label: a.question.label, value: a.value };
  }
  return out;
}
