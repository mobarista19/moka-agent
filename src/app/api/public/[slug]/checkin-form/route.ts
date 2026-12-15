/**
 * GET /api/public/[slug]/checkin-form  (public)
 *
 * The clinic's PUBLISHED check-in forms, as the QR check-in reads them: section
 * order, which sections are on, the practice's own blocks and the documents to
 * sign. A clinic with nothing published gets the standard GP form
 * (`isDefault: true`). Drafts, other clinic data and patient data are never
 * returned.
 */

import { NextRequest, NextResponse } from "next/server";
import { loadCheckInForms } from "@/lib/checkin/forms-service";
import { getSystemRepository } from "@/lib/repo";

export async function GET(_request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const repo = getSystemRepository("public_booking");
  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic) return NextResponse.json({ error: "Clinic not found" }, { status: 404 });
  const forms = await loadCheckInForms(repo, clinic.id);
  return NextResponse.json({ forms }, { headers: { "Cache-Control": "no-store" } });
}
