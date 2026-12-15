/**
 * POST /api/checkin/lookup  (public, unauthenticated)
 *
 * Returning-patient check: ID/passport number plus the last 4 digits of the
 * cellphone on file. On success returns ONLY masked values, the first name and
 * whether the POPIA consent needs re-signing. "Not found" and "wrong digits"
 * return the identical generic error, and lookups are rate-limited per clinic
 * and IP and per clinic and target ID.
 */

import { NextRequest, NextResponse } from "next/server";
import { checkLookupLimits, LOOKUP_RATE_LIMITED } from "@/lib/checkin/guard";
import { GENERIC_LOOKUP_ERROR, findVerifiedPatient, summariseForReturning } from "@/lib/checkin/service";
import { formForMode } from "@/lib/checkin/form";
import { loadCheckInForms } from "@/lib/checkin/forms-service";
import { normaliseLookupId } from "@/lib/checkin/validate";
import { getSystemRepository } from "@/lib/repo";

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const slug = typeof body.slug === "string" ? body.slug : "";
  const repo = getSystemRepository("public_booking");
  const clinic = slug ? await repo.getClinicBySlug(slug) : null;
  if (!clinic) return NextResponse.json({ error: "Clinic not found" }, { status: 404 });

  if (!checkLookupLimits(clinic.id, request.headers, normaliseLookupId(body.idNumber))) {
    return NextResponse.json({ error: LOOKUP_RATE_LIMITED }, { status: 429 });
  }

  const patient = await findVerifiedPatient(repo, clinic.id, body.idNumber, body.phoneLast4);
  if (!patient) return NextResponse.json({ error: GENERIC_LOOKUP_ERROR }, { status: 404 });

  const form = formForMode(await loadCheckInForms(repo, clinic.id), "returning");
  const summary = await summariseForReturning(repo, clinic.id, patient, form);
  return NextResponse.json({ patient: summary });
}
