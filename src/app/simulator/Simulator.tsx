"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Select, SegmentedControl } from "@/components/ui";
import {
  IconExternalLink,
  IconMessage,
  IconMic,
  IconPhone,
  IconSchedule,
  IconInbox,
  IconSend,
  IconShield,
} from "@/components/icons";
import { Breadcrumb, ThemeToggle, TopBar } from "@/components/shell";
import { useReception, type Mode } from "./useReception";
import css from "./simulator.module.css";

const modes = [
  ["typed", "Typed test"],
  ["audio", "Voice call"],
  ["whatsapp", "WhatsApp"],
] as const;
const GP = "soweto-family-gp";

export function Simulator({ initialClinic }: { initialClinic: string }) {
  const [clinic, setClinic] = useState(initialClinic);
  const [mode, setMode] = useState<Mode>("typed");
  const [scenario, setScenario] = useState("walkthrough");
  function changeMode(next: Mode) {
    setMode(next);
    if (next === "whatsapp" && scenario !== "night") setScenario("now");
  }
  return (
    <>
      <TopBar>
        <Breadcrumb title="Simulator" />
        <a
          href={"/dashboard?clinic=" + clinic}
          target="_blank"
          rel="noopener"
          className={css.outside}
        >
          Dashboard <IconExternalLink size={13} />
        </a>
        <ThemeToggle compact />
      </TopBar>
      <main className={css.frame}>
        <div className={css.top}>
          <div>
            <h1 className="editorial-greeting">
              Reception <em>simulator</em>
            </h1>
            <p>
              Test Moka with fictional callers. No real visits, calls to
              patients or messages.
            </p>
          </div>
          <Select
            aria-label="Practice"
            value={clinic}
            onChange={(e) => {
              setClinic(e.target.value);
              window.history.replaceState(
                null,
                "",
                "/simulator?clinic=" + e.target.value,
              );
            }}
          >
            <option value={GP}>Soweto Family GP</option>
            <option value="sandton-smile-dental">Sandton Smile Dental</option>
          </Select>
        </div>
        <div className={css.tools}>
          <SegmentedControl
            label="Test channel"
            value={mode}
            onChange={changeMode}
            options={modes}
          />
          <label>
            Scenario
            <Select
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
            >
              {mode !== "whatsapp" && (
                <option value="walkthrough">Next weekday · 09:00</option>
              )}
              <option value="now">Current time · SAST</option>
              <option value="night">After hours · 23:15</option>
              {mode !== "whatsapp" && (
                <option value="callback">Callback only</option>
              )}
            </Select>
          </label>
        </div>
        <Conversation
          key={clinic + scenario + mode}
          {...{ clinic, mode, scenario }}
          switchToText={() => changeMode("typed")}
        />
        <footer className={css.footer}>
          <IconShield size={14} /> Changing the practice, channel or scenario
          ends the session. Saved demo items stay in the dashboard.
        </footer>
      </main>
    </>
  );
}

function shortcuts(gp: boolean, stage: string, wa: boolean) {
  if (wa)
    return [
      "Dumela, ke kopa appointment ka moso morning",
      "What are your opening hours?",
      "I’d like to speak to reception.",
    ];
  switch (stage) {
    case "choose":
      return [
        "Actually, only after ten. How much is it if I pay cash?",
        "The first one",
        "The second one",
      ];
    case "service":
      return gp
        ? ["GP consultation", "Follow-up"]
        : ["Dental check-up", "Toothache assessment"];
    case "preference":
      return ["Tomorrow morning", "Next available"];
    case "name":
      return ["Naledi Molefe"];
    case "phone":
    case "callbackPhone":
      return ["Use the demo number"];
    case "confirm":
      return ["The last digit is four", "Yes, book it", "No"];
    case "callbackConsent":
    case "callbackConfirm":
      return ["Yes", "No"];
    case "noMatch":
      return ["Next available", "Request a callback"];
    case "uncertain":
    case "emergency":
      return [];
    case "done":
      return ["No WhatsApp"];
    default:
      return [
        gp
          ? "Dumela, I need a GP appointment tomorrow morning."
          : "Can I book a dental check-up tomorrow morning?",
        "How much is a consultation?",
        "Can the doctor renew my script? I’d rather speak to someone.",
      ];
  }
}

