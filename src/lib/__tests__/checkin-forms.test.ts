/**
 * The check-in form builder's pure logic: questions, rules, the Moka block
 * registry, presets, the published snapshot and the draft change count.
 */

import { describe, expect, it } from "vitest";
import { MOKA_BLOCKS, pendingMokaUpdates } from "@/lib/checkin/blocks";
import { latestDocuments, planDocumentSave, resolveDocument } from "@/lib/checkin/documents";
import {
  buildPublishedForm,
  canMoveBlock,
  countDraftChanges,
  defaultPublishedForm,
  moveBlock,
  parseDefinition,
  selectCheckInForms,
  type FormDefinition,
} from "@/lib/checkin/form";
import { PRACTICE_PRESETS, PRACTICE_TYPES, presetDefinition } from "@/lib/checkin/presets";
import {
  parseQuestions,
  splitAnswersByVisibility,
  validateBlockAnswers,
  visibleQuestions,
  type Question,
  type RuleContext,
} from "@/lib/checkin/questions";
import { validateFirstVisit } from "@/lib/checkin/validate";
import type { CheckinPracticeBlockRow, ClinicDocumentRow, Json } from "@/lib/supabase/types";

const NOW = "2026-12-01T08:00:00.000Z";
const CTX: RuleContext = { isMinor: false, paymentType: "cash", sex: "female" };

const q = (over: Partial<Question> & Pick<Question, "id" | "label" | "type">): Question => ({
  help: "",
  options: [],
  required: false,
  showIf: null,
  saveTo: { kind: "answers" },
  visibility: "clinician",
  ...over,
});

function blockRow(id: string, title: string, questions: Question[]): CheckinPracticeBlockRow {
  return { id, clinic_id: "c1", title, description: null, questions: questions as unknown as Json, created_at: NOW, updated_at: NOW };
}
function docRow(over: Partial<ClinicDocumentRow> & Pick<ClinicDocumentRow, "key" | "version">): ClinicDocumentRow {
  return {
    id: `${over.key}-${over.version}`,
    clinic_id: "c1",
    title: "Doc",
    body: "Body",
    requires_signature: true,
    share_with_assistant: false,
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  };
}

describe("parseQuestions", () => {
  const base = { id: "q_one", label: "Occupation", type: "short_text", visibility: "clinician" };

  it("accepts every answer type and normalises the shape", () => {
    const r = parseQuestions([
      base,
      { id: "q_two", label: "Pick", type: "pick_one", options: ["A", "B", "A"], visibility: "clinician" },
      { id: "q_three", label: "Agree", type: "agree_document", documentKey: "session_fees", visibility: "clinician" },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.questions[1]!.options).toEqual(["A", "B"]);
      expect(r.questions[0]).toMatchObject({ help: "", required: false, showIf: null, saveTo: { kind: "answers" } });
    }
  });

  it("rejects pick questions with fewer than two options, and unknown types", () => {
    expect(parseQuestions([{ ...base, type: "pick_one", options: ["Only"] }]).ok).toBe(false);
    expect(parseQuestions([{ ...base, type: "essay" }]).ok).toBe(false);
  });

  it("only lets a short-text answer save to a whitelisted patient field, and only if reception may read it", () => {
    const patient = { kind: "patient", field: "city" };
    expect(parseQuestions([{ ...base, saveTo: patient, visibility: "reception_and_clinician" }]).ok).toBe(true);
    // A clinician-only answer must never be copied somewhere reception can read.
    expect(parseQuestions([{ ...base, saveTo: patient, visibility: "clinician" }]).ok).toBe(false);
    expect(parseQuestions([{ ...base, saveTo: { kind: "patient", field: "id_number" }, visibility: "reception_and_clinician" }]).ok).toBe(false);
    expect(parseQuestions([{ ...base, type: "long_text", saveTo: patient, visibility: "reception_and_clinician" }]).ok).toBe(false);
  });

  it("only lets a rule look back at an earlier question", () => {
    const later = { id: "q_two", label: "Second", type: "short_text", visibility: "clinician" };
    const rule = { kind: "answer", questionId: "q_one", equals: "x" };
    expect(parseQuestions([base, { ...later, showIf: rule }]).ok).toBe(true);
    expect(parseQuestions([{ ...later, showIf: rule }, base]).ok).toBe(false);
  });
});

