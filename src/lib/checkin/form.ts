/**
 * A practice's check-in form: the editable definition (draft), the immutable
 * published snapshot the public check-in reads, and the maths in between.
 *
 * The snapshot carries the practice blocks and the document texts as they were
 * at Publish, so editing a block or a document never changes a live form until
 * the practice publishes again.
 */

import type { CheckinPracticeBlockRow, ClinicDocumentRow, Json } from "../supabase/types";
import { isMokaBlockId, MOKA_BLOCK_IDS, MOKA_BLOCKS, type MokaBlockId } from "./blocks";
import { CONSENT_DOCUMENTS } from "./content";
import { PRIVACY_DOCUMENT_KEY, resolveDocument, type ResolvedDocument } from "./documents";
import { LIMITS, parseQuestions, type Question } from "./questions";

export type AskWhen = "first_visit" | "every_visit";
export const FORM_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const STANDARD_FORM_KEYS = ["first_visit", "returning", "child"] as const;
export const STANDARD_FORM_NAMES: Record<string, string> = {
  first_visit: "First visit",
  returning: "Returning patient",
  child: "Child (under 18)",
};

export interface FormBlockEntry {
  /** A Moka block id, or the id of a checkin_practice_blocks row. */
  blockId: string;
  source: "moka" | "practice";
  enabled: boolean;
  when: AskWhen;
  /** Moka blocks: the registry version the practice last reviewed. */
  acknowledgedVersion?: number;
}

export interface FormDocumentEntry {
  key: string;
  enabled: boolean;
  required: boolean;
}

export interface FormDefinition {
  blocks: FormBlockEntry[];
  documents: FormDocumentEntry[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Moka blocks pinned to the start and end of every form. */
const PINNED_FIRST: MokaBlockId = "identity";
const PINNED_LAST: MokaBlockId = "privacy";

export type DefinitionParse = { ok: true; definition: FormDefinition } | { ok: false; error: string };

/**
 * Validates a definition from the editor and repairs the parts that may never
 * change: locked blocks stay on, "Who you are" first, the privacy notice last.
 * `practiceBlockIds` are the ids that exist for this clinic.
 */
export function parseDefinition(raw: unknown, practiceBlockIds: ReadonlySet<string>): DefinitionParse {
  if (!isObj(raw) || !Array.isArray(raw.blocks)) return { ok: false, error: "The form is malformed." };
  if (raw.blocks.length > 60) return { ok: false, error: "That form has too many blocks." };
  const blocks: FormBlockEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.blocks) {
    if (!isObj(item) || typeof item.blockId !== "string") return { ok: false, error: "A block in the form is malformed." };
    if (seen.has(item.blockId)) return { ok: false, error: "A block appears twice in the form." };
    seen.add(item.blockId);
    const when: AskWhen = item.when === "every_visit" ? "every_visit" : "first_visit";
    if (item.source === "moka") {
      if (!isMokaBlockId(item.blockId)) return { ok: false, error: "Unknown Moka block." };
      const reg = MOKA_BLOCKS[item.blockId];
      const ack = typeof item.acknowledgedVersion === "number" ? Math.min(reg.version, Math.max(1, Math.floor(item.acknowledgedVersion))) : reg.version;
      blocks.push({
        blockId: item.blockId,
        source: "moka",
        enabled: reg.locked ? true : item.enabled !== false,
        when: "first_visit",
        acknowledgedVersion: ack,
      });
    } else if (item.source === "practice") {
      if (!practiceBlockIds.has(item.blockId)) return { ok: false, error: "A block in the form no longer exists." };
      blocks.push({ blockId: item.blockId, source: "practice", enabled: item.enabled !== false, when });
    } else {
      return { ok: false, error: "A block in the form is malformed." };
    }
  }
  for (const id of MOKA_BLOCK_IDS) {
    if (!seen.has(id) && MOKA_BLOCKS[id].locked) {
      blocks.push({ blockId: id, source: "moka", enabled: true, when: "first_visit", acknowledgedVersion: MOKA_BLOCKS[id].version });
    }
  }
  // Pin "Who you are" first and the privacy notice last.
  const rank = (b: FormBlockEntry) => (b.blockId === PINNED_FIRST ? 0 : b.blockId === PINNED_LAST ? 2 : 1);
  const ordered = blocks.map((b, i) => ({ b, i })).sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i).map((x) => x.b);

