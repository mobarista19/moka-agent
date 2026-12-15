/**
 * POST /api/clinic/checkin/preset  (owner/admin)  { practiceType }
 *
 * Fills the first-visit DRAFT from a practice-type preset (GP, psychologist /
 * therapist, dentist, physiotherapist). Blocks and documents the practice
 * already has are reused, never overwritten. Nothing goes live until Publish.
 */

import { NextRequest, NextResponse } from "next/server";
import { applyPreset, loadEditorState } from "@/lib/checkin/forms-service";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";
import { isPracticeType } from "@/lib/checkin/presets";

export async function POST(request: NextRequest) {
  try {
    const { staff, repo } = await formAdmin(request);
    const body = await readJson(request);
    if (!body) return badJson();
    if (!isPracticeType(body.practiceType)) {
      return NextResponse.json({ error: "Choose GP, psychologist / therapist, dentist or physiotherapist." }, { status: 400 });
    }
    const row = await applyPreset(repo, staff.clinicId, body.practiceType);
    await auditForm(repo, staff, "checkin_form.preset_applied", "checkin_form", row.id, { practice_type: body.practiceType });
    return NextResponse.json(await loadEditorState(repo, staff.clinicId));
  } catch (err) {
    return formErrorResponse(err, "Failed to apply the preset");
  }
}
