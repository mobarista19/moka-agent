"use client";

import { useEffect, useRef, useState } from "react";
import {
  connectAudio,
  type AudioState,
  type BrowserGrant,
  type Line,
} from "@/lib/voice/browser";

export type Mode = "typed" | "audio" | "whatsapp";
type Phase =
  "Ready" | "Starting" | "Your turn" | "Ended" | "Unavailable" | AudioState;
type Status = {
  optionCount?: number;
  clockLabel?: string;
  busy?: boolean;
  outcome?: string;
  committed?: "callback" | "booked";
  revision: number;
  stage: string;
};
type Start = Status & {
  sessionId: string;
  reply: string;
  expiresAt: number;
  grant?: BrowserGrant;
  readOnly: boolean;
};
type Config = { audio: boolean; mode: string };
type Active = {
  id?: string;
  audio?: ReturnType<typeof connectAudio>;
  deadline?: ReturnType<typeof setTimeout>;
  poll?: ReturnType<typeof setInterval>;
};

async function api<T>(
  clinic: string,
  body: Record<string, unknown>,
  whatsapp = false,
): Promise<T> {
  const res = await fetch("/api/sandbox/" + (whatsapp ? "simulate" : "voice"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clinic, ...body }),
    cache: "no-store",
    keepalive: body.action === "end",
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Demo call unavailable.");
  return data;
}

function notifyDesk(clinic: string) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("moka:reception");
  channel.postMessage({ clinic });
  channel.close();
}

function message(err: unknown) {
  return err instanceof Error &&
    !(err instanceof TypeError) &&
    !(err instanceof DOMException)
    ? err.message
    : "Connection lost. Check the dashboard before trying again.";
}

export function useReception(
  clinic: string,
  mode: Mode,
  scenario: string,
  showTranscript: boolean,
) {
  const live = useRef<Active | null>(null);
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<Phase>("Ready");
  const [status, setStatus] = useState<Status>();
  const [muted, setMuted] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [number, setNumber] = useState("+27110008888");
  const [name, setName] = useState("Kagiso Maseko");
  const wa = mode === "whatsapp";

  function dispose() {
    const call = live.current;
    live.current = null;
    if (!call) return;
    clearTimeout(call.deadline);
    clearInterval(call.poll);
    call.audio?.stop();
    if (call.id)
      void api(clinic, { action: "end", sessionId: call.id })
        .then(() => notifyDesk(clinic))
        .catch(() => {});
  }
  function end(reason = "") {
    dispose();
    setMuted(false);
    setError(reason);
    setPhase("Ended");
    setLines([]);
  }

  useEffect(() => {
    let current = true;
    if (!wa)
      void api<Config>(clinic, { action: "config" })
        .then((data) => {
          if (current) setConfig(data);
        })
        .catch((err) => {
          if (current) {
            setPhase("Unavailable");
            setError(message(err));
          }
        });
    function exit() {
      end();
    }
    window.addEventListener("pagehide", exit);
    return () => {
      current = false;
      window.removeEventListener("pagehide", exit);
      dispose();
    };
    // The parent keys the entire surface by practice, mode and scenario.
  }, [clinic, wa]);

  function accept(data: Status) {
    setStatus(data);
    if (data.committed) notifyDesk(clinic);
  }
  function clear() {
    live.current?.audio?.clear();
    setLines([]);
  }
  function mute() {
    live.current?.audio?.mute(!muted);
    setMuted(!muted);
  }

  async function start(consent = false) {
    dispose();
    setStatus(undefined);
    setLines([]);
    setError("");
    setReadOnly(false);
    setMuted(false);
    const call: Active = {};
    live.current = call;
    const valid = () => live.current === call;
    setPhase("Starting");
    try {
      if (wa) {
        await api(
          clinic,
          {
            channel: "whatsapp",
            clinicSlug: clinic,
            callerPhoneE164: number,
            resetConversation: true,
          },
          true,
        );
        if (valid()) setPhase("Your turn");
        return;
      }
      const data = await api<Start>(clinic, {
        action: "start",
        mode,
        scenario,
        consent,
      });
      if (!valid()) {
        void api(clinic, { action: "end", sessionId: data.sessionId }).catch(
          () => {},
        );
        return;
      }
      accept(data);
      call.id = data.sessionId;
      call.deadline = setTimeout(
        () => {
          if (valid()) end("Demo session ended after ten minutes.");
        },
        Math.max(0, data.expiresAt - Date.now()),
      );
      if (mode === "typed") {
        setLines([{ role: "agent", content: data.reply }]);
        setPhase("Your turn");
        return;
      }
      if (!data.grant || !consent)
        throw new Error("Retell audio is unavailable.");
      setReadOnly(data.readOnly);
      setPhase("Connecting");
      const { RetellClient } = await import("retell-client-js-sdk");
      if (!valid()) return;
      call.audio = connectAudio(
        RetellClient,
        data.grant,
        data.sessionId,
        data.reply,
        showTranscript,
        {
          state: (next) => {
            if (valid()) setPhase(next);
          },
          transcript: (next) => {
            if (valid()) setLines(next);
          },
          ended: (reason) => {
            if (valid()) end(reason);
          },
        },
      );
      let polling = false;
      let revision = data.revision;
      call.poll = setInterval(async () => {
        if (!valid() || polling) return;
        polling = true;
        try {
          const next = await api<Status>(clinic, {
            action: "status",
            sessionId: call.id,
          });
          if (valid() && !next.busy && revision !== next.revision) {
            accept(next);
            revision = next.revision;
          }
        } catch (err) {
          if (valid()) end(message(err));
        } finally {
          polling = false;
        }
      }, 1200);
    } catch (err) {
      if (valid()) end(message(err));
    }
  }

  async function send(text: string) {
    const call = live.current;
    if (!call || phase !== "Your turn" || mode === "audio" || !text.trim())
      return;
    setLines((old) => [...old, { role: "user", content: text }]);
    setPhase("Thinking");
    try {
      let reply: string;
      if (wa) {
        const data = await api<{
          reply: string;
          createdAppointmentId?: string;
          createdCallbackId?: string;
        }>(
          clinic,
          {
            clinicSlug: clinic,
            channel: "whatsapp",
            callerName: name,
            callerPhoneE164: number,
            message: text,
            simulateAfterHours: scenario === "night",
          },
          true,
        );
        if (live.current !== call) return;
        reply = data.reply;
        accept({
          revision: 0,
          stage: "whatsapp",
          committed: data.createdAppointmentId
            ? "booked"
            : data.createdCallbackId
              ? "callback"
              : undefined,
        });
      } else {
        const data = await api<Status & { reply: string }>(clinic, {
          action: "turn",
          text,
          sessionId: call.id,
          revision: status?.revision,
        });
        if (live.current !== call) return;
        reply = data.reply;
        accept(data);
      }
      setLines((old) => [...old, { role: "agent", content: reply }]);
      setPhase("Your turn");
    } catch (err) {
      if (live.current === call) end(message(err));
    }
  }
  return {
    config,
    phase,
    status,
    lines,
    start,
    send,
    mute,
    muted,
    end,
    clear,
    error,
    readOnly,
    name,
    number,
    setName,
    setNumber,
  };
}
