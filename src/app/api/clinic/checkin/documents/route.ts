/**
 * POST /api/clinic/checkin/documents  (owner/admin)
 *   { title, body, requiresSignature?, shareWithAssistant?, key? }
 *
 * Adds a practice document (key defaults to the title, as a slug). Saving a
 * key that already exists is an edit: see PUT /documents/[key].
 */

import { NextRequest, NextResponse } from "next/server";
import { latestDocuments, parseDocumentInput } from "@/lib/checkin/documents";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";

export async function POST(request: NextRequest) {
  try {
    const { staff, repo } = await formAdmin(request);
    const body = await readJson(request);
    if (!body) return badJson();
    const parsed = parseDocumentInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const existing = latestDocuments(await repo.listClinicDocuments(staff.clinicId));
    if (existing.some((d) => d.key === parsed.value.key)) {
      return NextResponse.json({ error: "You already have a document with that name." }, { status: 409 });
    }
    const doc = await repo.saveClinicDocument(staff.clinicId, parsed.value);
    await auditForm(repo, staff, "clinic_document.created", "clinic_document", doc.id, {
      document_key: doc.key,
      version: doc.version,
      shared_with_assistant: doc.share_with_assistant,
    });
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return formErrorResponse(err, "Failed to save the document");
  }
}
