/**
 * GET /api/clinic/checkin  (owner/admin)
 *
 * Everything the check-in form editor needs: the practice's forms (draft, what
 * is live, pending Moka updates, change count), its own blocks, its documents
 * and Moka's block registry.
 */

import { NextRequest, NextResponse } from "next/server";
import { formAdmin } from "@/lib/checkin/http";
import { formErrorResponse } from "@/lib/checkin/http";
import { loadEditorState } from "@/lib/checkin/forms-service";

export async function GET(request: NextRequest) {
  try {
    const { staff, repo } = await formAdmin(request);
    return NextResponse.json(await loadEditorState(repo, staff.clinicId));
  } catch (err) {
    return formErrorResponse(err, "Failed to load check-in forms");
  }
}
