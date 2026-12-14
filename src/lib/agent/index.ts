/**
 * Entry point for the WhatsApp agent. Picks the brain from the environment:
 *
 *   ANTHROPIC_API_KEY + MOKA_AGENT_MODEL set -> language model brain, with the
 *                                               keyword rules brain as fallback
 *   otherwise                                -> keyword rules brain only
 *
 * The rules brain needs no key, so the demo, the simulator and the tests run
 * without any outside service.
 */

import { AnthropicBrain, isAnthropicBrainConfigured } from "./anthropic-brain";
import { type AgentBrain, RulesBrain } from "./brain";

export { runAgentTurn, buildWhatsAppDisclosure, type AgentTurnInput, type AgentTurnResult, type AgentOutcome } from "./agent";
export { RulesBrain, type AgentBrain, type BrainDecision, type BrainInput } from "./brain";

let cached: { key: string; brain: AgentBrain } | null = null;

export function getAgentBrain(): AgentBrain {
  const key = isAnthropicBrainConfigured() ? `anthropic:${process.env.MOKA_AGENT_MODEL}` : "rules";
  if (cached && cached.key === key) return cached.brain;
  let brain: AgentBrain;
  try {
    brain = key === "rules" ? new RulesBrain() : new AnthropicBrain();
  } catch {
    brain = new RulesBrain();
  }
  cached = { key, brain };
  return brain;
}