function Conversation({
  clinic,
  mode,
  scenario,
  switchToText,
}: {
  clinic: string;
  mode: Mode;
  scenario: string;
  switchToText: () => void;
}) {
  const [capture, setCapture] = useState(false);
  const [consent, setConsent] = useState(false);
  const [draft, setDraft] = useState("");
  const session = useReception(clinic, mode, scenario, capture);
  const { phase, status, config, lines } = session;
  const audio = mode === "audio",
    wa = mode === "whatsapp";
  const active =
    phase !== "Ready" && phase !== "Ended" && phase !== "Unavailable";
  const canStart = wa
    ? !!session.name.trim() && /^\+27\d{9}$/.test(session.number)
    : !!config && (!audio || (config.audio && consent));
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [lines, phase]);
  useEffect(() => {
    if (phase === "Your turn" && window.innerWidth > 650)
      field.current?.focus();
  }, [phase]);
  const outcome = status?.committed;
  const path = "/dashboard?clinic=" + clinic + "&view=";
  const choices = shortcuts(clinic === GP, status?.stage ?? "start", wa).filter(
    (choice) => {
      if (wa) return true;
      if (choice === "The second one" && status?.optionCount === 1)
        return false;
      if (choice.startsWith("Actually") || choice.startsWith("The last digit"))
        return !lines.some(
          (line) => line.role === "user" && line.content === choice,
        );
      return true;
    },
  );
  const send = (text: string) => {
    if (text.trim()) {
      setDraft("");
      void session.send(text.trim());
    }
  };
  const start = () => {
    setDraft("");
    void session.start(consent);
  };
  const desk = outcome === "callback" ? "inbox" : "schedule";
  return (
    <div className={css.surface}>
      <section className={css.controls} aria-label="Session controls">
        <div className={css.mode}>
          <span className={css.stamp}>
            {wa ? "Base reception" : "AI receptionist"}
          </span>
          <div className={css.wave} aria-hidden="true">
            {[
              5, 8, 14, 7, 19, 33, 16, 27, 49, 71, 53, 26, 39, 83, 62, 31, 20,
              47, 37, 18, 31, 21, 10, 17, 7, 5,
            ].map((height, i) => (
              <i key={i} style={{ height }} />
            ))}
          </div>
          <h2>{wa ? "WhatsApp" : audio ? "Talk to Moka" : "Type to Moka"}</h2>
          <p>
            {wa
              ? "Rehearse a WhatsApp conversation without sending a message."
              : audio
                ? "Use your microphone for a Retell web call."
                : "Test the receptionist one turn at a time, without a microphone."}
          </p>
        </div>
        {!wa && config && (
          <div className={css.fact}>
            <span>
              {active && status?.clockLabel
                ? status.clockLabel + " SAST"
                : "Booking mode"}
            </span>
            <strong>
              {scenario === "callback" || config.mode === "callback_queue"
                ? "Callback only"
                : "Direct booking"}
            </strong>
          </div>
        )}
        {wa && (
          <div className={css.fields}>
            <label>
              Fictional caller
              <Input
                value={session.name}
                disabled={active}
                onChange={(e) => session.setName(e.target.value)}
              />
            </label>
            <label>
              Fictional number
              <Input
                value={session.number}
                type="tel"
                disabled={active}
                onChange={(e) => session.setNumber(e.target.value)}
              />
            </label>
          </div>
        )}
        {audio && config && !config.audio && (
          <div className={css.detail}>
            Retell isn’t configured for this practice. The typed test uses the
            same booking rules.
            <Button variant="outline" onClick={switchToText}>
              Use typed test
            </Button>
          </div>
        )}
        {audio && config?.audio && (
          <div className={css.fields}>
            <label>
              <input
                type="checkbox"
                checked={consent}
                disabled={active}
                onChange={(e) => setConsent(e.target.checked)}
              />
              I agree to Retell processing and temporarily holding fictional
              audio and text for this test.
            </label>
            <label>
              <input
                type="checkbox"
                checked={capture}
                disabled={active}
                onChange={(e) => setCapture(e.target.checked)}
              />
              Show live transcript in this tab
            </label>
            {session.readOnly && (
              <p>Read-only voice test. Use typed mode to save.</p>
            )}
          </div>
        )}
        <div className={css.actions}>
          {(!active || !audio) && (
            <Button
              disabled={
                !canStart || phase === "Starting" || phase === "Thinking"
              }
              onClick={start}
            >
              {audio ? <IconMic /> : <IconMessage />}
              {phase === "Starting"
                ? "Starting…"
                : session.error && phase === "Ended"
                  ? "Retry"
                  : phase !== "Ready" && phase !== "Unavailable"
                    ? wa
                      ? "New chat"
                      : "New call"
                    : wa
                      ? "Start WhatsApp test"
                      : audio
                        ? "Talk to Moka"
                        : "Start typed test"}
            </Button>
          )}
          {active && audio && (
            <Button
              variant="outline"
              disabled={phase === "Starting" || phase === "Connecting"}
              aria-pressed={session.muted}
              onClick={session.mute}
            >
              <IconMic />
              {session.muted ? "Unmute" : "Mute"}
            </Button>
          )}
          {active && (
            <Button
              variant="outline"
              onClick={() => {
                session.end();
                setDraft("");
              }}
            >
              <IconPhone />
              End
            </Button>
          )}
        </div>
        {session.error && (
          <div role="alert" className={css.error}>
            {session.error}
          </div>
        )}
        <div className={css.links}>
          <a href={path + "schedule"} target="_blank" rel="noopener">
            <IconSchedule />
            Schedule
            <IconExternalLink size={12} />
          </a>
          <a href={path + "inbox"} target="_blank" rel="noopener">
            <IconInbox />
            Inbox
            <IconExternalLink size={12} />
          </a>
        </div>
      </section>
      <section aria-label="Conversation" className={css.chat}>
        <div className={css.chatHead}>
          <h2>{audio ? "Call transcript" : "Conversation"}</h2>
          <span role="status" className={css.pill} data-live={active}>
            {session.muted ? "Muted" : phase}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={!lines.length}
            onClick={session.clear}
          >
            Clear
          </Button>
        </div>
        <div
          ref={scroll}
          className={css.stream}
          role="log"
          aria-label="Conversation history"
          aria-live="polite"
        >
          {!lines.length && (
            <div className={css.empty}>
              <IconMessage size={24} />
              <h3>
                {active
                  ? audio && !capture
                    ? "Live transcript off"
                    : wa
                      ? "Type your first message"
                      : "Waiting for the next turn"
                  : phase === "Ended"
                    ? "Session ended"
                    : "Try a practice call"}
              </h3>
              <p>
                {active
                  ? audio
                    ? "Audio status appears above."
                    : "Choose a suggestion or write your own reply."
                  : phase === "Ended"
                    ? "The transcript has been cleared."
                    : audio
                      ? "Start voice mode after reviewing the audio settings."
                      : "Start the test, then ask about fees, book a visit or request a callback."}
              </p>
            </div>
          )}
          {lines.map(({ role, content }, i) => (
            <div key={i} className={css.line} data-from={role}>
              <span>{role === "agent" ? "Moka" : "You"}</span>
              <div>{content}</div>
            </div>
          ))}
        </div>
        {status?.outcome === "emergency" && (
          <div role="alert" className={css.error}>
            Emergency instructions given. Routine actions stopped.
          </div>
        )}
        {outcome && (
          <a
            className={css.receipt}
            href={path + desk}
            target="_blank"
            rel="noopener"
          >
            {outcome === "callback"
              ? "Demo callback saved · Open Inbox"
              : "Demo appointment saved · Open Schedule"}{" "}
            <IconExternalLink size={14} />
          </a>
        )}
        {!audio && (
          <div className={css.composer}>
            {phase === "Your turn" && (
              <div className={css.quick}>
                {choices.map((c) => (
                  <button key={c} type="button" onClick={() => send(c)}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
            >
              <Input
                aria-label="Your reply"
                autoComplete="off"
                ref={field}
                maxLength={900}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  active ? "Type as the caller…" : "Start the test to reply"
                }
                disabled={phase !== "Your turn"}
              />
              <Button
                type="submit"
                aria-label="Send reply"
                disabled={phase !== "Your turn" || !draft.trim()}
              >
                <IconSend />
              </Button>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
