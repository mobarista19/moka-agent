/**
 * Small in-memory sliding-window limiter for the public check-in endpoints.
 *
 * The repo has no limiter for the public booking routes, so this is a simple
 * one. Per server instance only: on serverless hosting each instance counts
 * separately, so move this to a shared store (Redis / Supabase) before relying
 * on it at scale.
 */

const WINDOW_MS = 15 * 60_000;
const hits = new Map<string, number[]>();

/** Returns true when the call is allowed and records it; false when over the limit. */
export function allowCheckInAttempt(key: string, max: number, now: number = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  // Keep memory bounded.
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

export function resetCheckInRateLimits(): void {
  hits.clear();
}

export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

/** Lookups: per clinic + IP, and per clinic + target ID so one number can't be brute-forced from many IPs. */
export const LOOKUP_LIMITS = { perIp: 8, perTarget: 5 } as const;
export const SUBMIT_LIMIT_PER_IP = 10;
