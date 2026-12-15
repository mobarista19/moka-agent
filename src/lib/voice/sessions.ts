import { createHash, randomUUID } from "node:crypto";
import { getDemoRepository } from "../repo/demo-store";
import type { ClinicRow, CallOutcome } from "../supabase/types";
import { isVoiceAfterHours } from "./conversation-hours";
import {
  addDaysSast,
  formatSastLabel,
  sastDateOf,
  sastToUtc,
  weekdayOf,
} from "../timezone";
import {
  isVoiceEmergency,
  createConversation,
  voiceTurn,
  type Conversation,
  type VoiceReply,
} from "./conversation";
import type { ProviderInput } from "./provider";
import { browserGrant, webAgent } from "./retell-config";

type Scenario = "now" | "walkthrough" | "night" | "callback";
interface Session {
  id: string;
  clinicId: string;
  slug: string;
  agentId?: string;
  agentVersion?: number;
  callId?: string;
  scenario: Scenario;
  conversation: Conversation;
  created: number;
  started?: number;
  closed?: boolean;
  urgent: boolean;
  busy: boolean;
  revision: number;
  previousReply?: string; // SHA-256 of the last read-back, never the spoken text
  previousTurns?: string;
  latestObserved: number;
  result?: VoiceReply["outcome"];
  committed?: "booked" | "callback";
  afterHours: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const TTL = 10 * 60_000;
const globalStore = globalThis as typeof globalThis & {
  mokaVoice?: { sessions: Map<string, Session>; starts: number[] };
};
const { sessions, starts } = (globalStore.mokaVoice ??= {
  sessions: new Map<string, Session>(),
  starts: [] as number[],
});
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const speechHash = (text: string) =>
  hash(text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
const response = (body: Record<string, unknown>, status = 200) => ({
  status,
  body,
});
const deny = (error: string, status = 403) => response({ error }, status);
const stale = () =>
  deny(
    "This turn is no longer current. Check the outcome before trying again.",
    409,
  );
// Tombstones acknowledge late signed lifecycle events without retaining contact or speech.
const retired = new Map<
  string,
  { clinicId: string; durationSet: boolean; until: number }
>();
function lifecycleKey(session: string, agent: string, call: string) {
  return hash(JSON.stringify([session, agent, call]));
}
const unavailable = () =>
  deny(
    "Voice requires demo mode and the practice’s Voice AI add-on. WhatsApp remains separate.",
  );

async function allowed(slug: string) {
  if (
    process.env.MOKA_DEMO_MODE !== "true" ||
    !["soweto-family-gp", "sandton-smile-dental"].includes(slug)
  )
    return;
  const clinic = await getDemoRepository().getClinicBySlug(slug);
  if (clinic?.is_sandbox && clinic.has_voice_ai) return clinic;
}

function clock(scenario: Scenario, started = Date.now()) {
  // Freeze simulated days across midnight. The dashboard uses wall time for SLA alerts.
  let day = sastDateOf(new Date(started));
  if (scenario === "night") return sastToUtc(day, 23 * 60 + 15);
  if (scenario !== "walkthrough") return new Date();
  // Use the next 09:00 so a request made in the afternoon is never born overdue.
  if (sastToUtc(day, 9 * 60).getTime() < started) day = addDaysSast(day, 1);
  while (weekdayOf(day) === 0 || weekdayOf(day) === 6)
    day = addDaysSast(day, 1);
  return sastToUtc(day, 9 * 60);
}

function current(s: Session) {
  return !s.closed && sessions.get(s.id) === s && Date.now() < s.created + TTL;
}

async function close(s: Session, duration?: number) {
  if (s.closed) return;
  s.closed = true;
  sessions.delete(s.id);
  clearTimeout(s.timer);
  const language = s.conversation.language;
  s.conversation = createConversation();
  if (!s.started || !s.callId) return;
  if (s.agentId) {
    for (const [key, record] of retired)
      if (record.until < Date.now()) retired.delete(key);
    retired.set(lifecycleKey(s.id, s.agentId, s.callId), {
      clinicId: s.clinicId,
      durationSet: duration !== undefined,
      until: Date.now() + TTL,
    });
  }
  const outcome: CallOutcome | null = s.urgent
    ? "emergency_referred"
    : s.committed === "callback"
      ? "callback_requested"
      : s.committed || s.result === "answered"
        ? null
        : s.result === "declined"
          ? "declined_ai"
          : s.result === "unknown"
            ? "failed"
            : "dropped";
  await getDemoRepository().upsertCallLog({
    clinicId: s.clinicId,
    externalCallId: s.callId,
    channel: "voice_ai",
    outcome,
    detectedLanguage: language,
    codeSwitchingDetected: language === "mixed",
    aiDisclosed: true,
    emergencyTriggered: s.urgent,
    isAfterHours: s.afterHours,
    startedAt: new Date(s.started).toISOString(),
    endedAt: new Date().toISOString(),
    durationSeconds: Math.round((duration ?? Date.now() - s.started) / 1000),
  });
}

async function run(
  s: Session,
  clinic: ClinicRow,
  text: string,
  canWrite: boolean,
) {
  const state = s.conversation;
  const urgent = isVoiceEmergency(text);
  if (urgent) s.urgent = true;
  const revision = ++s.revision;
  const isActive = () =>
    current(s) &&
    revision === s.revision &&
    !s.urgent &&
    (!s.agentId || s.latestObserved < revision);
  const turn = await voiceTurn({
    repo: getDemoRepository(),
    clinic:
      s.scenario === "callback"
        ? { ...clinic, booking_mode: "callback_queue" }
        : clinic,
    callId: s.callId ?? s.id,
    now: clock(s.scenario, s.created),
    state,
    text,
    canWrite: canWrite && !s.committed,
    isActive,
  });
  if (turn.outcome === "booked" || turn.outcome === "callback")
    s.committed = turn.outcome;
  if (turn.outcome === "emergency") s.urgent = true;
  if (turn.outcome || !s.committed) s.result = turn.outcome;
  if (revision === s.revision) s.previousReply = speechHash(turn.reply);
  return turn;
}

function info(s: Session) {
  return {
    revision: s.revision,
    stage: s.conversation.stage,
    optionCount: s.conversation.offered.length,
    clockLabel: formatSastLabel(clock(s.scenario, s.created)),
    outcome: s.urgent ? "emergency" : (s.committed ?? s.result),
    committed: s.committed,
  };
}

export async function browserAction(input: Record<string, unknown>) {
  const { action, clinic: slug, sessionId, scenario = "now" } = input;
  if (typeof slug !== "string") return unavailable();
  const clinic = await allowed(slug);
  if (!clinic) return unavailable();
  if (action === "config")
    return response({ mode: clinic.booking_mode, audio: !!webAgent(slug) });
  if (action === "start") {
    if (
      !(
        scenario === "now" ||
        scenario === "walkthrough" ||
        scenario === "night" ||
        scenario === "callback"
      ) ||
      !(input.mode === "typed" || input.mode === "audio")
    )
      return deny("Unknown call settings.", 400);
    const now = Date.now();
    while (starts.length && starts[0]! < now - 60_000) starts.shift();
    if (starts.length >= 30 || sessions.size >= 60)
      return deny("Too many demo starts. Please wait a minute.", 429);
    starts.push(now);
    const audio = input.mode === "audio";
    if (audio && input.consent !== true)
      return deny("Please confirm audio processing before starting.");
    const grant = audio
      ? await browserGrant(clinic).catch(() => undefined)
      : undefined;
    if (audio && !grant)
      return deny(
        "The Retell sandbox or privacy settings could not be verified. Try typed test mode.",
        503,
      );
    const id = randomUUID();
    const s: Session = {
      id,
      slug,
      scenario,
      clinicId: clinic.id,
      created: now,
      started: audio ? undefined : now,
      agentId: grant?.agentId,
      agentVersion: grant?.version,
      callId: audio ? undefined : "typed_" + randomUUID(),
      conversation: createConversation(),
      revision: 0,
      urgent: false,
      busy: false,
      latestObserved: 0,
      afterHours: isVoiceAfterHours(clinic, clock(scenario, now)),
    };
    sessions.set(id, s);
    s.timer = setTimeout(() => {
      void close(s).catch(() => {});
    }, TTL);
    s.timer.unref?.();
    const greeting = await run(s, clinic, "", false);
    return response({
      ...info(s),
      sessionId: id,
      grant,
      reply: greeting.reply,
      expiresAt: now + TTL,
      readOnly: audio && process.env.RETELL_SANDBOX_WRITES !== "true",
    });
  }
  const s = typeof sessionId === "string" && sessions.get(sessionId);
  if (!s || s.slug !== slug || s.clinicId !== clinic.id || !current(s))
    return deny("Demo call unavailable. Start a new call.", 410);
  if (action === "end") {
    await close(s);
    return response({ ended: true });
  }
  if (action === "status") return response({ ...info(s), busy: s.busy });
  if (
    action !== "turn" ||
    s.agentId ||
    typeof input.text !== "string" ||
    !input.text.trim() ||
    input.text.length > 900
  )
    return deny("Enter a complete typed turn of up to 900 characters.", 400);
  const urgent = isVoiceEmergency(input.text);
  if (!urgent && (s.busy || input.revision !== s.revision)) return stale();
  s.busy = true;
  try {
    const answer = await run(s, clinic, input.text.trim(), true);
    if (!current(s) || (s.urgent && answer.outcome !== "emergency"))
      return stale();
    return response({ ...info(s), reply: answer.reply, dueAt: answer.dueAt });
  } finally {
    s.busy = false;
  }
}

// Entry only after signature, timestamp, envelope and call type checks in provider.ts.
export async function handleProvider(input: ProviderInput) {
  const { agentId, callId, sessionId, kind, turns = [] } = input;
  const s = sessions.get(sessionId);
  if (
    !s &&
    ["call_ended", "call_analyzed", "transcript_updated"].includes(kind)
  ) {
    const old = retired.get(lifecycleKey(sessionId, agentId, callId));
    if (old && old.until > Date.now()) {
      if (!old.durationSet && input.durationMs !== undefined) {
        old.durationSet = true;
        await getDemoRepository().upsertCallLog({
          clinicId: old.clinicId,
          externalCallId: callId,
          channel: "voice_ai",
          durationSeconds: Math.round(input.durationMs / 1000),
        });
      }
      return response({ ok: true });
    }
  }
  if (
    !s ||
    !s.agentId ||
    s.agentVersion !== input.agentVersion ||
    s.agentId !== agentId ||
    webAgent(s.slug) !== agentId ||
    !current(s)
  )
    return unavailable();
  const clinic = await allowed(s.slug);
  if (!clinic || clinic.id !== s.clinicId || !current(s)) return unavailable();
  if (s.callId && s.callId !== callId) return stale();
  if (!s.callId) {
    if (
      kind !== "call_started" ||
      Date.now() - s.created > 90_000 ||
      (await getDemoRepository().listCallLogs(clinic.id)).some(
        (row) => row.external_call_id === callId,
      )
    )
      return stale();
    if (
      s.callId ||
      !current(s) ||
      [...sessions.values()].some((other) => other.callId === callId)
    )
      return stale();
    s.callId = callId;
    s.started = Date.now();
  }
  if (kind === "call_started") return response({ ok: true });
  if (kind === "call_ended" || kind === "call_analyzed") {
    await close(s, input.durationMs);
    return response({ ok: true });
  }

  const callers = turns.filter((t) => t.role === "user");
  const last = callers.at(-1);
  const urgent = callers.find((t) => isVoiceEmergency(t.content));
  if (urgent || s.urgent) {
    s.urgent = true;
    const safety = await run(
      s,
      clinic,
      urgent?.content ?? last?.content ?? "",
      false,
    );
    return response({
      action: "emergency_referred",
      spokenReply: safety.reply,
      booked: false,
      saved: false,
    });
  }
  // Monitoring events may veto a pending turn but never advance a conversation or authorise a write.
  // A newer interruption can stop a write in flight even when the intended tool has arrived.
  s.latestObserved = Math.max(s.latestObserved, callers.length);
  if (kind === "transcript_updated") return response({ ok: true });
  if (
    s.busy ||
    !last ||
    turns.at(-1)?.role !== "user" ||
    callers.length !== s.revision ||
    s.latestObserved !== callers.length ||
    (s.previousTurns &&
      hash(JSON.stringify(callers.slice(0, -1))) !== s.previousTurns)
  )
    return stale();
  const prior = turns.at(-2);
  const booking =
    kind === "book_appointment" && s.conversation.stage === "confirm";
  const callback =
    kind === "create_callback_request" &&
    s.conversation.stage === "callbackConfirm";
  const matches =
    prior?.role === "agent" && speechHash(prior.content) === s.previousReply;
  const canWrite =
    process.env.RETELL_SANDBOX_WRITES === "true" &&
    matches &&
    (booking || callback);
  s.busy = true;
  s.previousTurns = hash(JSON.stringify(callers));
  try {
    const turn = await run(s, clinic, last.content, canWrite);
    if (!current(s) || (s.urgent && turn.outcome !== "emergency"))
      return stale();
    const answer = { spokenReply: turn.reply, booked: false, saved: false };
    if (turn.outcome === "emergency")
      return response({ ...answer, action: "emergency_referred" });
    if (booking && canWrite && turn.appointmentId && turn.outcome === "booked")
      return response({
        ...answer,
        booked: true,
        action: "confirmed",
        appointmentId: turn.appointmentId,
        clinicId: s.clinicId,
        serviceId: turn.serviceId,
        startsAt: s.conversation.selected?.startsAt,
      });
    if (callback && canWrite && turn.callbackId && turn.outcome === "callback")
      return response({
        ...answer,
        saved: true,
        action: "callback_queued",
        callbackId: turn.callbackId,
        responseDueAt: turn.dueAt,
      });
    return response({
      ...answer,
      action: turn.slots
        ? booking
          ? "offer_alternatives"
          : "offer_slots"
        : "continue",
      slotLabels: turn.slots?.map((slot) => slot.labelSast),
    });
  } finally {
    s.busy = false;
  }
}
