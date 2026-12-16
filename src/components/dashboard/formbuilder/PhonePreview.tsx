"use client";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui";
import CheckInFlow from "@/components/checkin/CheckInFlow";
import type { CheckInForms } from "@/lib/checkin/form";

/**
 * The form exactly as a patient sees it, in a phone-sized frame. A native
 * dialog, so Esc closes it and focus returns to the button that opened it.
 */
export default function PhonePreview({
  forms,
  errors,
  clinicName,
  slug,
  formName,
  onClose,
}: {
  forms: CheckInForms | null;
  errors: string[];
  clinicName: string;
  slug: string;
  formName: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className="fb-preview glass shadow-float" aria-label="Preview on phone" onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="fb-preview-bar">
        <span>
          Previewing your draft of <strong>{formName}</strong>. Nothing is saved or sent.
        </span>
        <Button variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      {forms ? (
        <div className="fb-phone" role="group" aria-label="Phone preview">
          <div className="fb-phone-screen">
            <CheckInFlow slug={slug} clinicName={clinicName} forms={forms} preview />
          </div>
        </div>
      ) : (
        <div className="notice warning" role="alert">
          <strong>Fix these first to see the preview:</strong>
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
    </dialog>
  );
}
