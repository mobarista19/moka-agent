/**
 * POST /api/checkin  (public, unauthenticated)
 *
 * Creates the walk-in from the QR self check-in flow. Modes:
 *  - "first" / "child": full intake, validated server-side against the clinic's
 *    PUBLISHED form (the GP default when it has none).
 *  - "returning": re-verified with ID + last 4 cellphone digits, optional edits.
 * Returns only the queue position and first name. Never returns stored details.
 */

import { NextRequest, NextResponse } from "next/server";
import { checkLookupLimits, checkSubmitLimit, LOOKUP_RATE_LIMITED } from "@/lib/checkin/guard";
import { formForMode } from "@/lib/checkin/form";
import { loadCheckInForms } from "@/lib/checkin/forms-service";
import {
  GENERIC_LOOKUP_ERROR,
  findVerifiedPatient,
  submitFirstVisit,
  submitReturning,
} from "@/lib/checkin/service";
import { normaliseLookupId, validateFirstVisit } from "@/lib/checkin/validate";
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

  const mode = body.mode;
  try {
    if (mode === "returning") {
      if (!checkLookupLimits(clinic.id, request.headers, normaliseLookupId(body.idNumber))) {
        return NextResponse.json({ error: LOOKUP_RATE_LIMITED }, { status: 429 });
      }
      const patient = await findVerifiedPatient(repo, clinic.id, body.idNumber, body.phoneLast4);
      if (!patient) return NextResponse.json({ error: GENERIC_LOOKUP_ERROR }, { status: 404 });
      const form = formForMode(await loadCheckInForms(repo, clinic.id), "returning");
      const outcome = await submitReturning(repo, clinic, patient, body, form);
      if (!outcome.ok) return NextResponse.json({ error: outcome.error, field: outcome.field }, { status: outcome.status });
      return NextResponse.json({ checkedIn: true, ...outcome.result }, { status: 201 });
    }

    if (mode !== "first" && mode !== "child") {
      return NextResponse.json({ error: "Choose how you are checking in." }, { status: 400 });
    }
    if (!checkSubmitLimit(clinic.id, request.headers)) {
      return NextResponse.json({ error: LOOKUP_RATE_LIMITED }, { status: 429 });
    }
    // The form is read here, not taken from the client: the published form is the only source of truth.
    const form = formForMode(await loadCheckInForms(repo, clinic.id), mode);
    const valid = validateFirstVisit(body, mode, new Date(), form);
    if (!valid.ok) return NextResponse.json({ error: valid.error, field: valid.field }, { status: 400 });
    const result = await submitFirstVisit(repo, clinic, valid.value);
    return NextResponse.json({ checkedIn: true, ...result }, { status: 201 });
  } catch {
    // Never echo internals: they could contain submitted details.
    return NextResponse.json({ error: "We could not check you in. Please ask at the desk." }, { status: 500 });
  }
}
