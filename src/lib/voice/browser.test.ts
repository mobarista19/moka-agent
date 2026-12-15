import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SessionHooks,
  RetellClient,
  WebCallOptions,
  LiveCallUtterance,
} from "retell-client-js-sdk";
import { connectAudio } from "./browser";

function device(transcript = true) {
  const transport = {
    mute: vi.fn(),
    unmute: vi.fn(),
    end: vi.fn(async () => {}),
    disconnect: vi.fn(),
  };
  let events: SessionHooks = {};
  const start = vi.fn((options: WebCallOptions) => {
    events = options.hooks!;
    return transport;
  });
  class FakeClient {
    createWebCall = start;
  }
  const hooks = { state: vi.fn(), ended: vi.fn(), transcript: vi.fn() };
  const audio = connectAudio(
    FakeClient as unknown as typeof RetellClient,
    { key: "public_key_mock", agentId: "agent_demo", version: 4 },
    "one-session",
    "Hi from Moka",
    transcript,
    hooks,
  );
  return { start, audio, transport, events, hooks };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("browser microphone adapter without media or network", () => {
  it("binds the session and a single opening, supports mute and releases on disconnect", () => {
    const { start, audio, transport, events, hooks } = device();
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { mokaSession: "one-session" },
        agent_version: 4,
        retell_llm_dynamic_variables: { moka_opening: "Hi from Moka" },
      }),
    );
    events.onStatus!("live");
    events.onAgentStartTalking!();
    events.onAgentStopTalking!();
    expect(hooks.state.mock.calls.flat()).toEqual([
      "Listening",
      "Speaking",
      "Listening",
    ]);
    audio.mute(true);
    audio.mute(false);
    expect(transport.mute).toHaveBeenCalledOnce();
    expect(transport.unmute).toHaveBeenCalledOnce();
    audio.stop();
    audio.stop();
    events.onAgentStartTalking!();
    expect(transport.end).toHaveBeenCalledOnce();
    expect(hooks.state).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("handles mic denial and does not overwrite it with a late close event", () => {
    const { transport, events, hooks } = device();
    events.onError!(new Error("Permission denied"));
    events.onEnd!({});
    expect(hooks.ended).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/microphone access/i),
    );
    expect(transport.end).toHaveBeenCalledOnce();
  });

  it("explains a transport outage and aborts a hung connection", () => {
    const fault = device();
    fault.events.onEnd!({ disconnection_reason: "error_no_audio_received" });
    expect(fault.hooks.ended).toHaveBeenCalledWith(
      expect.stringContaining("unexpectedly"),
    );
    const hung = device();
    vi.advanceTimersByTime(30001);
    expect(hung.transport.end).toHaveBeenCalledOnce();
    expect(hung.hooks.ended).toHaveBeenCalledWith(
      expect.stringContaining("did not connect"),
    );
  });

  it("redacts tool calls and keeps cleared lines out of later SDK snapshots", () => {
    const user: LiveCallUtterance = {
      id: "first",
      role: "user",
      content: "Hello",
      time_sec: 0,
    };
    const tool: LiveCallUtterance = {
      id: "tool",
      role: "tool_call_result",
      tool_call_id: "x",
      content: "private",
      successful: true,
      time_sec: 1,
    };
    const next: LiveCallUtterance = {
      id: "second",
      role: "agent",
      content: "Hi",
      time_sec: 2,
    };
    const { events, hooks, audio } = device();
    events.onTranscript!([user, tool], []);
    expect(hooks.transcript).toHaveBeenCalledWith([
      { role: "user", content: "Hello" },
    ]);
    audio.clear();
    events.onTranscript!([user, tool, next], []);
    expect(hooks.transcript).toHaveBeenLastCalledWith([
      { role: "agent", content: "Hi" },
    ]);
    audio.stop();
    const off = device(false);
    off.events.onTranscript!([user], []);
    expect(off.hooks.transcript).not.toHaveBeenCalled();
    off.audio.stop();
  });
});
