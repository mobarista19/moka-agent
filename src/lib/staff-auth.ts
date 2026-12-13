/**
 * Staff authentication resolver for dashboard API routes.
 *
 * - In live Supabase mode: requires `Authorization: Bearer <supabase_jwt>`,
 *   validates the user via Supabase Auth, and verifies active membership in
 *   `clinic_members` (RLS enforces clinic isolation on all subsequent queries).
 * - In local sandbox demo mode (`!isSupabaseConfigured()`): reads the explicit
 *   sandbox header `x-sandbox-clinic-id` (or defaults to Sandton Smile Dental)
 *   so the founder can test cross-clinic isolation and workflows immediately.
 */

import { NextRequest } from "next/server";
import { createStaffClient } from "./supabase/server";
import { isSupabaseConfigured, SANDBOX_CLINIC_IDS } from "./repo";
import type { StaffIdentity } from "./repo/types";

export class StaffAuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 401 | 403 = 401,
  ) {
    super(message);
    this.name = "StaffAuthError";
  }
}

export async function requireStaffIdentity(
  request: NextRequest,
  requiredRoles?: Array<StaffIdentity["role"]>,
): Promise<StaffIdentity> {
  if (!isSupabaseConfigured()) {
    const requestedClinicId = request.headers.get("x-sandbox-clinic-id")?.trim() || SANDBOX_CLINIC_IDS.dental;
    const requestedRole = (request.headers.get("x-sandbox-role")?.trim() || "owner") as StaffIdentity["role"];
    const validClinics = Object.values(SANDBOX_CLINIC_IDS) as string[];
    if (!validClinics.includes(requestedClinicId)) {
      throw new StaffAuthError("Unknown sandbox clinic", 403);
    }
    if (requiredRoles && !requiredRoles.includes(requestedRole)) {
      throw new StaffAuthError("Insufficient clinic role", 403);
    }
    return {
      userId:
        requestedClinicId === SANDBOX_CLINIC_IDS.dental
          ? "aaaa1111-1111-4111-8111-111111111111"
          : "bbbb2222-2222-4222-8222-222222222222",
      clinicId: requestedClinicId,
      memberId:
        requestedClinicId === SANDBOX_CLINIC_IDS.dental
          ? "cccc1111-1111-4111-8111-111111111111"
          : "dddd2222-2222-4222-8222-222222222222",
      role: requestedRole,
      displayName:
        requestedClinicId === SANDBOX_CLINIC_IDS.dental
          ? "Sandton Reception (Sandbox)"
          : "Soweto GP Admin (Sandbox)",
    };
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    throw new StaffAuthError("Missing staff authorization token", 401);
  }
  const accessToken = authHeader.slice(7).trim();
  if (!accessToken) {
    throw new StaffAuthError("Empty staff authorization token", 401);
  }

  const client = createStaffClient(accessToken);
  const { data: userData, error: userErr } = await client.auth.getUser(accessToken);
  if (userErr || !userData.user) {
    throw new StaffAuthError("Invalid or expired staff session", 401);
  }

  const { data: member, error: memberErr } = await client
    .from("clinic_members")
    .select("*")
    .eq("user_id", userData.user.id)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (memberErr || !member) {
    throw new StaffAuthError("No active clinic membership found", 403);
  }

  if (requiredRoles && !requiredRoles.includes(member.role)) {
    throw new StaffAuthError("Insufficient clinic role", 403);
  }

  return {
    userId: userData.user.id,
    clinicId: member.clinic_id,
    memberId: member.id,
    role: member.role,
    displayName: member.display_name ?? "Clinic Staff",
    accessToken,
  };
}
