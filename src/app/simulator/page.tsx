"use client";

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
    message: "Dumela, ke kopa appointment ka moso morning with the doctor please",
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
    message: "I don't want to talk to an AI, let me speak to a human receptionist",
    afterHours: false,
    autoBook: false,
  },
] as const;

export default function SimulatorPage() {
  const [clinicSlug, setClinicSlug] = useState("sandton-smile-dental");
  const [channel, setChannel] = useState<"voice_ai" | "whatsapp">("voice_ai");
  const [callerName, setCallerName] = useState("Kagiso Maseko (Sandbox)");
  const [callerPhone, setCallerPhone] = useState("+27110008888");
  const [message, setMessage] = useState("Hi, I would like to book a dental check-up tomorrow morning");
  const [simulateAfterHours, setSimulateAfterHours] = useState(false);
  const [autoBookFirstSlot, setAutoBookFirstSlot] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimResponse | null>(null);

  async function runSim(overrides?: {
    clinicSlug?: string;
    channel?: "voice_ai" | "whatsapp";
    message?: string;
    simulateAfterHours?: boolean;
    autoBookFirstSlot?: boolean;
  }) {
    setRunning(true);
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
          simulateAfterHours: overrides?.simulateAfterHours ?? simulateAfterHours,
          autoBookFirstSlot: overrides?.autoBookFirstSlot ?? autoBookFirstSlot,
        }),
      });
      const json = (await res.json()) as SimResponse;
      setResult(json);
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex items-center justify-between text-sm">
        <Link href="/" className="text-slate-600 hover:text-slate-900">
          ← Back to Sandbox Home
        </Link>
        <Link href="/dashboard" className="font-medium text-blue-700 hover:underline">
          See Created Tickets in Dashboard →
        </Link>
      </div>

      <h1 className="text-2xl font-semibold">Call &amp; WhatsApp Safety Simulator</h1>
      <p className="mt-1 text-sm text-slate-600">
        Test how Moka responds to emergencies, Setswana/English WhatsApp messages, late-night bookings, and repeat
        script requests — zero external accounts or paid minutes needed.
      </p>

      <div className="mt-5 flex flex-wrap gap-2">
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSim();
          }}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="clinic" className="block text-xs font-medium text-slate-700">
                Sandbox Clinic
              </label>
              <select
                id="clinic"
                value={clinicSlug}
                onChange={(e) => setClinicSlug(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="sandton-smile-dental">Sandton Smile Dental</option>
                <option value="soweto-family-gp">Soweto Family GP</option>
              </select>
            </div>
            <div>
              <label htmlFor="channel" className="block text-xs font-medium text-slate-700">
                Channel
              </label>
              <select
                id="channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as "voice_ai" | "whatsapp")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="voice_ai">Package 2: Voice AI Phone Call</option>
                <option value="whatsapp">Package 1: WhatsApp Text Reply</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="callerName" className="block text-xs font-medium text-slate-700">
                Fictional Caller Name
              </label>
              <input
                id="callerName"
                value={callerName}
                onChange={(e) => setCallerName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="callerPhone" className="block text-xs font-medium text-slate-700">
                Fictional Phone
              </label>
              <input
                id="callerPhone"
                value={callerPhone}
                onChange={(e) => setCallerPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="msg" className="block text-xs font-medium text-slate-700">
              What the caller says / texts
            </label>
            <textarea
              id="msg"
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-2 text-sm text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={simulateAfterHours}
                onChange={(e) => setSimulateAfterHours(e.target.checked)}
              />
              Simulate 23:15 Johannesburg time (after hours)
            </label>
            {channel === "voice_ai" && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoBookFirstSlot}
                  onChange={(e) => setAutoBookFirstSlot(e.target.checked)}
                />
                Automatically confirm first open slot (adds live booking to dashboard)
              </label>
            )}
          </div>

          <button
            type="submit"
            disabled={running}
            className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {running ? "Running simulation…" : "Run Test"}
          </button>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold">Moka Response</h2>
          {!result ? (
            <p className="mt-3 text-sm text-slate-500">Pick a preset above or submit a test message.</p>
          ) : (
            <div className="mt-3 space-y-3 text-sm">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-800">
                  Outcome: {result.outcome}
                </span>
                {result.detectedLanguage && (
                  <span className="rounded-full bg-blue-50 px-2.5 py-1 font-medium text-blue-800">
                    Language: {result.detectedLanguage}
                    {result.codeSwitching ? " (code-switching)" : ""}
                  </span>
                )}
                {result.isAfterHours && (
                  <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-800">
                    After hours
                  </span>
                )}
              </div>

              {result.opening && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <strong>Upfront AI Disclosure (HPCSA Booklet 20):</strong> {result.opening}
                </div>
              )}

              <div
                className={`rounded-lg border p-3.5 ${
                  result.outcome === "emergency_referred"
                    ? "border-red-300 bg-red-50 text-red-950"
                    : result.outcome === "medication_staff_only"
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-emerald-200 bg-emerald-50 text-emerald-950"
                }`}
              >
                {result.reply}
              </div>

              {result.createdCallbackId && (
                <p className="text-xs text-slate-600">
                  Saved callback ticket in reception queue.{" "}
                  <Link href="/dashboard" className="font-medium text-blue-700 underline">
                    View in Dashboard →
                  </Link>
                </p>
              )}
              {result.createdAppointmentId && (
                <p className="text-xs text-slate-600">
                  Confirmed live booking ({result.bookedSlotSast}).{" "}
                  <Link href="/dashboard" className="font-medium text-blue-700 underline">
                    View in Dashboard →
                  </Link>
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
