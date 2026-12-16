/**
 * PUT / DELETE /api/clinic/checkin/documents/[key]  (owner/admin)
 *
 * PUT edits a document: a new version when the title, text or signing changed
 * (old signatures stay traceable to the wording they signed), or an in-place
 * update when only "share with the assistant" changed. Built-in documents
 * (treatment consent, privacy notice, ...) are replaced by saving the same key.
 * DELETE hides every version; signed records are kept.
 */

import { NextRequest, NextResponse } from "next/server";
import { parseDocumentInput } from "@/lib/checkin/documents";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";

type Ctx = { params: Promise<{ key: string }> };

export async function PUT(request: NextRequest, context: Ctx) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { key } = await context.params;
    const body = await readJson(request);
    if (!body) return badJson();
    const parsed = parseDocumentInput(body, key);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const doc = await repo.saveClinicDocument(staff.clinicId, parsed.value);
    await auditForm(repo, staff, "clinic_document.saved", "clinic_document", doc.id, {
      document_key: doc.key,
      version: doc.version,
      shared_with_assistant: doc.share_with_assistant,
    });
    return NextResponse.json({ document: doc });
  } catch (err) {
    return formErrorResponse(err, "Failed to save the document");
  }
}

export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { key } = await context.params;
    if (key === "privacy_popia") {
      return NextResponse.json({ error: "The privacy notice can be edited but not removed." }, { status: 400 });
    }
    const removed = await repo.archiveClinicDocument(staff.clinicId, key);
    if (!removed) return NextResponse.json({ error: "Document not found" }, { status: 404 });
    await auditForm(repo, staff, "clinic_document.archived", "clinic_document", null, { document_key: key });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return formErrorResponse(err, "Failed to remove the document");
  }
}
