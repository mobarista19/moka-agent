/**
 * Browser / staff Supabase client.
 *
 * Uses ONLY the public anon key plus the signed-in staff user's JWT, so every
 * query is filtered by Row-Level Security (Clinic A staff can never read Clinic B).
 * It must never be given the service-role key. This file is safe to import
 * from client components.
 */

import { createClient } from "@supabase/supabase-js";
import type { Database, MokaClient } from "./types";

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

function requirePublicEnv(): { url: string; anonKey: string } {
  // Next.js inlines NEXT_PUBLIC_* values only when referenced literally.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new SupabaseConfigError(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY (see .env.example)",
    );
  }
  return { url, anonKey };
}

let browserClient: MokaClient | null = null;

/** Singleton RLS-enforced client for the browser. */
export function createBrowserClient(): MokaClient {
  if (browserClient) return browserClient;
  const { url, anonKey } = requirePublicEnv();
  browserClient = createClient<Database>(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  return browserClient;
}
