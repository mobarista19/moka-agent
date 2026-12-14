/**
 * Short-lived booking state for one WhatsApp conversation.
 *
 * Only structured booking facts are kept (slot times the agent offered, the
 * slot the patient picked, the service, the name to book under). The patient's
 * own words are never stored, so nothing clinical can leak into this state.
 */

import type { AgentConversationStage, Json, WhatsAppAgentConversationRow } from "../supabase/types";

/** Meta's customer-service window: free-form replies are allowed for 24 hours. */
export const AGENT_STATE_TTL_MS = 24 * 60 * 60 * 1000;

export interface OfferedSlot {
  startsAt: string;
  endsAt: string;
}

export interface AgentState {
  stage: AgentConversationStage;
  /** Slots offered in the last reply, in the order they were listed. */
  offeredSlots: OfferedSlot[];
  /** Slot the patient picked, waiting for a name. */
  chosenSlot: OfferedSlot | null;
  serviceTypeId: string | null;
  /** Name to book under, once the patient has given one. */
  patientName: string | null;
  /** True once the AI disclosure has been sent in this conversation. */
  disclosed: boolean;
}

export function emptyAgentState(): AgentState {
  return {
    stage: "idle",
    offeredSlots: [],
    chosenSlot: null,
    serviceTypeId: null,
    patientName: null,
    disclosed: false,
  };
}

function isIsoString(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function readSlot(value: unknown): OfferedSlot | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isIsoString(v.startsAt) || !isIsoString(v.endsAt)) return null;
  return { startsAt: v.startsAt, endsAt: v.endsAt };
}

/** Rebuild state from a stored row, dropping anything malformed. */
export function agentStateFromRow(row: WhatsAppAgentConversationRow | null): AgentState {
  if (!row) return emptyAgentState();
  const raw = (typeof row.state_json === "object" && row.state_json !== null && !Array.isArray(row.state_json)
    ? row.state_json
    : {}) as Record<string, unknown>;
  const offered = Array.isArray(raw.offeredSlots)
    ? raw.offeredSlots.map(readSlot).filter((s): s is OfferedSlot => s !== null).slice(0, 3)
    : [];
  return {
    stage: row.stage,
    offeredSlots: offered,
    chosenSlot: readSlot(raw.chosenSlot),
    serviceTypeId: typeof raw.serviceTypeId === "string" ? raw.serviceTypeId : null,
    patientName: typeof raw.patientName === "string" ? raw.patientName : null,
    disclosed: raw.disclosed === true,
  };
}

export function agentStateToJson(state: AgentState): Json {
  return {
    offeredSlots: state.offeredSlots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })),
    chosenSlot: state.chosenSlot ? { startsAt: state.chosenSlot.startsAt, endsAt: state.chosenSlot.endsAt } : null,
    serviceTypeId: state.serviceTypeId,
    patientName: state.patientName,
    disclosed: state.disclosed,
  };
}
