"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Input, StatusBadge, BrailleSpinner } from "@/components/ui";
import { IconCopy } from "@/components/icons";
import {
  describeIcd10Flags,
  ICD10_MAX_QUERY_LENGTH,
  type Icd10Entry,
  type Icd10SourceKind,
} from "@/lib/clinical/icd10";
import type { Dashboard } from "./useDashboard";

interface SearchResponse {
  source?: Icd10SourceKind;
  sourceLabel?: string;
  results?: Icd10Entry[];
  error?: string;
}

/**
 * Staff-only ICD-10 lookup. Reference only: a search is never saved, never
 * linked to a patient, and never reaches the WhatsApp agent. Staff copy a code
 * into the claim or the checkout card themselves.
 */
export default function CodesView({ model }: { model: Dashboard }) {
  const { headers, copyText } = model;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Icd10Entry[]>([]);
  const [source, setSource] = useState<{ kind: Icd10SourceKind; label: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const run = ++latest.current;
    if (!q) {
      setResults([]);
      setError(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/icd10?q=${encodeURIComponent(q)}`, {
          headers: headers(),
          cache: "no-store",
        });
        const json = (await res.json().catch(() => ({}))) as SearchResponse;
        if (run !== latest.current) return;
        if (!res.ok) {
          setError(json.error ?? "Search failed.");
          setResults([]);
        } else {
          setError(null);
          setResults(json.results ?? []);
          if (json.source && json.sourceLabel) setSource({ kind: json.source, label: json.sourceLabel });
        }
      } catch {
        if (run === latest.current) setError("Network error.");
      } finally {
        if (run === latest.current) setSearching(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query, headers]);

  return (
    <section className="stack">
      <p>
        Look up an ICD-10 code by code or by words. This is a reference tool:
        searches aren&apos;t saved or linked to a patient, and codes never go into
        patient WhatsApp chats.
      </p>
      {source?.kind === "sample" && (
        <p className="notice warning">
          Sandbox sample list only. Real claims need the current ICD-10 Master
          Industry Table from the National Department of Health.
        </p>
      )}
      <form onSubmit={(e) => e.preventDefault()}>
        <Input
          type="search"
          aria-label="Search ICD-10 codes"
          placeholder="Search a code (J06.9) or words (acute pharyngitis)…"
          maxLength={ICD10_MAX_QUERY_LENGTH}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      {error && (
        <div role="alert" className="notice danger">
          {error}
        </div>
      )}
      {searching && <BrailleSpinner />}
      <ul aria-live="polite">
        {!searching && query.trim() && !error && results.length === 0 && <li>No codes match.</li>}
        {results.map((entry) => {
          const notes = describeIcd10Flags(entry);
          return (
            <li key={entry.code} className="patient">
              <div className="line">
                <code className="grow">
                  <strong>{entry.code}</strong>
                </code>
                {entry.validForClinicalUse ? (
                  <StatusBadge tone="success">Valid for claims</StatusBadge>
                ) : (
                  <StatusBadge tone="warning">Too general</StatusBadge>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Copy ${entry.code}`}
                  title="Copy code"
                  onClick={() => void copyText(entry.code, `Copied ${entry.code}.`)}
                >
                  <IconCopy size={12} /> Copy
                </Button>
              </div>
              <div>{entry.description}</div>
              {entry.categoryDescription && entry.categoryDescription !== entry.description && (
                <small className="block">
                  {entry.category}: {entry.categoryDescription}
                </small>
              )}
              {notes.length > 0 && <small className="block">{notes.join(" · ")}</small>}
            </li>
          );
        })}
      </ul>
      {source && <small>Source: {source.label}</small>}
    </section>
  );
}
