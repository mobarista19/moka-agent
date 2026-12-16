"use client";
import { useState } from "react";
import type { PublishedDocument } from "@/lib/checkin/form";

/**
 * One document on the sign step: a checkbox plus a "Read" expander. A document
 * the practice does not need signed (`requiresSignature` false) is read-only.
 */
export default function ConsentBlock({
  doc,
  required,
  checked,
  onChange,
}: {
  doc: Pick<PublishedDocument, "key" | "title" | "body" | "requiresSignature">;
  required: boolean;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ci-consent">
      {doc.requiresSignature ? (
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          <span>
            {doc.title}
            {!required && <small> (optional)</small>}
          </span>
        </label>
      ) : (
        <span className="ci-consent-title">{doc.title}</span>
      )}
      <button type="button" className="ci-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Read"}
      </button>
      {open && (
        <div className="ci-read" role="region" aria-label={doc.title}>
          {doc.body.split("\n\n").map((para, i) => (
            <p key={i} className={para.startsWith("PLACEHOLDER") ? "ci-placeholder" : undefined}>
              {para}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
