/**
 * PUT / DELETE /api/clinic/checkin/blocks/[id]  (owner/admin)
 *
 * Edits or deletes one of the practice's own blocks. A published form keeps
 * its own snapshot of the block, so neither changes what patients see until the
 * form is published again. A deleted block must be removed from drafts before
 * they can be published.
 */

import { NextRequest, NextResponse } from "next/server";
import { toEditorBlock } from "@/lib/checkin/forms-service";
import { auditForm, badJson, formAdmin, formErrorResponse, readJson } from "@/lib/checkin/http";
import { LIMITS, parseQuestions } from "@/lib/checkin/questions";
import type { Json } from "@/lib/supabase/types";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, context: Ctx) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { id } = await context.params;
    const body = await readJson(request);
    if (!body) return badJson();
    const patch: { title?: string; description?: string | null; questions?: Json } = {};
    if (body.title !== undefined) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > LIMITS.title) {
        return NextResponse.json({ error: `Give the block a title (up to ${LIMITS.title} characters).` }, { status: 400 });
      }
      patch.title = title;
    }
    if (body.description !== undefined) {
      patch.description = typeof body.description === "string" ? body.description.trim().slice(0, LIMITS.description) || null : null;
    }
    if (body.questions !== undefined) {
      const parsed = parseQuestions(body.questions);
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
      patch.questions = parsed.questions as unknown as Json;
    }
    const row = await repo.updatePracticeBlock(staff.clinicId, id, patch);
    if (!row) return NextResponse.json({ error: "Block not found" }, { status: 404 });
    await auditForm(repo, staff, "checkin_block.updated", "checkin_block", row.id);
    return NextResponse.json({ block: toEditorBlock(row) });
  } catch (err) {
    return formErrorResponse(err, "Failed to update the block");
  }
}

export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const { staff, repo } = await formAdmin(request);
    const { id } = await context.params;
    const removed = await repo.deletePracticeBlock(staff.clinicId, id);
    if (!removed) return NextResponse.json({ error: "Block not found" }, { status: 404 });
    await auditForm(repo, staff, "checkin_block.deleted", "checkin_block", id);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return formErrorResponse(err, "Failed to delete the block");
  }
}
