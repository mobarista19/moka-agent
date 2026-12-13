/**
 * POST /api/cron/sla-escalations
 *
 * Runs every 5 minutes (secured by CRON_SECRET, or callable from the local
 * sandbox dashboard when Supabase is not configured).
 * Finds open callback requests past `response_due_at`, marks them `escalated`,
 * and records zero-PII audit events.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSystemRepository, isSupabaseConfigured } from "@/lib/repo";
import { safeEqual } from "@/lib/webhook-auth";

export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET ?? "";
  const provided =
    request.headers.get("x-cron-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";

  if (isSupabaseConfigured() || cronSecret.length > 0) {
    if (!cronSecret || !provided || !safeEqual(provided, cronSecret)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const repo = getSystemRepository("cron_sla");
  const nowIso = new Date().toISOString();
  const escalated = await repo.escalateOverdueCallbacks(nowIso);

  return NextResponse.json({
    ok: true,
    checkedAt: nowIso,
    escalatedCount: escalated.length,
    escalatedIds: escalated.map((c) => c.id),
  });
}
