/**
 * POST /api/clinic/checkin/blocks  (owner/admin)  { title, description?, questions }
 * Creates one of the practice's own question blocks.
 */

import { NextRequest, NextResponse } from "next/server";
import { toEditorBlock } from "@/lib/checkin/forms-service";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";
import { LIMITS, parseQuestions } from "@/lib/checkin/questions";
import type { Json } from "@/lib/supabase/types";

export async function POST(request: NextRequest) {
  try {
    const { staff, repo } = await formAdmin(request);
    const body = await readJson(request);
    if (!body) return badJson();
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > LIMITS.title) {
      return NextResponse.json({ error: `Give the block a title (up to ${LIMITS.title} characters).` }, { status: 400 });
    }
    const description = typeof body.description === "string" ? body.description.trim().slice(0, LIMITS.description) : null;
    const parsed = parseQuestions(body.questions ?? []);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const row = await repo.createPracticeBlock(staff.clinicId, {
      title,
      description,
      questions: parsed.questions as unknown as Json,
    });
    await auditForm(repo, staff, "checkin_block.created", "checkin_block", row.id, { question_count: parsed.questions.length });
    return NextResponse.json({ block: toEditorBlock(row) }, { status: 201 });
  } catch (err) {
    return formErrorResponse(err, "Failed to create the block");
  }
}
