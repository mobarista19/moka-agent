"use client";
import { useState } from "react";
import { CONSENT_DOCUMENTS } from "@/lib/checkin/content";
import type { ConsentDocumentKey } from "@/lib/supabase/types";

/** One consent line: a checkbox plus a "Read" expander with the (placeholder) document text. */
export default function ConsentBlock({
  docKey,
  checked,
  onChange,
}: {
  docKey: ConsentDocumentKey;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const doc = CONSENT_DOCUMENTS.find((d) => d.key === docKey)!;
  const [open, setOpen] = useState(false);
  return (
    <div className="ci-consent">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
          {doc.title}
          {!doc.required && <small> (optional)</small>}
        </span>
      </label>
      <button type="button" className="ci-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Read"}
      </button>
      {open && (
        <div className="ci-read" role="region" aria-label={doc.title}>
          {doc.body.split("\n\n").map((para, i) => (
            <p key={i} className={i === 0 ? "ci-placeholder" : undefined}>
              {para}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
