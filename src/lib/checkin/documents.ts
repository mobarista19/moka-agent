/**
 * Practice documents: how a document key resolves to text and a version, how an
 * edit becomes a new version, and the built-in placeholder documents a practice
 * starts with. A clinic document with the same key as a built-in one replaces it.
 */

import type { ClinicDocumentRow } from "../supabase/types";
import { CONSENT_DOCUMENTS } from "./content";

export const DOCUMENT_KEY_RE = /^[a-z][a-z0-9_]{1,59}$/;
export const LIMITS_DOC = { title: 120, body: 20000 } as const;

/** The consent that must always be on the sign step. */
export const PRIVACY_DOCUMENT_KEY = "privacy_popia";

/** Body field names the public form uses for the four built-in documents (kept for the existing client). */
const LEGACY_FIELD: Record<string, string> = {
  treatment_consent: "treatment",
  privacy_popia: "privacy",
  account_responsibility: "account",
  reminders_optin: "reminders",
};

/** The name of a document in the `consents` object of a check-in submission. */
export function consentField(documentKey: string): string {
  return LEGACY_FIELD[documentKey] ?? documentKey;
}

export interface ResolvedDocument {
  key: string;
  title: string;
  body: string;
  /** Stored with every signature. Built-in: the placeholder version. Practice: "v3". */
  version: string;
  requiresSignature: boolean;
  /** True when the text comes from a practice document, false for Moka's placeholder. */
  fromPractice: boolean;
}

/** Newest non-archived version of each document key. */
export function latestDocuments(rows: readonly ClinicDocumentRow[]): ClinicDocumentRow[] {
  const best = new Map<string, ClinicDocumentRow>();
  for (const r of rows) {
    if (r.archived_at) continue;
    const cur = best.get(r.key);
    if (!cur || r.version > cur.version) best.set(r.key, r);
  }
  return [...best.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function resolveDocument(key: string, rows: readonly ClinicDocumentRow[]): ResolvedDocument | null {
  const practice = latestDocuments(rows).find((d) => d.key === key);
  if (practice) {
    return {
      key,
      title: practice.title,
      body: practice.body,
      version: `v${practice.version}`,
      requiresSignature: practice.requires_signature,
      fromPractice: true,
    };
  }
  const builtin = CONSENT_DOCUMENTS.find((d) => d.key === key);
  if (!builtin) return null;
  return { key, title: builtin.title, body: builtin.body, version: builtin.version, requiresSignature: true, fromPractice: false };
}

/** Built-in documents the editor offers even before the practice writes its own. */
export const BUILTIN_DOCUMENTS = CONSENT_DOCUMENTS.map((d) => ({ key: d.key as string, title: d.title, required: d.required }));

export function documentKeyFromTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  return /^[a-z]/.test(slug) ? slug : `doc_${slug}`;
}

export interface DocumentSaveInput {
  key: string;
  title: string;
  body: string;
  requiresSignature: boolean;
  shareWithAssistant: boolean;
}

export type DocumentSavePlan = "insert_version" | "update_flags" | "noop";

/**
 * Changing the title, the text or whether it is signed makes a new version (so
 * old signatures stay traceable to the exact wording). Changing only whether
 * the assistant may state it updates the latest version in place.
 */
export function planDocumentSave(latest: ClinicDocumentRow | null, input: DocumentSaveInput): DocumentSavePlan {
  if (!latest) return "insert_version";
  if (
    latest.title !== input.title ||
    latest.body !== input.body ||
    latest.requires_signature !== input.requiresSignature
  ) {
    return "insert_version";
  }
  return latest.share_with_assistant !== input.shareWithAssistant ? "update_flags" : "noop";
}

export type DocumentInputParse = { ok: true; value: DocumentSaveInput } | { ok: false; error: string };

export function parseDocumentInput(raw: unknown, fixedKey?: string): DocumentInputParse {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const title = typeof b.title === "string" ? b.title.trim() : "";
  const body = typeof b.body === "string" ? b.body.trim() : "";
  if (!title || title.length > LIMITS_DOC.title) return { ok: false, error: `Give the document a title (up to ${LIMITS_DOC.title} characters).` };
  if (!body || body.length > LIMITS_DOC.body) return { ok: false, error: `Write the document text (up to ${LIMITS_DOC.body} characters).` };
  const key = fixedKey ?? (typeof b.key === "string" && b.key ? b.key : documentKeyFromTitle(title));
  if (!DOCUMENT_KEY_RE.test(key)) return { ok: false, error: "That document key is not valid." };
  return {
    ok: true,
    value: {
      key,
      title,
      body,
      requiresSignature: b.requiresSignature !== false,
      shareWithAssistant: b.shareWithAssistant === true,
    },
  };
}
