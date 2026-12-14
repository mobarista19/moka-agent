/**
 * GET /api/icd10?q=<code or words>&limit=<1-50>
 *
 * Staff-only ICD-10 lookup for the reception dashboard. Reference only:
 * nothing is saved, the query is never logged or audited (it may name a
 * condition), and responses are not cached. Patient-facing routes never call
 * this.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  ICD10_DEFAULT_LIMIT,
  ICD10_MAX_QUERY_LENGTH,
  searchIcd10,
} from "@/lib/clinical/icd10";
import { getIcd10Dataset } from "@/lib/clinical/icd10-source";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  try {
    await requireStaffIdentity(request);
    const params = request.nextUrl.searchParams;
    const query = (params.get("q") ?? "").trim();
    if (query.length > ICD10_MAX_QUERY_LENGTH) {
      return NextResponse.json(
        { error: `Search is limited to ${ICD10_MAX_QUERY_LENGTH} characters.` },
        { status: 400, headers: NO_STORE },
      );
    }
    const limit = Number(params.get("limit") ?? ICD10_DEFAULT_LIMIT);
    const dataset = await getIcd10Dataset();
    const results = searchIcd10(dataset.entries, query, limit);
    return NextResponse.json(
      { source: dataset.kind, sourceLabel: dataset.label, results },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE });
    }
    return NextResponse.json({ error: "ICD-10 search failed" }, { status: 500, headers: NO_STORE });
  }
}
