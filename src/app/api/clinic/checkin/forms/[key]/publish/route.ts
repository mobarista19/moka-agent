/**
 * POST /api/clinic/checkin/forms/[key]/publish  (owner/admin)
 *
 * Turns the draft into the live form: the blocks and the documents it uses are
 * snapshotted, so later edits to them wait for the next Publish. 422 lists what
 * is missing.
 */

import { NextRequest, NextResponse } from "next/server";
import { loadEditorState, publishForm } from "@/lib/checkin/forms-service";
import { auditForm, formAdmin, formErrorResponse } from "@/lib/checkin/http";

export async function POST(request: NextRequest, context: { params: Promise<{ key: string }> }) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { key } = await context.params;
    const outcome = await publishForm(repo, staff.clinicId, key);
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.errors[0], errors: outcome.errors }, { status: outcome.status });
    }
    await auditForm(repo, staff, "checkin_form.published", "checkin_form", outcome.form.id, {
      form_key: key,
      version: outcome.form.published_version,
    });
    const state = await loadEditorState(repo, staff.clinicId);
    return NextResponse.json({ form: state.forms.find((f) => f.key === key) });
  } catch (err) {
    return formErrorResponse(err, "Failed to publish the form");
  }
}
