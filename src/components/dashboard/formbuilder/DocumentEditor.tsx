"use client";
import { useState } from "react";
import { Button, Input, Textarea } from "@/components/ui";
import { documentKeyFromTitle, LIMITS_DOC } from "@/lib/checkin/documents";
import type { EditorDocument } from "@/lib/checkin/forms-service";

export interface DocumentDraft {
  key: string | null;
  title: string;
  body: string;
  requiresSignature: boolean;
  shareWithAssistant: boolean;
}

export function emptyDocument(): DocumentDraft {
  return { key: null, title: "", body: "", requiresSignature: true, shareWithAssistant: false };
}

export function draftFromDocument(d: EditorDocument): DocumentDraft {
  return { key: d.key, title: d.title, body: d.body, requiresSignature: d.requiresSignature, shareWithAssistant: d.shareWithAssistant };
}

/** Write or edit a practice document. (Uploading a PDF is not built: paste the text instead.) */
export default function DocumentEditor({
  initial,
  version,
  busy,
  error,
  onSave,
  onCancel,
}: {
  initial: DocumentDraft;
  /** The version currently saved, for the "saving makes version N+1" note. 0 for a built-in placeholder. */
  version: number;
  busy: boolean;
  error: string | null;
  onSave: (d: DocumentDraft) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<DocumentDraft>(initial);
  const key = d.key ?? documentKeyFromTitle(d.title || "document");
  return (
    <form
      className="fb-doc-editor"
      aria-label={d.key ? `Edit ${initial.title}` : "Add a document"}
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...d, key });
      }}
    >
      <div>
        <label htmlFor="fb-doc-title">Title</label>
        <Input id="fb-doc-title" required maxLength={LIMITS_DOC.title} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />
      </div>
      <div>
        <label htmlFor="fb-doc-body">Text patients read</label>
        <Textarea
          id="fb-doc-body"
          required
          rows={8}
          maxLength={LIMITS_DOC.body}
          value={d.body}
          onChange={(e) => setD({ ...d, body: e.target.value })}
          aria-describedby="fb-doc-body-hint"
        />
        <small id="fb-doc-body-hint" className="fb-hint">
          Plain text. Leave a blank line between paragraphs.
        </small>
      </div>
      <label className="fb-check">
        <input type="checkbox" checked={d.requiresSignature} onChange={(e) => setD({ ...d, requiresSignature: e.target.checked })} />
        <span>Patients agree and sign this (otherwise they can only read it)</span>
      </label>
      <label className="fb-check">
        <input type="checkbox" checked={d.shareWithAssistant} onChange={(e) => setD({ ...d, shareWithAssistant: e.target.checked })} />
        <span>Teach Moka&apos;s assistant this, so it can answer patients in the same words</span>
      </label>
      {d.shareWithAssistant && (
        <p className="fb-hint">The assistant uses the newest saved text straight away, before you publish a form. Do not put private details in it.</p>
      )}
      {d.key && version > 0 && (
        <p className="fb-hint">Changing the title, the text or signing saves version {version + 1}. People who already signed keep the version they signed.</p>
      )}
      {error && (
        <div className="notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="line">
        <Button type="submit" disabled={busy || !d.title.trim() || !d.body.trim()}>
          {busy ? "Saving..." : "Save document"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
