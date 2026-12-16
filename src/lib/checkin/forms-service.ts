/**
 * Loading, saving and publishing check-in forms against the repository. Shared
 * by the admin routes, the public check-in and the sandbox.
 */

import { randomUUID } from "node:crypto";
import type { MokaRepository } from "../repo/types";
import type { CheckinFormRow, CheckinPracticeBlockRow, ClinicDocumentRow, Json, PracticeType } from "../supabase/types";
import { MOKA_BLOCKS, pendingMokaUpdates, type MokaBlockUpdate } from "./blocks";
import { CONSENT_DOCUMENTS } from "./content";
import { BUILTIN_DOCUMENTS, latestDocuments } from "./documents";
import {
  buildPublishedForm,
  countDraftChanges,
  DEFAULT_DEFINITION,
  parseDefinition,
  parsePublishedForm,
  questionsOf,
  selectCheckInForms,
  STANDARD_FORM_NAMES,
  type CheckInForms,
  type FormDefinition,
  type PublishedForm,
} from "./form";
import { PRACTICE_PRESETS, presetDefinition } from "./presets";
import type { Question } from "./questions";

/** What the public check-in needs: the published forms, or the GP default. */
export async function loadCheckInForms(repo: MokaRepository, clinicId: string): Promise<CheckInForms> {
  const rows = await repo.listCheckinForms(clinicId);
  const published: Record<string, PublishedForm> = {};
  for (const row of rows) {
    const form = parsePublishedForm(row.published_json);
    if (form && row.published_version > 0) published[row.key] = { ...form, version: row.published_version, isDefault: false };
  }
  return selectCheckInForms(published);
}

// ---- The editor's view of a clinic ----------------------------------------------------

export interface EditorForm {
  key: string;
  name: string;
  practiceType: PracticeType | null;
  publishedVersion: number;
  publishedAt: string | null;
  draft: FormDefinition;
  /** What patients see now (null until the first Publish). The editor compares the draft with it. */
  published: PublishedForm | null;
  /** Blocks Moka has updated since the practice last reviewed them. */
  pendingUpdates: MokaBlockUpdate[];
  /** Differences between the draft and what is live (0 when never published). */
  changes: number;
}

export interface EditorBlock {
  id: string;
  title: string;
  description: string | null;
  questions: Question[];
  updatedAt: string;
}

export interface EditorDocument {
  key: string;
  title: string;
  body: string;
  version: number;
  requiresSignature: boolean;
  shareWithAssistant: boolean;
  /** True when this is Moka's placeholder, not yet written by the practice. */
  builtin: boolean;
}

export interface EditorState {
  forms: EditorForm[];
  blocks: EditorBlock[];
  documents: EditorDocument[];
  moka: Array<{ id: string; title: string; detail: string; locked: boolean; lockedReason: string | null; version: number }>;
}

function draftOf(row: CheckinFormRow, practiceIds: ReadonlySet<string>): FormDefinition {
  const parsed = parseDefinition(row.draft_json, practiceIds);
  if (parsed.ok) return parsed.definition;
  // A block that no longer exists is dropped rather than breaking the whole editor.
  const raw = row.draft_json as { blocks?: Array<{ source?: string; blockId?: string }>; documents?: unknown };
  const kept = {
    ...raw,
    blocks: (raw.blocks ?? []).filter((b) => b.source !== "practice" || (b.blockId && practiceIds.has(b.blockId))),
  };
  const retry = parseDefinition(kept as Json, practiceIds);
  return retry.ok ? retry.definition : DEFAULT_DEFINITION;
}