describe("show only if", () => {
  const questions: Question[] = [
    q({ id: "a", label: "Seen before?", type: "yes_no" }),
    q({ id: "b", label: "Where?", type: "short_text", showIf: { kind: "answer", questionId: "a", equals: "yes" } }),
    q({ id: "c", label: "School", type: "short_text", showIf: { kind: "under_18" } }),
    q({ id: "d", label: "Medical aid note", type: "short_text", showIf: { kind: "payment_medical_aid" } }),
    q({ id: "e", label: "Pregnant?", type: "yes_no", showIf: { kind: "sex", value: "female" } }),
  ];

  it("applies each kind of rule", () => {
    const ids = (ctx: RuleContext, answers = {}) => visibleQuestions(questions, ctx, answers).map((x) => x.id);
    expect(ids(CTX)).toEqual(["a", "e"]);
    expect(ids(CTX, { a: "yes" })).toEqual(["a", "b", "e"]);
    expect(ids({ isMinor: true, paymentType: "medical_aid", sex: "male" })).toEqual(["a", "c", "d"]);
  });

  it("does not require a hidden question and drops its answer", () => {
    const required = [questions[0]!, { ...questions[1]!, required: true }];
    const hidden = validateBlockAnswers([{ id: "blk", title: "T", questions: required }], { blk: { a: "no", b: "stale" } }, CTX);
    expect(hidden).toMatchObject({ ok: true, answers: [expect.objectContaining({ value: "no" })] });
    if (hidden.ok) expect(hidden.answers).toHaveLength(1);
    const shown = validateBlockAnswers([{ id: "blk", title: "T", questions: required }], { blk: { a: "yes" } }, CTX);
    expect(shown).toMatchObject({ ok: false, field: "q:b" });
  });
});

describe("validateBlockAnswers", () => {
  const block = {
    id: "blk",
    title: "About you",
    questions: [
      q({ id: "n", label: "Children", type: "number" }),
      q({ id: "d", label: "Started on", type: "date" }),
      q({ id: "m", label: "Areas", type: "pick_many", options: ["Neck", "Back"] }),
      q({ id: "p", label: "Referrer", type: "pick_one", options: ["Myself", "My GP"], required: true }),
    ],
  };

  it("checks types, options and required, without echoing the answer", () => {
    expect(validateBlockAnswers([block], { blk: { p: "Someone else" } }, CTX)).toMatchObject({ ok: false, field: "q:p" });
    expect(validateBlockAnswers([block], { blk: {} }, CTX)).toMatchObject({ ok: false, field: "q:p" });
    expect(validateBlockAnswers([block], { blk: { p: "Myself", n: "abc" } }, CTX)).toMatchObject({ ok: false, field: "q:n" });
    expect(validateBlockAnswers([block], { blk: { p: "Myself", d: "2026-02-31" } }, CTX)).toMatchObject({ ok: false, field: "q:d" });
    expect(validateBlockAnswers([block], { blk: { p: "Myself", m: ["Neck", "Knee"] } }, CTX)).toMatchObject({ ok: false, field: "q:m" });
    const bad = validateBlockAnswers([block], { blk: { p: "secret-value" } }, CTX);
    expect(JSON.stringify(bad)).not.toContain("secret-value");
    const ok = validateBlockAnswers([block], { blk: { p: "My GP", n: "2", d: "2026-01-05", m: ["Back"] } }, CTX);
    expect(ok.ok && ok.answers.map((a) => a.value)).toEqual([2, "2026-01-05", ["Back"], "My GP"]);
  });

  it("splits answers by who may read them", () => {
    const mixed = {
      id: "blk",
      title: "Mixed",
      questions: [
        q({ id: "x", label: "Secret", type: "short_text", visibility: "clinician" }),
        q({ id: "y", label: "Desk note", type: "short_text", visibility: "reception_and_clinician" }),
      ],
    };
    const r = validateBlockAnswers([mixed], { blk: { x: "private", y: "public" } }, CTX);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const split = splitAnswersByVisibility(r.answers);
      expect(Object.keys(split.clinician!)).toEqual(["x"]);
      expect(Object.keys(split.reception_and_clinician!)).toEqual(["y"]);
      expect(JSON.stringify(split.reception_and_clinician)).not.toContain("private");
    }
  });
});

describe("Moka block registry", () => {
  it("shows an update until the practice marks it reviewed, and keeps the practice's settings", () => {
    const entries = [
      { blockId: "medical_aid", source: "moka" as const, acknowledgedVersion: 1 },
      { blockId: "contact", source: "moka" as const, acknowledgedVersion: 1 },
    ];
    const updates = pendingMokaUpdates(entries);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ blockId: "medical_aid", currentVersion: MOKA_BLOCKS.medical_aid.version });
    expect(updates[0]!.changes[0]).toMatch(/main member/);
    expect(pendingMokaUpdates([{ ...entries[0]!, acknowledgedVersion: MOKA_BLOCKS.medical_aid.version }])).toEqual([]);
  });
});

