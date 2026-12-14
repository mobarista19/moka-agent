"use client";
import {
  Input,
  Select,
  Textarea,
  Toggle,
  Button,
  StatusBadge,
  BrailleSpinner,
} from "@/components/ui";

import { TopBar, Breadcrumb, ThemeToggle } from "@/components/shell";
import Link from "next/link";
import { useState } from "react";

interface SimResponse {
  channel: string;
  clinicName: string;
  opening?: string;
  outcome: string;
  detectedLanguage?: string;
  codeSwitching?: boolean;
  isAfterHours?: boolean;
  categories?: string[];
  reply: string;
  createdCallbackId?: string | null;
  createdAppointmentId?: string;
  bookedSlotSast?: string;
}

const PRESETS = [
  {
    label: "GP Emergency (Chest Pain)",
    clinicSlug: "soweto-family-gp",
    channel: "voice_ai" as const,
    message: "My father has crushing chest pain and shortness of breath",
    afterHours: true,
    autoBook: false,
  },
  {
    label: "11pm After-Hours Tomorrow Booking",
    clinicSlug: "soweto-family-gp",
    channel: "voice_ai" as const,
    message: "Hi, I need a routine check-up tomorrow morning please",
    afterHours: true,
    autoBook: true,
  },
  {
    label: "Setswana + English WhatsApp (Code-Switching)",
    clinicSlug: "soweto-family-gp",
    channel: "whatsapp" as const,
    message:
      "Dumela, ke kopa appointment ka moso morning with the doctor please",
    afterHours: false,
    autoBook: false,
  },
  {
    label: "Repeat Script (Schedule 5/6 Staff-Only)",
    clinicSlug: "soweto-family-gp",
    channel: "voice_ai" as const,
    message: "I need a repeat prescription for my Schedule 5 sleeping tablets",
    afterHours: false,
    autoBook: false,
  },
  {
    label: "Caller Declines AI (HPCSA Opt-out)",
    clinicSlug: "sandton-smile-dental",
    channel: "voice_ai" as const,
    message:
      "I don't want to talk to an AI, let me speak to a human receptionist",
    afterHours: false,
    autoBook: false,
  },
] as const;

