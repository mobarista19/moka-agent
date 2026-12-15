import type { RetellClient, WebCallSession } from "retell-client-js-sdk";

export type AudioState = "Connecting" | "Listening" | "Thinking" | "Speaking";
export type Line = { role: "agent" | "user"; content: string };
export interface BrowserGrant {
  agentId: string;
  key: string;
  version: number;
}
interface Hooks {
  state: (next: AudioState) => void;
  transcript: (lines: Line[]) => void;
  ended: (reason?: string) => void;
}

/** Browser half of the Retell adapter. Never import server config or raw webhook helpers here. */
export function connectAudio(
  Client: typeof RetellClient,
  grant: BrowserGrant,
  id: string,
  opening: string,
  transcript: boolean,
  hooks: Hooks,
) {
  const client = new Client({ key: grant.key });
  let finished = false;
  let call: WebCallSession;
  let hidden = new Set<string>();
  let currentIds: string[] = [];
  const stop = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    void call?.end().catch(() => call.disconnect());
  };
  function fail(reason?: string) {
    if (finished) return;
    stop();
    hooks.ended(reason);
  }
  const timeout = setTimeout(
    () => fail("Audio did not connect. Retry or switch to a typed test."),
    30_000,
  );
  const interrupted =
    "The voice connection ended unexpectedly. Check the dashboard before retrying.";
  try {
    call = client.createWebCall({
      agent_id: grant.agentId,
      agent_version: grant.version,
      metadata: { mokaSession: id },
      retell_llm_dynamic_variables: { moka_opening: opening },
      transcript,
      hooks: {
        onStatus: (status) => {
          if (finished || status !== "live") return;
          clearTimeout(timeout);
          hooks.state(call?.isAgentTalking ? "Speaking" : "Listening");
        },
        // The SDK transport owns playback, barge-in and cancellation of interrupted audio.
        onAgentStartTalking: () => {
          if (!finished) hooks.state("Speaking");
        },
        onAgentStopTalking: () => {
          if (!finished) hooks.state("Listening");
        },
        onUpdate: (update) => {
          if (!finished && update.transcript?.at(-1)?.role === "user")
            hooks.state("Thinking");
        },
        onTranscript: (items) => {
          if (finished || !transcript) return;
          const lines: Line[] = [];
          currentIds = [];
          for (const item of items) {
            if (item.role !== "agent" && item.role !== "user") continue;
            currentIds.push(item.id);
            if (!hidden.has(item.id))
              lines.push({ role: item.role, content: item.content });
          }
          hooks.transcript(lines);
        },
        onError: (err) =>
          fail(
            /NotAllowed|permission|denied|microphone/i.test(
              err.name + " " + err.message,
            )
              ? "Microphone access was blocked. Allow it in your browser and retry, or use a typed test."
              : interrupted,
          ),
        onEnd: (event) =>
          fail(
            event?.disconnection_reason?.startsWith("error_")
              ? interrupted
              : undefined,
          ),
      },
    });
  } catch {
    clearTimeout(timeout);
    throw new Error("Unable to start Retell audio. Try a typed test.");
  }
  return {
    stop,
    mute: (value: boolean) => {
      if (!finished) value ? call.mute() : call.unmute();
    },
    clear: () => {
      hidden = new Set(currentIds);
    },
  };
}
