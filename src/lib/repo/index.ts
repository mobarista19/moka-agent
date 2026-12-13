import { createClient } from "@supabase/supabase-js";
import { createServiceRoleClient, createStaffClient } from "../supabase/server";
import type { Database } from "../supabase/types";
import type { VerifiedWebhookProof } from "../webhook-auth";
import { getDemoRepository } from "./demo-store";
import { SupabaseRepository } from "./supabase";
import type { MokaRepository } from "./types";

/**
 * True when Supabase credentials are configured and not placeholders.
 * Otherwise falls back to the local fictional sandbox demo store so the
 * founder can test everything immediately without paying for external accounts.
 */
export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return false;
  if (url.includes("your-project-ref")) return false;
  if (process.env.MOKA_DEMO_MODE === "true") return false;
  return true;
}

/** RLS-enforced repository for authenticated staff dashboard routes. */
export function getStaffRepository(accessToken?: string): MokaRepository {
  if (!isSupabaseConfigured()) {
    return getDemoRepository();
  }
  if (!accessToken) {
    throw new Error("Staff access token required when Supabase is configured");
  }
  return new SupabaseRepository(createStaffClient(accessToken));
}

/** Service-role repository strictly gated behind a verified webhook proof. */
export function getWebhookRepository(proof: VerifiedWebhookProof): MokaRepository {
  if (!isSupabaseConfigured()) {
    return getDemoRepository();
  }
  return new SupabaseRepository(createServiceRoleClient(proof));
}

/**
 * Scoped server repository for public booking pages (reads non-PII slot grids
 * and writes atomic appointments) and the secret-authenticated SLA cron job.
 */
export function getSystemRepository(purpose: "public_booking" | "cron_sla"): MokaRepository {
  if (!isSupabaseConfigured()) {
    return getDemoRepository();
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(`Missing Supabase server config for ${purpose}`);
  }
  const client = createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return new SupabaseRepository(client);
}

export * from "./types";
export { getDemoRepository, SANDBOX_CLINIC_IDS, SANDBOX_SERVICE_IDS } from "./demo-store";
