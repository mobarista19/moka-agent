"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Select, Textarea, Toggle } from "@/components/ui";
import { MOKA_BLOCKS, pendingMokaUpdates, type MokaBlockId } from "@/lib/checkin/blocks";
import {
  buildPublishedForm,
  canMoveBlock,
  countDraftChanges,
  moveBlock,
  moveBlockTo,
  selectCheckInForms,
  STANDARD_FORM_KEYS,
  STANDARD_FORM_NAMES,
  type FormBlockEntry,
  type FormDefinition,
} from "@/lib/checkin/form";
import type { EditorBlock, EditorDocument, EditorForm, EditorState } from "@/lib/checkin/forms-service";
import { PRACTICE_PRESETS, PRACTICE_TYPES } from "@/lib/checkin/presets";
import { LIMITS, newQuestionId, QUESTION_TYPE_LABELS, type Question } from "@/lib/checkin/questions";
import type { CheckinPracticeBlockRow, ClinicDocumentRow, Json, PracticeType } from "@/lib/supabase/types";
import type { Dashboard } from "../useDashboard";
import DocumentEditor, { draftFromDocument, emptyDocument, type DocumentDraft } from "./DocumentEditor";
import PhonePreview from "./PhonePreview";
import QuestionPanel from "./QuestionPanel";

type SaveState = "idle" | "saving" | "saved" | "error";
const SAVE_DELAY_MS = 600;

const newQuestion = (): Question => ({
  id: newQuestionId(),
  label: "New question",
  help: "",
  type: "short_text",
  options: [],
  required: false,
  showIf: null,
  saveTo: { kind: "answers" },
  visibility: "clinician",
});

