/**
 * GET /api/callbacks — authenticated staff callback queue (clinic-isolated via RLS).
 */

import { NextRequest, NextResponse } from "next/server";
import { getStaffRepository } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";
import type { CallbackStatus, UrgencyFlag } from "@/lib/supabase/types";

export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaffIdentity(request);
    const repo = getStaffRepository(staff.accessToken);

    const status = (request.nextUrl.searchParams.get("status") || undefined) as CallbackStatus | undefined;
    const urgencyFlag = (request.nextUrl.searchParams.get("urgencyFlag") || undefined) as UrgencyFlag | undefined;
    const afterHoursParam = request.nextUrl.searchParams.get("isAfterHours");
    const isAfterHours =
      afterHoursParam === "true" ? true : afterHoursParam === "false" ? false : undefined;

    const callbacks = await repo.listCallbacks(staff.clinicId, { status, urgencyFlag, isAfterHours });
    return NextResponse.json({ clinicId: staff.clinicId, mode: repo.mode, callbacks });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: "Failed to load callbacks" }, { status: 500 });
  }
}