  const documents: FormDocumentEntry[] = [];
  const docSeen = new Set<string>();
  for (const item of Array.isArray(raw.documents) ? raw.documents : []) {
    if (!isObj(item) || typeof item.key !== "string" || !/^[a-z][a-z0-9_]{1,59}$/.test(item.key) || docSeen.has(item.key)) {
      return { ok: false, error: "A document in the form is malformed." };
    }
    docSeen.add(item.key);
    const isPrivacy = item.key === PRIVACY_DOCUMENT_KEY;
    documents.push({ key: item.key, enabled: isPrivacy ? true : item.enabled !== false, required: isPrivacy ? true : item.required !== false });
  }
  if (!docSeen.has(PRIVACY_DOCUMENT_KEY)) documents.unshift({ key: PRIVACY_DOCUMENT_KEY, enabled: true, required: true });
  return { ok: true, definition: { blocks: ordered, documents } };
}

// ---- Reordering ---------------------------------------------------------------------

/** The slice of a definition that can be reordered: "Who you are" stays first and the privacy notice last. */
function movableRange(blocks: readonly FormBlockEntry[]): [number, number] {
  const lo = blocks[0]?.blockId === PINNED_FIRST ? 1 : 0;
  const hi = blocks[blocks.length - 1]?.blockId === PINNED_LAST ? blocks.length - 2 : blocks.length - 1;
  return [lo, hi];
}

export function canMoveBlock(blocks: readonly FormBlockEntry[], index: number, delta: -1 | 1): boolean {
  const [lo, hi] = movableRange(blocks);
  const to = index + delta;
  return index >= lo && index <= hi && to >= lo && to <= hi;
}

/** Moves a block one place up or down. Returns the same list when the move is not allowed. */
export function moveBlock(blocks: readonly FormBlockEntry[], index: number, delta: -1 | 1): FormBlockEntry[] {
  if (!canMoveBlock(blocks, index, delta)) return [...blocks];
  const next = [...blocks];
  const [item] = next.splice(index, 1);
  next.splice(index + delta, 0, item!);
  return next;
}

