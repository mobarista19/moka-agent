/**
 * PUT /api/clinic/checkin/forms/[key]  (owner/admin)
 *
 * Saves the DRAFT of a form (creating it when new). Nothing a patient sees
 * changes until the form is published. { draft, name?, practiceType? }
 */

import { NextRequest, NextResponse } from "next/server";
import { FORM_KEY_RE, parseDefinition, STANDARD_FORM_NAMES, validateFormName } from "@/lib/checkin/form";
import { loadEditorState } from "@/lib/checkin/forms-service";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";
import { isPracticeType } from "@/lib/checkin/presets";
import type { Json } from "@/lib/supabase/types";

export async function PUT(request: NextRequest, context: { params: Promise<{ key: string }> }) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { key } = await context.params;
    if (!FORM_KEY_RE.test(key)) return NextResponse.json({ error: "That form key is not valid." }, { status: 400 });
    const body = await readJson(request);
    if (!body) return badJson();

    const blocks = await repo.listPracticeBlocks(staff.clinicId);
    const parsed = parseDefinition(body.draft, new Set(blocks.map((b) => b.id)));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const existing = (await repo.listCheckinForms(staff.clinicId)).find((f) => f.key === key);
    let name: string | undefined;
    if (body.name !== undefined) {
      const n = validateFormName(body.name);
      if (!n) return NextResponse.json({ error: "Give the form a name (up to 80 characters)." }, { status: 400 });
      name = n;
    } else if (!existing) {
      name = STANDARD_FORM_NAMES[key] ?? key;
    }
    const practiceType =
      body.practiceType === null ? null : isPracticeType(body.practiceType) ? body.practiceType : undefined;

    const row = await repo.saveCheckinFormDraft(staff.clinicId, {
      key,
      name,
      practiceType,
      draft: parsed.definition as unknown as Json,
    });
    await auditForm(repo, staff, existing ? "checkin_form.draft_saved" : "checkin_form.created", "checkin_form", row.id, {
      form_key: key,
    });
    const state = await loadEditorState(repo, staff.clinicId);
    return NextResponse.json({ form: state.forms.find((f) => f.key === key) });
  } catch (err) {
    return formErrorResponse(err, "Failed to save the form");
  }
}