export async function loadEditorState(repo: MokaRepository, clinicId: string): Promise<EditorState> {
  const [formRows, blockRows, docRows] = await Promise.all([
    repo.listCheckinForms(clinicId),
    repo.listPracticeBlocks(clinicId),
    repo.listClinicDocuments(clinicId),
  ]);
  const practiceIds = new Set(blockRows.map((b) => b.id));
  const ctx = { practiceBlocks: blockRows, documents: docRows };
  const forms: EditorForm[] = formRows.map((row) => {
    const draft = draftOf(row, practiceIds);
    const live = row.published_version > 0 ? parsePublishedForm(row.published_json) : null;
    return {
      key: row.key,
      name: row.name,
      practiceType: row.practice_type,
      publishedVersion: row.published_version,
      publishedAt: row.published_at,
      draft,
      published: live,
      pendingUpdates: pendingMokaUpdates(draft.blocks),
      changes: countDraftChanges(draft, live, ctx),
    };
  });
  const own = latestDocuments(docRows);
  const documents: EditorDocument[] = [
    ...own.map((d) => ({
      key: d.key,
      title: d.title,
      body: d.body,
      version: d.version,
      requiresSignature: d.requires_signature,
      shareWithAssistant: d.share_with_assistant,
      builtin: false,
    })),
    ...BUILTIN_DOCUMENTS.filter((b) => !own.some((d) => d.key === b.key)).map((b) => {
      const full = resolveBuiltin(b.key);
      return { key: b.key, title: b.title, body: full, version: 0, requiresSignature: true, shareWithAssistant: false, builtin: true };
    }),
  ];
  return {
    forms,
    blocks: blockRows.map(toEditorBlock),
    documents,
    moka: Object.values(MOKA_BLOCKS).map((b) => ({
      id: b.id,
      title: b.title,
      detail: b.detail,
      locked: b.locked,
      lockedReason: b.lockedReason ?? null,
      version: b.version,
    })),
  };
}

function resolveBuiltin(key: string): string {
  return BUILTIN_BODY[key] ?? "";
}
const BUILTIN_BODY: Record<string, string> = Object.fromEntries(CONSENT_DOCUMENTS.map((d) => [d.key, d.body]));

export function toEditorBlock(row: CheckinPracticeBlockRow): EditorBlock {
  return { id: row.id, title: row.title, description: row.description, questions: questionsOf(row), updatedAt: row.updated_at };
}

// ---- Publish ---------------------------------------------------------------------------

export type PublishOutcome =
  | { ok: true; form: CheckinFormRow }
  | { ok: false; status: 404 | 422; errors: string[] };

export async function publishForm(repo: MokaRepository, clinicId: string, key: string): Promise<PublishOutcome> {
  const [rows, blocks, docs] = await Promise.all([
    repo.listCheckinForms(clinicId),
    repo.listPracticeBlocks(clinicId),
    repo.listClinicDocuments(clinicId),
  ]);
  const row = rows.find((f) => f.key === key);
  if (!row) return { ok: false, status: 404, errors: ["Form not found."] };
  const draft = parseDefinition(row.draft_json, new Set(blocks.map((b) => b.id)));
  if (!draft.ok) return { ok: false, status: 422, errors: [draft.error] };
  const built = buildPublishedForm(
    { key, name: row.name, version: row.published_version + 1 },
    draft.definition,
    { practiceBlocks: blocks, documents: docs },
  );
  if (!built.ok) return { ok: false, status: 422, errors: built.errors };
  const published = await repo.publishCheckinForm(clinicId, { key, snapshot: built.form as unknown as Json });
  if (!published) return { ok: false, status: 404, errors: ["Form not found."] };
  return { ok: true, form: published };
}

// ---- Presets -----------------------------------------------------------------------------

/**
 * Fills in the first-visit draft from a practice-type preset. Blocks and
 * documents the practice already has (same title or key) are reused, never
 * overwritten, so choosing a preset again cannot destroy the practice's edits.
 */
export async function applyPreset(repo: MokaRepository, clinicId: string, type: PracticeType): Promise<CheckinFormRow> {
  const preset = PRACTICE_PRESETS[type];
  const existingBlocks = await repo.listPracticeBlocks(clinicId);
  const blockIds: Record<string, string> = {};
  for (const t of preset.blocks) {
    const found = existingBlocks.find((b) => b.title.toLowerCase() === t.title.toLowerCase());
    const block =
      found ??
      (await repo.createPracticeBlock(clinicId, {
        id: randomUUID(),
        title: t.title,
        description: t.description,
        questions: t.questions as unknown as Json,
      }));
    blockIds[t.ref] = block.id;
  }
  const existingDocs = latestDocuments(await repo.listClinicDocuments(clinicId));
  for (const d of preset.documents) {
    if (existingDocs.some((e) => e.key === d.key)) continue;
    await repo.saveClinicDocument(clinicId, {
      key: d.key,
      title: d.title,
      body: d.body,
      requiresSignature: d.requiresSignature,
      shareWithAssistant: d.shareWithAssistant,
    });
  }
  return repo.saveCheckinFormDraft(clinicId, {
    key: "first_visit",
    name: STANDARD_FORM_NAMES.first_visit,
    practiceType: type,
    draft: presetDefinition(preset, blockIds) as unknown as Json,
  });
}

export type { ClinicDocumentRow };