/** Moves a block to another position (drag and drop), within the movable range. */
export function moveBlockTo(blocks: readonly FormBlockEntry[], from: number, to: number): FormBlockEntry[] {
  const [lo, hi] = movableRange(blocks);
  if (from < lo || from > hi || to < lo || to > hi || from === to) return [...blocks];
  const next = [...blocks];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

// ---- The published snapshot -----------------------------------------------------

export interface PublishedPracticeBlock {
  id: string;
  title: string;
  description: string | null;
  questions: Question[];
}

export type PublishedStep =
  | { kind: "moka"; id: MokaBlockId; when: AskWhen }
  | { kind: "practice"; block: PublishedPracticeBlock; when: AskWhen };

export interface PublishedDocument {
  key: string;
  title: string;
  body: string;
  version: string;
  requiresSignature: boolean;
}

export interface PublishedForm {
  key: string;
  name: string;
  /** 0 = the built-in default (nothing published yet). */
  version: number;
  isDefault: boolean;
  /** Enabled blocks in order. */
  steps: PublishedStep[];
  /** Every document the form refers to, with its text at Publish. */
  documents: PublishedDocument[];
  /** The sign step: which documents, and whether each must be agreed to. */
  sign: Array<{ key: string; required: boolean }>;
  /** The editable definition at Publish, for "N changes" and for the editor's diff. */
  definition: FormDefinition;
}

export interface SnapshotContext {
  practiceBlocks: readonly CheckinPracticeBlockRow[];
  documents: readonly ClinicDocumentRow[];
}

export type SnapshotResult = { ok: true; form: PublishedForm } | { ok: false; errors: string[] };

function toPublishedDoc(d: ResolvedDocument): PublishedDocument {
  return { key: d.key, title: d.title, body: d.body, version: d.version, requiresSignature: d.requiresSignature };
}

export function questionsOf(row: CheckinPracticeBlockRow): Question[] {
  const parsed = parseQuestions(row.questions);
  return parsed.ok ? parsed.questions : [];
}

/** Resolves a draft against the clinic's blocks and documents. Fails with plain reasons if something it needs is gone. */
export function buildPublishedForm(
  meta: { key: string; name: string; version: number },
  definition: FormDefinition,
  ctx: SnapshotContext,
): SnapshotResult {
  const errors: string[] = [];
  const steps: PublishedStep[] = [];
  const docKeys = new Set<string>();
  const sign: PublishedForm["sign"] = [];

  for (const entry of definition.documents) {
    if (!entry.enabled) continue;
    docKeys.add(entry.key);
    sign.push({ key: entry.key, required: entry.required });
  }

  for (const entry of definition.blocks) {
    if (!entry.enabled) continue;
    if (entry.source === "moka") {
      if (!isMokaBlockId(entry.blockId)) continue;
      steps.push({ kind: "moka", id: entry.blockId, when: entry.when });
      continue;
    }
    const row = ctx.practiceBlocks.find((b) => b.id === entry.blockId);
    if (!row) {
      errors.push("A block in this form was deleted. Remove it from the form first.");
      continue;
    }
    const questions = questionsOf(row);
    if (questions.length === 0) {
      errors.push(`"${row.title}" has no questions yet. Add one, or switch the block off.`);
      continue;
    }
    for (const q of questions) if (q.type === "agree_document" && q.documentKey) docKeys.add(q.documentKey);
    steps.push({
      kind: "practice",
      when: entry.when,
      block: { id: row.id, title: row.title, description: row.description, questions },
    });
  }

  const documents: PublishedDocument[] = [];
  for (const key of docKeys) {
    const doc = resolveDocument(key, ctx.documents);
    if (!doc) errors.push("A document in this form no longer exists. Remove it, or write it again.");
    else documents.push(toPublishedDoc(doc));
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    form: { key: meta.key, name: meta.name, version: meta.version, isDefault: false, steps, documents, sign, definition },
  };
}

export function parsePublishedForm(raw: Json | null | undefined): PublishedForm | null {
  if (!isObj(raw) || !Array.isArray(raw.steps) || !Array.isArray(raw.documents) || !Array.isArray(raw.sign) || !isObj(raw.definition)) return null;
  return raw as unknown as PublishedForm;
}

// ---- The built-in default (what every clinic gets with nothing published) -----------

export const DEFAULT_DEFINITION: FormDefinition = {
  blocks: MOKA_BLOCK_IDS.map((id) => ({
    blockId: id,
    source: "moka" as const,
    enabled: true,
    when: "first_visit" as const,
    acknowledgedVersion: MOKA_BLOCKS[id].version,
  })),
  documents: CONSENT_DOCUMENTS.map((d) => ({ key: d.key as string, enabled: true, required: d.required })),
};

/** The GP check-in as it was before the form builder: used when a clinic has not published a form. */
export function defaultPublishedForm(key = "first_visit"): PublishedForm {
  const built = buildPublishedForm({ key, name: STANDARD_FORM_NAMES[key] ?? key, version: 0 }, DEFAULT_DEFINITION, {
    practiceBlocks: [],
    documents: [],
  });
  if (!built.ok) throw new Error("The default check-in form is broken");
  return { ...built.form, isDefault: true };
}

// ---- Which form each check-in mode uses -------------------------------------------

export interface CheckInForms {
  first: PublishedForm;
  child: PublishedForm;
  returning: PublishedForm;
}

export type CheckInMode = "first" | "child" | "returning";

/**
 * first -> first_visit. child -> child, else first_visit. returning -> returning,
 * else first_visit limited to the practice blocks marked "every visit".
 * With nothing published, every mode uses the default GP form.
 */
export function selectCheckInForms(published: Readonly<Record<string, PublishedForm | undefined>>): CheckInForms {
  const first = published.first_visit ?? defaultPublishedForm();
  const child = published.child ?? first;
  let returning: PublishedForm;
  if (published.returning) {
    returning = published.returning;
  } else {
    returning = { ...first, steps: first.steps.filter((s) => s.kind === "moka" || s.when === "every_visit") };
  }
  return { first, child, returning };
}

export function formForMode(forms: CheckInForms, mode: CheckInMode): PublishedForm {
  return mode === "child" ? forms.child : mode === "returning" ? forms.returning : forms.first;
}

export function mokaEnabled(form: PublishedForm, id: MokaBlockId): boolean {
  return form.steps.some((s) => s.kind === "moka" && s.id === id);
}

export function practiceSteps(form: PublishedForm): Array<Extract<PublishedStep, { kind: "practice" }>> {
  return form.steps.filter((s): s is Extract<PublishedStep, { kind: "practice" }> => s.kind === "practice");
}

export function documentOf(form: PublishedForm, key: string): PublishedDocument | undefined {
  return form.documents.find((d) => d.key === key);
}

// ---- Draft changes ------------------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * How many things differ between the draft and what is live. Counts blocks
 * added, removed, switched, re-timed or re-acknowledged, a changed order,
 * documents added, removed or switched, and practice blocks or documents whose
 * content changed since Publish.
 */
export function countDraftChanges(draft: FormDefinition, published: PublishedForm | null, ctx: SnapshotContext): number {
  if (!published) return 0;
  let n = 0;
  const live = published.definition;
  const liveBlocks = new Map(live.blocks.map((b) => [b.blockId, b]));
  const draftIds = new Set(draft.blocks.map((b) => b.blockId));
  for (const b of draft.blocks) {
    const was = liveBlocks.get(b.blockId);
    if (!was) n++;
    else if (was.enabled !== b.enabled || was.when !== b.when || (was.acknowledgedVersion ?? 1) !== (b.acknowledgedVersion ?? 1)) n++;
  }
  for (const b of live.blocks) if (!draftIds.has(b.blockId)) n++;
  const orderOf = (blocks: FormBlockEntry[], ids: Set<string>) => blocks.filter((b) => ids.has(b.blockId)).map((b) => b.blockId);
  const common = new Set([...draftIds].filter((id) => liveBlocks.has(id)));
  if (!same(orderOf(draft.blocks, common), orderOf(live.blocks, common))) n++;

  const liveDocs = new Map(live.documents.map((d) => [d.key, d]));
  const draftDocKeys = new Set(draft.documents.map((d) => d.key));
  for (const d of draft.documents) {
    const was = liveDocs.get(d.key);
    if (!was || was.enabled !== d.enabled || was.required !== d.required) n++;
  }
  for (const d of live.documents) if (!draftDocKeys.has(d.key)) n++;

  // Content that changed since Publish (these only go live on the next Publish).
  for (const step of practiceSteps(published)) {
    if (!draftIds.has(step.block.id)) continue;
    const row = ctx.practiceBlocks.find((b) => b.id === step.block.id);
    if (!row || row.title !== step.block.title || !same(questionsOf(row), step.block.questions) || (row.description ?? null) !== (step.block.description ?? null)) n++;
  }
  for (const doc of published.documents) {
    const now = resolveDocument(doc.key, ctx.documents);
    if (now && now.version !== doc.version) n++;
  }
  return n;
}

export function validateFormName(raw: unknown): string | null {
  const name = typeof raw === "string" ? raw.trim() : "";
  return name && name.length <= 80 ? name : null;
}

export { LIMITS as QUESTION_LIMITS };
