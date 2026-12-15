import type { ClinicRow } from "../supabase/types";
import { VOICE_RETENTION_DAYS } from "./adapter";

/** Only these two demo practices may ever be associated with a browser grant. */
export function webAgent(slug: string) {
  const gp = process.env.RETELL_GP_AGENT_ID;
  const dental = process.env.RETELL_DENTAL_AGENT_ID;
  const id =
    slug === "soweto-family-gp"
      ? gp
      : slug === "sandton-smile-dental"
        ? dental
        : undefined;
  if (
    !id ||
    id.startsWith("agent_sandbox_") ||
    gp === dental ||
    !/^agent_[\w-]+$/.test(id)
  )
    return;
  if (
    process.env.RETELL_WEB_ENABLED !== "true" ||
    !process.env.RETELL_API_KEY ||
    !process.env.RETELL_WEB_PUBLIC_KEY?.startsWith("public_key_")
  )
    return;
  return id;
}

/** Approved test agents only. A local switch alone is insufficient. No calls are placed here. */
export async function browserGrant(clinic: ClinicRow) {
  const id = webAgent(clinic.slug);
  if (
    !id ||
    !clinic.is_sandbox ||
    !clinic.has_voice_ai ||
    process.env.MOKA_DEMO_MODE !== "true"
  )
    return;
  const hook = process.env.RETELL_WEBHOOK_ORIGIN;
  if (!hook || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(hook)) return;
  const result = await fetch("https://api.retellai.com/get-agent/" + id, {
    headers: { Authorization: "Bearer " + process.env.RETELL_API_KEY },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) return;
  const agent = await result.json();
  if (
    agent.agent_id !== id ||
    agent.data_storage_setting !== "basic_attributes_only" ||
    !Number.isInteger(agent.data_storage_retention_days) ||
    agent.data_storage_retention_days < 1 ||
    agent.data_storage_retention_days > VOICE_RETENTION_DAYS ||
    agent.recording_enabled === true ||
    (agent.interruption_sensitivity != null &&
      !(
        agent.interruption_sensitivity > 0 &&
        agent.interruption_sensitivity <= 1
      )) ||
    !Number.isInteger(agent.max_call_duration_ms) ||
    agent.max_call_duration_ms <= 0 ||
    agent.max_call_duration_ms > 600_000 ||
    agent.webhook_url !== hook + "/api/webhooks/retell/events" ||
    !Number.isInteger(agent.version) ||
    !Array.isArray(agent.webhook_events) ||
    !["call_started", "call_ended", "transcript_updated"].every((name) =>
      agent.webhook_events.includes(name),
    )
  )
    return;
  return {
    agentId: id,
    version: agent.version as number,
    key: process.env.RETELL_WEB_PUBLIC_KEY!,
  };
}