export default function SimulatorPage() {
  const [clinicSlug, setClinicSlug] = useState("sandton-smile-dental");
  const [channel, setChannel] = useState<"voice_ai" | "whatsapp">("voice_ai");
  const [callerName, setCallerName] = useState("Kagiso Maseko (Sandbox)");
  const [callerPhone, setCallerPhone] = useState("+27110008888");
  const [message, setMessage] = useState(
    "Hi, I would like to book a dental check-up tomorrow morning",
  );
  const [simulateAfterHours, setSimulateAfterHours] = useState(false);
  const [autoBookFirstSlot, setAutoBookFirstSlot] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimResponse | null>(null);
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  async function runSim(overrides?: {
    clinicSlug?: string;
    channel?: "voice_ai" | "whatsapp";
    message?: string;
    simulateAfterHours?: boolean;
    autoBookFirstSlot?: boolean;
    resetConversation?: boolean;
  }) {
    setRunning(true);
    setError("");
    setResult(null);
    setTarget(overrides?.clinicSlug ?? clinicSlug);
    try {
      const res = await fetch("/api/sandbox/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicSlug: overrides?.clinicSlug ?? clinicSlug,
          channel: overrides?.channel ?? channel,
          callerName,
          callerPhoneE164: callerPhone,
          message: overrides?.message ?? message,
          simulateAfterHours:
            overrides?.simulateAfterHours ?? simulateAfterHours,
          autoBookFirstSlot: overrides?.autoBookFirstSlot ?? autoBookFirstSlot,
          resetConversation: overrides?.resetConversation ?? false,
        }),
      });
      const json = (await res.json()) as SimResponse;
      if (!res.ok) {
        setError("Simulation failed. Check the caller details and try again.");
        return;
      }
      setResult(json);
    } catch {
      setError("Could not reach the simulator. Try again.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <TopBar>
        <Breadcrumb title="Simulator" />
        <Link href="/dashboard">View Dashboard →</Link>
        <ThemeToggle />
      </TopBar>
      <main className="workbench">
        <section>
          <h2>Test Builder</h2>
          <p>Fictional data only. Select a preset to run it immediately.</p>
          <div className="presets">
            {" "}
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setClinicSlug(p.clinicSlug);
                  setChannel(p.channel);
                  setMessage(p.message);
                  setSimulateAfterHours(p.afterHours);
                  setAutoBookFirstSlot(p.autoBook);
                  void runSim({
                    clinicSlug: p.clinicSlug,
                    channel: p.channel,
                    message: p.message,
                    simulateAfterHours: p.afterHours,
                    autoBookFirstSlot: p.autoBook,
                  });
                }}
                disabled={running}
                aria-pressed={message === p.message}
              >
                {p.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSim();
            }}
          >
            <div className="pair">
              {" "}
              <div>
                <label htmlFor="clinic">Sandbox Clinic</label>
                <Select
                  id="clinic"
                  value={clinicSlug}
                  onChange={(e) => setClinicSlug(e.target.value)}
                >
                  <option value="sandton-smile-dental">
                    Sandton Smile Dental
                  </option>
                  <option value="soweto-family-gp">Soweto Family GP</option>
                </Select>
              </div>
              <div>
                <label htmlFor="channel">Channel</label>
                <Select
                  id="channel"
                  value={channel}
                  onChange={(e) =>
                    setChannel(e.target.value as "voice_ai" | "whatsapp")
                  }
                >
                  <option value="voice_ai">
                    Package 2: Voice AI Phone Call
                  </option>
                  <option value="whatsapp">
                    Package 1: WhatsApp Text Reply
                  </option>
                </Select>
              </div>
            </div>

            <div className="pair">
              {" "}
              <div>
                <label htmlFor="callerName">Fictional Caller Name</label>
                <Input
                  id="callerName"
                  value={callerName}
                  onChange={(e) => setCallerName(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="callerPhone">Fictional Phone</label>
                <Input
                  id="callerPhone"
                  value={callerPhone}
                  onChange={(e) => setCallerPhone(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label htmlFor="msg">What the caller says / texts</label>
              <Textarea
                id="msg"
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>

            <div>
              <label>
                <Toggle
                  checked={simulateAfterHours}
                  onChange={(e) => setSimulateAfterHours(e.target.checked)}
                />
                Simulate 23:15 SAST (after hours){" "}
              </label>
              {channel === "voice_ai" && (
                <label>
                  <Toggle
                    checked={autoBookFirstSlot}
                    onChange={(e) => setAutoBookFirstSlot(e.target.checked)}
                  />
                  Auto-confirm first open slot{" "}
                </label>
              )}
            </div>

            <Button type="submit" disabled={running}>
              {running ? <BrailleSpinner /> : "Run Test"}
            </Button>
            {channel === "whatsapp" && (
              <Button
                type="button"
                variant="outline"
                disabled={running}
                onClick={() => void runSim({ message: "", resetConversation: true })}
              >
                Start a new WhatsApp conversation
              </Button>
            )}
          </form>
        </section>
        <section aria-live="polite">
          <h2>Moka Response Inspector</h2>
          {error && <div className="notice danger">{error}</div>}
          {running ? (
            <BrailleSpinner />
          ) : !result ? (
            <p>
              Run a test to inspect the reply and any changes to the schedule.
            </p>
          ) : (
            <div className="stack">
              <div className="line">
                <StatusBadge tone={tone(result.outcome)}>
                  {result.outcome?.replaceAll("_", " ")}
                </StatusBadge>{" "}
                {result.detectedLanguage && (
                  <span>
                    Language: {result.detectedLanguage}
                    {result.codeSwitching ? " (code-switching)" : ""}
                  </span>
                )}
                {result.isAfterHours && <span>After hours</span>}
              </div>
              {result.opening && (
                <p>
                  {" "}
                  <strong>
                    Upfront AI Disclosure (HPCSA Booklet 20):
                  </strong>{" "}
                  {result.opening}
                </p>
              )}
              <div className={"notice " + tone(result.outcome)}>
                {result.reply}
              </div>{" "}
              {result.createdCallbackId && (
                <p>
                  Saved callback ticket in reception queue.{" "}
                  <Link href={`/dashboard?clinic=${target}&view=callbacks`}>
                    View in Dashboard →
                  </Link>
                </p>
              )}
              {result.createdAppointmentId && (
                <p>
                  Confirmed live booking
                  {result.bookedSlotSast ? ` (${result.bookedSlotSast})` : ""}.{" "}
                  <Link href={`/dashboard?clinic=${target}&view=appointments`}>
                    View in Dashboard →
                  </Link>
                </p>
              )}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
function tone(outcome: string) {
  return outcome === "emergency_referred"
    ? "danger"
    : outcome === "medication_staff_only" || outcome === "staff_question_handoff"
      ? "warning"
      : "success";
}