/** The check-in form editor (Settings > Check-in forms). Owner and admin only: the routes enforce it too. */
export default function FormBuilder({ model, onClose }: { model: Dashboard; onClose: () => void }) {
  const { callApi, clinic } = model;
  const [forms, setForms] = useState<EditorForm[]>([]);
  const [blocks, setBlocks] = useState<EditorBlock[]>([]);
  const [documents, setDocuments] = useState<EditorDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState("first_visit");
  const [selected, setSelected] = useState<{ blockId: string; questionId: string | null } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [publishErrors, setPublishErrors] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [presetAsk, setPresetAsk] = useState<PracticeType | null>(null);
  const [docEdit, setDocEdit] = useState<{ draft: DocumentDraft; version: number } | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  // Latest state for the debounced savers.
  const formsRef = useRef(forms);
  const blocksRef = useRef(blocks);
  useEffect(() => {
    formsRef.current = forms;
    blocksRef.current = blocks;
  });
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pending = useRef(new Set<string>());
  const callRef = useRef(callApi);
  useEffect(() => {
    callRef.current = callApi;
  });
  const rootRef = useRef<HTMLDivElement>(null);

  const apply = useCallback((state: EditorState) => {
    setForms(state.forms);
    setBlocks(state.blocks);
    setDocuments(state.documents);
  }, []);

  const clinicId = clinic?.id;
  const role = model.role;
  useEffect(() => {
    let live = true;
    void (async () => {
      setLoading(true);
      const r = await callRef.current<EditorState>("/api/clinic/checkin", "GET");
      if (!live) return;
      if (r.ok && r.json.forms) {
        apply(r.json as EditorState);
        setLoadError(null);
      } else {
        setLoadError(r.status === 403 ? "Only the owner or admin can edit the check-in forms." : (r.json.error ?? "Could not load the check-in forms."));
      }
      setLoading(false);
    })();
    return () => {
      live = false;
    };
  }, [clinicId, role, apply]);

  const form = forms.find((f) => f.key === formKey) ?? forms[0] ?? null;
  const draft = form?.draft ?? null;

  // ---- derived -------------------------------------------------------------------------
  const ctx = useMemo(() => {
    const now = new Date().toISOString();
    const practiceBlocks: CheckinPracticeBlockRow[] = blocks.map((b) => ({
      id: b.id,
      clinic_id: clinicId ?? "",
      title: b.title,
      description: b.description,
      questions: b.questions as unknown as Json,
      created_at: now,
      updated_at: b.updatedAt,
    }));
    const docs: ClinicDocumentRow[] = documents
      .filter((d) => !d.builtin)
      .map((d) => ({
        id: d.key,
        clinic_id: clinicId ?? "",
        key: d.key,
        title: d.title,
        body: d.body,
        version: d.version,
        requires_signature: d.requiresSignature,
        share_with_assistant: d.shareWithAssistant,
        archived_at: null,
        created_at: now,
        updated_at: now,
      }));
    return { practiceBlocks, documents: docs };
  }, [blocks, documents, clinicId]);

  const changes = form && draft ? countDraftChanges(draft, form.published, ctx) : 0;
  const neverPublished = !form || form.publishedVersion === 0;
  const pendingUpdates = draft ? pendingMokaUpdates(draft.blocks) : [];

  const preview = useMemo(() => {
    if (!form || !draft) return { forms: null, errors: [] as string[] };
    const built = buildPublishedForm({ key: form.key, name: form.name, version: 0 }, draft, ctx);
    if (!built.ok) return { forms: null, errors: built.errors };
    return { forms: selectCheckInForms({ [form.key]: built.form }), errors: [] as string[] };
  }, [form, draft, ctx]);

  // ---- saving ----------------------------------------------------------------------------
  const runSave = useCallback(async (id: string): Promise<boolean> => {
    pending.current.delete(id);
    const [kind, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    setSaveState("saving");
    let ok = false;
    if (kind === "form") {
      const f = formsRef.current.find((x) => x.key === key);
      if (!f) return true;
      const r = await callRef.current(`/api/clinic/checkin/forms/${encodeURIComponent(key)}`, "PUT", { draft: f.draft });
      ok = r.ok;
      if (!ok) setSaveError(r.json.error ?? "Could not save your changes.");
    } else {
      const b = blocksRef.current.find((x) => x.id === key);
      if (!b) return true;
      const r = await callRef.current(`/api/clinic/checkin/blocks/${encodeURIComponent(key)}`, "PUT", {
        title: b.title,
        description: b.description ?? "",
        questions: b.questions,
      });
      ok = r.ok;
      if (!ok) setSaveError(r.json.error ?? "Could not save your changes.");
    }
    if (ok) {
      setSaveError(null);
      setSaveState(pending.current.size === 0 ? "saved" : "saving");
    } else {
      setSaveState("error");
    }
    return ok;
  }, []);

  const schedule = useCallback(
    (id: string) => {
      pending.current.add(id);
      setSaveState("saving");
      const old = timers.current.get(id);
      if (old) clearTimeout(old);
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id);
          void runSave(id);
        }, SAVE_DELAY_MS),
      );
    },
    [runSave],
  );

  /** Saves everything waiting. Returns false if any save failed. */
  const flush = useCallback(async (): Promise<boolean> => {
    const ids = [...pending.current];
    for (const id of ids) {
      const t = timers.current.get(id);
      if (t) clearTimeout(t);
      timers.current.delete(id);
    }
    const results = await Promise.all(ids.map((id) => runSave(id)));
    return results.every(Boolean);
  }, [runSave]);

  useEffect(() => {
    const t = timers.current;
    return () => {
      // Leaving the editor: send what is waiting rather than lose it.
      for (const [id, timer] of t) {
        clearTimeout(timer);
        void runSave(id);
      }
    };
  }, [runSave]);

  function updateDraft(mutate: (d: FormDefinition) => FormDefinition) {
    if (!form) return;
    const key = form.key;
    setForms((fs) => fs.map((f) => (f.key === key ? { ...f, draft: mutate(f.draft) } : f)));
    schedule(`form:${key}`);
  }

  function updateEntry(blockId: string, patch: Partial<FormBlockEntry>) {
    updateDraft((d) => ({ ...d, blocks: d.blocks.map((b) => (b.blockId === blockId ? { ...b, ...patch } : b)) }));
  }

  function updateBlock(blockId: string, mutate: (b: EditorBlock) => EditorBlock) {
    setBlocks((bs) => bs.map((b) => (b.id === blockId ? mutate(b) : b)));
    schedule(`block:${blockId}`);
  }

  // ---- actions ---------------------------------------------------------------------------
  async function publish() {
    if (!form) return;
    setPublishing(true);
    setPublishErrors([]);
    setNotice(null);
    const saved = await flush();
    if (!saved) {
      setPublishing(false);
      setPublishErrors(["Some changes could not be saved yet. Fix the problem shown at the top, then publish."]);
      return;
    }
    const r = await callApi<{ form: EditorForm; errors: string[] }>(`/api/clinic/checkin/forms/${encodeURIComponent(form.key)}/publish`, "POST");
    setPublishing(false);
    if (r.ok && r.json.form) {
      const published = r.json.form;
      setForms((fs) => fs.map((f) => (f.key === published.key ? { ...f, published: published.published, publishedVersion: published.publishedVersion, publishedAt: published.publishedAt } : f)));
      setNotice(`Published. Patients now see version ${published.publishedVersion} of "${published.name}".`);
    } else {
      setPublishErrors(r.json.errors ?? [r.json.error ?? "Could not publish."]);
    }
  }

  async function applyPreset(type: PracticeType) {
    setPresetAsk(null);
    await flush();
    const r = await callApi<EditorState>("/api/clinic/checkin/preset", "POST", { practiceType: type });
    if (r.ok && r.json.forms) {
      apply(r.json as EditorState);
      setFormKey("first_visit");
      setSelected(null);
      setNotice(`${PRACTICE_PRESETS[type].label} preset loaded into your first-visit draft. Check it, then publish.`);
    } else {
      setSaveError(r.json.error ?? "Could not load the preset.");
    }
  }

  async function addForm(key: string) {
    const source = forms.find((f) => f.key === "first_visit");
    const r = await callApi<{ form: EditorForm }>(`/api/clinic/checkin/forms/${key}`, "PUT", {
      name: STANDARD_FORM_NAMES[key] ?? key,
      draft: source?.draft ?? { blocks: [], documents: [] },
    });
    if (r.ok && r.json.form) {
      const created = r.json.form;
      setForms((fs) => [...fs.filter((f) => f.key !== created.key), created]);
      setFormKey(created.key);
    } else {
      setSaveError(r.json.error ?? "Could not create the form.");
    }
  }

  async function newBlock() {
    if (!form) return;
    const r = await callApi<{ block: EditorBlock }>("/api/clinic/checkin/blocks", "POST", { title: "New block", questions: [] });
    if (r.ok && r.json.block) {
      const block = r.json.block;
      setBlocks((bs) => [...bs, block]);
      updateDraft((d) => {
        const entry: FormBlockEntry = { blockId: block.id, source: "practice", enabled: true, when: "first_visit" };
        const privacyAt = d.blocks.findIndex((b) => b.blockId === "privacy");
        const at = privacyAt === -1 ? d.blocks.length : privacyAt;
        return { ...d, blocks: [...d.blocks.slice(0, at), entry, ...d.blocks.slice(at)] };
      });
      setExpanded(block.id);
      setAddOpen(false);
    } else {
      setSaveError(r.json.error ?? "Could not add the block.");
    }
  }

  function addToForm(entry: FormBlockEntry) {
    updateDraft((d) => {
      const privacyAt = d.blocks.findIndex((b) => b.blockId === "privacy");
      const at = privacyAt === -1 ? d.blocks.length : privacyAt;
      return { ...d, blocks: [...d.blocks.slice(0, at), entry, ...d.blocks.slice(at)] };
    });
    setAddOpen(false);
  }

  async function deleteBlock(id: string) {
    const r = await callApi(`/api/clinic/checkin/blocks/${encodeURIComponent(id)}`, "DELETE");
    if (!r.ok) return setSaveError(r.json.error ?? "Could not delete the block.");
    pending.current.delete(`block:${id}`);
    setBlocks((bs) => bs.filter((b) => b.id !== id));
    setForms((fs) => fs.map((f) => ({ ...f, draft: { ...f.draft, blocks: f.draft.blocks.filter((b) => b.blockId !== id) } })));
    for (const f of formsRef.current) schedule(`form:${f.key}`);
    setConfirmDelete(null);
    setSelected(null);
    setExpanded(null);
  }

  async function saveDocument(d: DocumentDraft) {
    setDocBusy(true);
    setDocError(null);
    const existing = d.key ? documents.find((x) => x.key === d.key) : undefined;
    const body = { title: d.title, body: d.body, requiresSignature: d.requiresSignature, shareWithAssistant: d.shareWithAssistant, key: d.key ?? undefined };
    const r = existing
      ? await callApi<{ document: ClinicDocumentRow }>(`/api/clinic/checkin/documents/${encodeURIComponent(d.key!)}`, "PUT", body)
      : await callApi<{ document: ClinicDocumentRow }>("/api/clinic/checkin/documents", "POST", body);
    setDocBusy(false);
    if (r.ok && r.json.document) {
      const saved = r.json.document;
      const next: EditorDocument = {
        key: saved.key,
        title: saved.title,
        body: saved.body,
        version: saved.version,
        requiresSignature: saved.requires_signature,
        shareWithAssistant: saved.share_with_assistant,
        builtin: false,
      };
      setDocuments((ds) => [...ds.filter((x) => x.key !== next.key), next].sort((a, b) => a.title.localeCompare(b.title)));
      setDocEdit(null);
      setNotice(`"${saved.title}" saved${saved.version > 1 ? ` as version ${saved.version}` : ""}. It goes live on the forms that use it when you publish.`);
    } else {
      setDocError(r.json.error ?? "Could not save the document.");
    }
  }

  async function removeDocument(key: string) {
    const r = await callApi(`/api/clinic/checkin/documents/${encodeURIComponent(key)}`, "DELETE");
    if (!r.ok) return setSaveError(r.json.error ?? "Could not remove the document.");
    setDocuments((ds) => ds.filter((d) => d.key !== key));
    updateDraft((d) => ({ ...d, documents: d.documents.filter((x) => x.key !== key) }));
  }

  function setDocOnForm(key: string, patch: { enabled?: boolean; required?: boolean }) {
    updateDraft((d) => {
      const has = d.documents.some((x) => x.key === key);
      return {
        ...d,
        documents: has
          ? d.documents.map((x) => (x.key === key ? { ...x, ...patch } : x))
          : [...d.documents, { key, enabled: patch.enabled ?? true, required: patch.required ?? true }],
      };
    });
  }

  // ---- Esc closes the open panel, innermost first -------------------------------------
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Escape" || showPreview) return;
    if (docEdit) setDocEdit(null);
    else if (presetAsk) setPresetAsk(null);
    else if (addOpen) setAddOpen(false);
    else if (reviewOpen) setReviewOpen(false);
    else if (selected?.questionId) setSelected(null);
    else return;
    e.stopPropagation();
  }

  if (loading) return <p role="status">Loading the check-in forms...</p>;
  if (loadError || !form || !draft) {
    return (
      <div className="fb">
        <div className="notice danger" role="alert">
          {loadError ?? "No check-in forms yet."}
        </div>
        <Button variant="outline" onClick={onClose}>
          Back to settings
        </Button>
      </div>
    );
  }

  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const selectedBlock = selected ? blockById.get(selected.blockId) : undefined;
  const selectedIndex = selectedBlock && selected?.questionId ? selectedBlock.questions.findIndex((q) => q.id === selected.questionId) : -1;
  const selectedQuestion = selectedIndex >= 0 ? selectedBlock!.questions[selectedIndex]! : null;
  const onForm = new Set(draft.blocks.map((b) => b.blockId));
  const missingForms = STANDARD_FORM_KEYS.filter((k) => !forms.some((f) => f.key === k));
  const sharedDocs = documents.filter((d) => d.shareWithAssistant);
  const status = neverPublished ? "Not published yet" : changes === 0 ? "Published · up to date" : `Draft · ${changes} ${changes === 1 ? "change" : "changes"}`;

  return (
    <div className="fb" ref={rootRef} onKeyDown={onKeyDown}>
      <header className="fb-top">
        <nav aria-label="Breadcrumb" className="fb-crumbs">
          <button type="button" className="fb-crumb" onClick={onClose}>
            Settings
          </button>
          <span aria-hidden="true">/</span>
          <span>Check-in forms</span>
          <span aria-hidden="true">/</span>
          <strong>{form.name}</strong>
        </nav>
        <div className="fb-top-actions">
          <span className={`fb-status ${changes > 0 || neverPublished ? "is-draft" : ""}`} role="status">
            {status}
            {saveState === "saving" && " · saving..."}
            {saveState === "saved" && changes >= 0 && " · saved"}
          </span>
          <Button variant="outline" onClick={() => setShowPreview(true)}>
            Preview on phone
          </Button>
          <Button onClick={() => void publish()} disabled={publishing || (!neverPublished && changes === 0)}>
            {publishing ? "Publishing..." : "Publish"}
          </Button>
        </div>
      </header>

      {saveError && (
        <div className="notice danger" role="alert">
          Not saved: {saveError}
        </div>
      )}
      {publishErrors.length > 0 && (
        <div className="notice danger" role="alert">
          <strong>Can&apos;t publish yet</strong>
          <ul>
            {publishErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {notice && (
        <div className="notice success" role="status">
          {notice}
        </div>
      )}

      <div className={`fb-grid ${selectedQuestion ? "has-panel" : ""}`}>
        {/* ---- Left: forms and the library ---- */}
        <nav className="fb-left" aria-label="Forms and blocks">
          <span className="fb-eyebrow">Forms</span>
          {forms.map((f) => (
            <button key={f.key} type="button" className="fb-form-link" aria-current={f.key === form.key ? "page" : undefined} onClick={() => { setFormKey(f.key); setSelected(null); setExpanded(null); }}>
              <span>{f.name}</span>
              <small>{f.draft.blocks.filter((b) => b.enabled).length} blocks</small>
            </button>
          ))}
          {missingForms.map((k) => (
            <button key={k} type="button" className="fb-link" onClick={() => void addForm(k)}>
              + {STANDARD_FORM_NAMES[k]} form
            </button>
          ))}

          <span className="fb-eyebrow">Moka blocks · kept up to date for you</span>
          {Object.values(MOKA_BLOCKS).map((b) => (
            <span key={b.id} className="fb-lib moka">
              <i aria-hidden="true" />
              {b.title}
              <small>v{b.version}</small>
            </span>
          ))}

          <span className="fb-eyebrow">Your practice&apos;s blocks</span>
          {blocks.length === 0 && <small className="fb-hint">None yet.</small>}
          {blocks.map((b) => (
            <span key={b.id} className="fb-lib own">
              <i aria-hidden="true" />
              {b.title}
            </span>
          ))}
          <button type="button" className="fb-link" onClick={() => void newBlock()}>
            + New block
          </button>
        </nav>

        {/* ---- Middle: the outline ---- */}
        <section className="fb-mid" aria-label="Form outline">
          {form.key === "first_visit" && (
            <div className="fb-type" role="group" aria-label="Type of practice">
              <span className="fb-eyebrow">Type of practice</span>
              <div className="fb-type-row">
                {PRACTICE_TYPES.map((t) => (
                  <button key={t} type="button" className="fb-type-btn" aria-pressed={form.practiceType === t} onClick={() => setPresetAsk(t)}>
                    {PRACTICE_PRESETS[t].label}
                  </button>
                ))}
              </div>
              {presetAsk && (
                <div className="fb-confirm" role="alertdialog" aria-label="Load preset">
                  <p>
                    <strong>{PRACTICE_PRESETS[presetAsk].label}:</strong> {PRACTICE_PRESETS[presetAsk].summary} This replaces your first-visit <em>draft</em>. Your own blocks and documents are kept, and patients see nothing until you publish.
                  </p>
                  <div className="line">
                    <Button onClick={() => void applyPreset(presetAsk)}>Load preset</Button>
                    <Button variant="ghost" onClick={() => setPresetAsk(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {pendingUpdates.length > 0 && (
            <div className="fb-banner" role="status">
              <span>
                Moka updated the <strong>{pendingUpdates.map((u) => u.title).join(", ")}</strong> {pendingUpdates.length === 1 ? "block" : "blocks"}
                {pendingUpdates.length === 1 && pendingUpdates[0]!.changes[0] ? `: ${pendingUpdates[0]!.changes[0].replace(/\.$/, "").replace(/^It now/, "it now")}.` : "."} Your own edits are kept.
              </span>
              <button type="button" className="fb-banner-link" aria-expanded={reviewOpen} onClick={() => setReviewOpen(!reviewOpen)}>
                Review change
              </button>
              {reviewOpen && (
                <ul className="fb-review">
                  {pendingUpdates.map((u) => (
                    <li key={u.blockId}>
                      <div>
                        <strong>{u.title}</strong> (v{u.acknowledgedVersion} to v{u.currentVersion})
                        <ul>
                          {u.changes.map((c) => (
                            <li key={c}>{c}</li>
                          ))}
                        </ul>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => updateEntry(u.blockId, { acknowledgedVersion: u.currentVersion })}>
                        Mark reviewed
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <ol className="fb-outline">
            {draft.blocks.map((entry, index) => {
              const moka = entry.source === "moka" ? MOKA_BLOCKS[entry.blockId as MokaBlockId] : null;
              const own = entry.source === "practice" ? blockById.get(entry.blockId) : undefined;
              if (!moka && !own) return null;
              const locked = moka?.locked ?? false;
              const title = moka?.title ?? own!.title;
              const isOpen = expanded === entry.blockId;
              const detail = moka
                ? `${moka.detail}${locked ? ` · locked: ${moka.lockedReason?.toLowerCase()}` : ""}`
                : `${own!.questions.length} ${own!.questions.length === 1 ? "question" : "questions"}${entry.when === "every_visit" ? " · every visit" : ""}`;
              return (
                <li
                  key={entry.blockId}
                  className={`fb-block ${entry.enabled ? "" : "is-off"} ${isOpen ? "is-open" : ""}`}
                  draggable={!locked}
                  onDragStart={() => !locked && setDragFrom(index)}
                  onDragOver={(e) => dragFrom !== null && e.preventDefault()}
                  onDrop={() => {
                    if (dragFrom !== null) updateDraft((d) => ({ ...d, blocks: moveBlockTo(d.blocks, dragFrom, index) }));
                    setDragFrom(null);
                  }}
                  onDragEnd={() => setDragFrom(null)}
                >
                  <div className="fb-block-row">
                    <span className="fb-grip" aria-hidden="true">⋮⋮</span>
                    <span className="fb-num" aria-hidden="true">{index + 1}</span>
                    <span className="fb-block-text">
                      <strong>{title}</strong>
                      <small>
                        {detail}
                        {moka && entry.acknowledgedVersion !== undefined && entry.acknowledgedVersion < moka.version ? " · updated" : ""}
                      </small>
                    </span>
                    <span className={`fb-tag ${moka ? "moka" : "own"}`}>{moka ? "Moka" : "Your block"}</span>
                    <span className="fb-block-tools">
                      <Button variant="ghost" size="sm" aria-label={`Move ${title} up`} disabled={!canMoveBlock(draft.blocks, index, -1)} onClick={() => updateDraft((d) => ({ ...d, blocks: moveBlock(d.blocks, index, -1) }))}>
                        Move up
                      </Button>
                      <Button variant="ghost" size="sm" aria-label={`Move ${title} down`} disabled={!canMoveBlock(draft.blocks, index, 1)} onClick={() => updateDraft((d) => ({ ...d, blocks: moveBlock(d.blocks, index, 1) }))}>
                        Move down
                      </Button>
                      {own && (
                        <Button variant="outline" size="sm" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : entry.blockId)}>
                          {isOpen ? "Done" : "Edit"}
                        </Button>
                      )}
                      <label className="fb-on">
                        <span className="sr-only">{title} is</span>
                        <Toggle aria-label={`${title} on`} checked={entry.enabled} disabled={locked} onChange={(e) => updateEntry(entry.blockId, { enabled: e.target.checked })} />
                        <span aria-hidden="true">{locked ? "Locked" : entry.enabled ? "On" : "Off"}</span>
                      </label>
                    </span>
                  </div>

                  {own && isOpen && (
                    <div className="fb-block-body">
                      <div className="pair">
                        <div>
                          <label htmlFor={`fb-bt-${own.id}`}>Block title</label>
                          <Input id={`fb-bt-${own.id}`} value={own.title} maxLength={LIMITS.title} onChange={(e) => updateBlock(own.id, (b) => ({ ...b, title: e.target.value }))} />
                        </div>
                        <div>
                          <label htmlFor={`fb-bw-${own.id}`}>When we ask</label>
                          <Select id={`fb-bw-${own.id}`} value={entry.when} onChange={(e) => updateEntry(entry.blockId, { when: e.target.value === "every_visit" ? "every_visit" : "first_visit" })}>
                            <option value="first_visit">First visit</option>
                            <option value="every_visit">Every visit</option>
                          </Select>
                        </div>
                      </div>
                      <div>
                        <label htmlFor={`fb-bd-${own.id}`}>Note under the title (optional)</label>
                        <Textarea id={`fb-bd-${own.id}`} rows={2} value={own.description ?? ""} maxLength={LIMITS.description} onChange={(e) => updateBlock(own.id, (b) => ({ ...b, description: e.target.value }))} />
                      </div>
                      <ul className="fb-questions" aria-label={`Questions in ${own.title}`}>
                        {own.questions.map((q, qi) => (
                          <li key={q.id} className={selected?.questionId === q.id ? "is-selected" : ""}>
                            <button type="button" className="fb-q-pick" aria-pressed={selected?.questionId === q.id} onClick={() => setSelected({ blockId: own.id, questionId: q.id })}>
                              <span>{q.label}</span>
                              <small>
                                {QUESTION_TYPE_LABELS[q.type]}
                                {q.required ? " · required" : ""}
                                {q.showIf ? " · conditional" : ""}
                                {q.visibility === "clinician" ? " · clinician only" : ""}
                              </small>
                            </button>
                            <Button variant="ghost" size="sm" aria-label={`Move question ${q.label} up`} disabled={qi === 0} onClick={() => updateBlock(own.id, (b) => ({ ...b, questions: swap(b.questions, qi, qi - 1) }))}>
                              Up
                            </Button>
                            <Button variant="ghost" size="sm" aria-label={`Move question ${q.label} down`} disabled={qi === own.questions.length - 1} onClick={() => updateBlock(own.id, (b) => ({ ...b, questions: swap(b.questions, qi, qi + 1) }))}>
                              Down
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove question ${q.label}`}
                              onClick={() => {
                                updateBlock(own.id, (b) => ({ ...b, questions: b.questions.filter((x) => x.id !== q.id).map((x) => (x.showIf?.kind === "answer" && x.showIf.questionId === q.id ? { ...x, showIf: null } : x)) }));
                                if (selected?.questionId === q.id) setSelected(null);
                              }}
                            >
                              Remove
                            </Button>
                          </li>
                        ))}
                      </ul>
                      {own.questions.length < LIMITS.questionsPerBlock && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const q = newQuestion();
                            updateBlock(own.id, (b) => ({ ...b, questions: [...b.questions, q] }));
                            setSelected({ blockId: own.id, questionId: q.id });
                          }}
                        >
                          + Add question
                        </Button>
                      )}
                      <div className="fb-danger">
                        {confirmDelete === own.id ? (
                          <>
                            <span>Delete &quot;{own.title}&quot; from all your forms?</span>
                            <Button variant="destructive" size="sm" onClick={() => void deleteBlock(own.id)}>
                              Yes, delete block
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                              Keep it
                            </Button>
                          </>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(own.id)}>
                            Delete block
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {addOpen ? (
            <div className="fb-add" role="group" aria-label="Add a block">
              <div className="fb-add-head">
                <strong>Add a block</strong>
                <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
                  Close
                </Button>
              </div>
              {Object.values(MOKA_BLOCKS)
                .filter((b) => !onForm.has(b.id))
                .map((b) => (
                  <button key={b.id} type="button" className="fb-add-item" onClick={() => addToForm({ blockId: b.id, source: "moka", enabled: true, when: "first_visit", acknowledgedVersion: b.version })}>
                    <span className="fb-tag moka">Moka</span> {b.title}
                  </button>
                ))}
              {blocks
                .filter((b) => !onForm.has(b.id))
                .map((b) => (
                  <button key={b.id} type="button" className="fb-add-item" onClick={() => addToForm({ blockId: b.id, source: "practice", enabled: true, when: "first_visit" })}>
                    <span className="fb-tag own">Your block</span> {b.title}
                  </button>
                ))}
              <button type="button" className="fb-add-item" onClick={() => void newBlock()}>
                + Start a new block
              </button>
            </div>
          ) : (
            <button type="button" className="fb-add-btn" onClick={() => setAddOpen(true)}>
              + Add a block from the library, or start a new one
            </button>
          )}

          {/* ---- Documents ---- */}
          <section className="fb-docs" aria-label="Documents">
            <div className="fb-docs-head">
              <strong>Documents to sign</strong>
              <Button variant="outline" size="sm" onClick={() => { setDocError(null); setDocEdit({ draft: emptyDocument(), version: 0 }); }}>
                + Add document
              </Button>
            </div>
            <small className="fb-hint">Pasting your own text works for now. Uploading a PDF is coming.</small>
            <ul>
              {documents.map((d) => {
                const entry = draft.documents.find((x) => x.key === d.key);
                const isPrivacy = d.key === "privacy_popia";
                return (
                  <li key={d.key}>
                    <span className="fb-doc-name">
                      <strong>{d.title}</strong>
                      <small>
                        {d.builtin ? "Moka placeholder: replace with your wording" : `Version ${d.version}`}
                        {!d.requiresSignature ? " · read only" : ""}
                        {d.shareWithAssistant ? " · teaches the assistant" : ""}
                      </small>
                    </span>
                    <label className="fb-on">
                      <span className="sr-only">{d.title} on the sign step</span>
                      <Toggle aria-label={`${d.title} on this form`} checked={Boolean(entry?.enabled)} disabled={isPrivacy} onChange={(e) => setDocOnForm(d.key, { enabled: e.target.checked })} />
                      <span aria-hidden="true">{isPrivacy ? "Locked" : entry?.enabled ? "On" : "Off"}</span>
                    </label>
                    {entry?.enabled && d.requiresSignature && !isPrivacy && (
                      <label className="fb-check">
                        <input type="checkbox" checked={entry.required} onChange={(e) => setDocOnForm(d.key, { required: e.target.checked })} />
                        <span>Required</span>
                      </label>
                    )}
                    <Button variant="outline" size="sm" onClick={() => { setDocError(null); setDocEdit({ draft: draftFromDocument(d), version: d.version }); }}>
                      Edit
                    </Button>
                    {!d.builtin && !isPrivacy && (
                      <Button variant="ghost" size="sm" aria-label={`Remove ${d.title}`} onClick={() => void removeDocument(d.key)}>
                        Remove
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {docEdit && (
              <DocumentEditor
                key={docEdit.draft.key ?? "new"}
                initial={docEdit.draft}
                version={docEdit.version}
                busy={docBusy}
                error={docError}
                onSave={(d) => void saveDocument(d)}
                onCancel={() => setDocEdit(null)}
              />
            )}
          </section>

          <section className="fb-assistant" aria-label="Also teaches Moka's assistant">
            <strong>Also teaches Moka&apos;s assistant</strong>
            <span>These documents go into the practice knowledge base, so the phone and WhatsApp assistant can answer questions about them in the same words.</span>
            <div className="fb-chips">
              {documents.length === 0 && <small className="fb-hint">No documents yet.</small>}
              {documents.map((d) => (
                <span key={d.key} className={`fb-chip ${d.shareWithAssistant ? "is-shared" : ""}`}>
                  {d.title}
                  {d.shareWithAssistant ? " ✓" : " · not shared"}
                </span>
              ))}
            </div>
            {sharedDocs.length > 0 && <small className="fb-hint">The assistant uses the newest saved text straight away.</small>}
          </section>
        </section>

        {/* ---- Right: the selected question ---- */}
        {selectedQuestion && selectedBlock && (
          <QuestionPanel
            question={selectedQuestion}
            earlier={selectedBlock.questions.slice(0, selectedIndex)}
            documents={documents.filter((d) => d.requiresSignature)}
            onClose={() => setSelected(null)}
            onChange={(q) => updateBlock(selectedBlock.id, (b) => ({ ...b, questions: b.questions.map((x) => (x.id === q.id ? q : x)) }))}
          />
        )}
      </div>

      {showPreview && (
        <PhonePreview
          forms={preview.forms}
          errors={preview.errors}
          clinicName={clinic?.name.replace(/\s*\(Sandbox\)\s*$/i, "") ?? "Your practice"}
          slug={clinic?.slug ?? ""}
          formName={form.name}
          onClose={() => setShowPreview(false)}
        />
      )}
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const next = [...list];
  [next[a], next[b]] = [next[b]!, next[a]!];
  return next;
}