describe("parseDefinition: locked and pinned blocks", () => {
  const none = new Set<string>();

  it("keeps Who you are on, first, and the privacy notice on, last", () => {
    const r = parseDefinition(
      {
        blocks: [
          { blockId: "health", source: "moka", enabled: true },
          { blockId: "privacy", source: "moka", enabled: false },
          { blockId: "identity", source: "moka", enabled: false },
        ],
        documents: [{ key: "privacy_popia", enabled: false, required: false }],
      },
      none,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      const ids = r.definition.blocks.map((b) => b.blockId);
      expect(ids[0]).toBe("identity");
      expect(ids[ids.length - 1]).toBe("privacy");
      for (const id of ["identity", "contact", "privacy"]) {
        expect(r.definition.blocks.find((b) => b.blockId === id)).toMatchObject({ enabled: true });
      }
      expect(r.definition.documents.find((d) => d.key === "privacy_popia")).toMatchObject({ enabled: true, required: true });
    }
  });

  it("rejects unknown blocks and blocks that no longer exist", () => {
    expect(parseDefinition({ blocks: [{ blockId: "nope", source: "moka" }], documents: [] }, none).ok).toBe(false);
    expect(parseDefinition({ blocks: [{ blockId: "gone", source: "practice" }], documents: [] }, none).ok).toBe(false);
    expect(parseDefinition({ blocks: [{ blockId: "gone", source: "practice" }], documents: [] }, new Set(["gone"])).ok).toBe(true);
  });

  it("will not move a locked block, or move anything past one", () => {
    const def = presetDefinition(PRACTICE_PRESETS.gp, {});
    expect(canMoveBlock(def.blocks, 0, 1)).toBe(false); // Who you are
    expect(canMoveBlock(def.blocks, def.blocks.length - 1, -1)).toBe(false); // Privacy notice
    expect(canMoveBlock(def.blocks, 1, -1)).toBe(false); // can't go above Who you are
    expect(canMoveBlock(def.blocks, 2, -1)).toBe(true);
    const moved = moveBlock(def.blocks, 2, 1).map((b) => b.blockId);
    expect(moved.slice(0, 4)).toEqual(["identity", "contact", "guardians", "emergency"]);
  });
});

describe("presets", () => {
  it("builds a valid, publishable form for every practice type", () => {
    for (const type of PRACTICE_TYPES) {
      const preset = PRACTICE_PRESETS[type];
      const ids: Record<string, string> = {};
      const rows = preset.blocks.map((b, i) => {
        ids[b.ref] = `00000000-0000-4000-8000-00000000000${i}`;
        return blockRow(ids[b.ref]!, b.title, b.questions);
      });
      const docs = preset.documents.map((d) => docRow({ key: d.key, version: 1, title: d.title, body: d.body }));
      const def = presetDefinition(preset, ids);
      const parsed = parseDefinition(def, new Set(Object.values(ids)));
      expect(parsed.ok, type).toBe(true);
      for (const b of preset.blocks) expect(parseQuestions(b.questions).ok, `${type}/${b.ref}`).toBe(true);
      const built = buildPublishedForm({ key: "first_visit", name: "First visit", version: 1 }, def, { practiceBlocks: rows, documents: docs });
      expect(built.ok, type).toBe(true);
    }
  });

  it("gives the therapist the family, reason and agreement blocks, and no medical health history", () => {
    const t = PRACTICE_PRESETS.therapist;
    expect(t.blocks.map((b) => b.title)).toEqual(["About you & your family", "What brings you here", "Therapy agreement"]);
    const def = presetDefinition(t, { about_you: "a", what_brings_you: "b", therapy_agreement: "c" });
    expect(def.blocks.find((b) => b.blockId === "health")).toMatchObject({ enabled: false });
    expect(def.blocks.map((b) => b.blockId).slice(-2)).toEqual(["c", "privacy"]);
    expect(t.documents.filter((d) => d.shareWithAssistant).map((d) => d.key)).toEqual(["session_fees", "cancellation_policy", "online_sessions"]);
  });
});

