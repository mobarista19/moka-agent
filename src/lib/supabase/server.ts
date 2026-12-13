/**
 * Server-side Supabase clients. Two deliberately different doors:
 *
 *  1. createStaffClient(accessToken)   - RLS-enforced. Acts AS the signed-in staff
 *     member (their JWT), so Postgres policies isolate clinics. Use for dashboard
 *     routes (/api/callbacks, /api/clinic/settings, ...).
 *
 *  2. createServiceRoleClient(proof)   - BYPASSES RLS. Only callable with a
 *     `VerifiedWebhookProof`, which can only come from `requireVerified(...)`
 *     after a Twilio / Retell / Meta signature check passed. Callers must then
 *     resolve the clinic from server-stored provider IDs, never from the payload.
 *
 * Never import this file from a client component: it reads the service-role key.
 */

import { createClient } from "@supabase/supabase-js";
import type { VerifiedWebhookProof } from "../webhook-auth";
import { SupabaseConfigError } from "./client";
import type { Database, MokaClient } from "./types";

function assertServerRuntime(): void {
  if (typeof window !== "undefined") {
    throw new SupabaseConfigError("supabase/server must never run in the browser");
  }
}

/** RLS-enforced client acting as the signed-in staff member. */
export function createStaffClient(accessToken: string): MokaClient {
  assertServerRuntime();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new SupabaseConfigError("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY");
  }
  if (!accessToken) {
    throw new SupabaseConfigError("A staff access token is required");
  }
  return createClient<Database>(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Service-role client for verified webhook handlers only.
 * The `proof` argument is the compile-time guarantee that a signature check ran.
 */
export function createServiceRoleClient(proof: VerifiedWebhookProof): MokaClient {
  assertServerRuntime();
  if (!proof || !proof.provider) {
    throw new SupabaseConfigError("A verified webhook proof is required");
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new SupabaseConfigError("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