describe("published snapshot", () => {
  const agreeBlock = blockRow("blk1", "Agreement", [q({ id: "ag", label: "I agree", type: "agree_document", documentKey: "fees", required: true })]);
  const def: FormDefinition = {
    blocks: [
      { blockId: "identity", source: "moka", enabled: true, when: "first_visit", acknowledgedVersion: 1 },
      { blockId: "blk1", source: "practice", enabled: true, when: "first_visit" },
      { blockId: "privacy", source: "moka", enabled: true, when: "first_visit", acknowledgedVersion: 1 },
    ],
    documents: [{ key: "privacy_popia", enabled: true, required: true }],
  };

  it("fails with plain reasons when a block has no questions or a document is gone", () => {
    const empty = buildPublishedForm({ key: "first_visit", name: "F", version: 1 }, def, { practiceBlocks: [blockRow("blk1", "Empty", [])], documents: [] });
    expect(empty).toMatchObject({ ok: false });
    const noDoc = buildPublishedForm({ key: "first_visit", name: "F", version: 1 }, def, { practiceBlocks: [agreeBlock], documents: [] });
    expect(noDoc.ok).toBe(false);
  });

  it("pins the document text and version at Publish", () => {
    const v1 = docRow({ key: "fees", version: 1, title: "Fees", body: "R500" });
    const built = buildPublishedForm({ key: "first_visit", name: "F", version: 1 }, def, { practiceBlocks: [agreeBlock], documents: [v1] });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.form.documents.find((d) => d.key === "fees")).toMatchObject({ body: "R500", version: "v1" });
    // Editing the document afterwards is a change waiting for the next Publish.
    const v2 = docRow({ key: "fees", version: 2, title: "Fees", body: "R600" });
    expect(countDraftChanges(def, built.form, { practiceBlocks: [agreeBlock], documents: [v1] })).toBe(0);
    expect(countDraftChanges(def, built.form, { practiceBlocks: [agreeBlock], documents: [v1, v2] })).toBe(1);
  });

  it("counts blocks switched, added, reordered and edited since Publish", () => {
    const built = buildPublishedForm({ key: "first_visit", name: "F", version: 1 }, def, {
      practiceBlocks: [agreeBlock],
      documents: [docRow({ key: "fees", version: 1 })],
    });
    if (!built.ok) throw new Error("build failed");
    const ctx = { practiceBlocks: [agreeBlock], documents: [docRow({ key: "fees", version: 1 })] };
    expect(countDraftChanges(def, null, ctx)).toBe(0);
    const off: FormDefinition = { ...def, blocks: def.blocks.map((b) => (b.blockId === "blk1" ? { ...b, enabled: false } : b)) };
    expect(countDraftChanges(off, built.form, ctx)).toBe(1);
    const edited = blockRow("blk1", "Agreement", [q({ id: "ag", label: "I agree to the fees", type: "agree_document", documentKey: "fees" })]);
    expect(countDraftChanges(def, built.form, { ...ctx, practiceBlocks: [edited] })).toBe(1);
  });
});

describe("documents", () => {
  it("a practice document replaces the built-in placeholder and carries a version", () => {
    const builtin = resolveDocument("treatment_consent", []);
    expect(builtin).toMatchObject({ fromPractice: false });
    const custom = resolveDocument("treatment_consent", [docRow({ key: "treatment_consent", version: 3, body: "Our wording" })]);
    expect(custom).toMatchObject({ fromPractice: true, version: "v3", body: "Our wording" });
    expect(resolveDocument("nonexistent", [])).toBeNull();
  });

  it("editing makes a new version; sharing alone updates in place", () => {
    const latest = docRow({ key: "k", version: 2, title: "T", body: "B" });
    const input = { key: "k", title: "T", body: "B", requiresSignature: true, shareWithAssistant: false };
    expect(planDocumentSave(null, input)).toBe("insert_version");
    expect(planDocumentSave(latest, { ...input, body: "B2" })).toBe("insert_version");
    expect(planDocumentSave(latest, { ...input, shareWithAssistant: true })).toBe("update_flags");
    expect(planDocumentSave(latest, input)).toBe("noop");
  });

  it("latestDocuments keeps the newest version and hides archived ones", () => {
    const rows = [
      docRow({ key: "a", version: 1 }),
      docRow({ key: "a", version: 2 }),
      docRow({ key: "b", version: 1, archived_at: NOW }),
    ];
    expect(latestDocuments(rows).map((d) => `${d.key}${d.version}`)).toEqual(["a2"]);
  });
});

describe("a clinic with nothing published", () => {
  it("gets the standard GP form, for every mode", () => {
    const forms = selectCheckInForms({});
    expect(forms.first.isDefault).toBe(true);
    expect(forms.child).toBe(forms.first);
    expect(forms.first.steps.filter((s) => s.kind === "moka").map((s) => (s as { id: string }).id)).toEqual([
      "identity",
      "contact",
      "emergency",
      "guardians",
      "medical_aid",
      "health",
      "privacy",
    ]);
    expect(forms.first.sign.map((s) => s.key)).toEqual(["treatment_consent", "privacy_popia", "account_responsibility", "reminders_optin"]);
  });

  it("validates exactly like before", () => {
    const form = defaultPublishedForm();
    const result = validateFirstVisit({ mode: "first" }, "first", new Date(), form);
    expect(result).toMatchObject({ ok: false, field: "firstNames" });
  });
});
