"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { SA_MEDICAL_AID_SCHEMES } from "@/lib/pms/adapter";

interface ServiceItem {
  id: string;
  name: string;
  durationMinutes: number;
}

interface SlotItem {
  startsAt: string;
  endsAt: string;
  dateSast: string;
  labelSast: string;
}

interface AvailabilityResponse {
  clinic: {
    slug: string;
    name: string;
    specialty: string;
    city: string | null;
    timezone: string;
    isSandbox: boolean;
    bookingMode: "direct_booking" | "callback_queue";
    hasVoiceAi: boolean;
  };
  isAfterHours: boolean;
  afterHoursNotice: string | null;
  services: ServiceItem[];
  selectedServiceId: string | null;
  slots: SlotItem[];
}

interface BookingResult {
  booked: boolean;
  action: string;
  message: string;
  alternatives?: Array<{ startsAt: string; labelSast: string }>;
  appointment?: { id: string; labelSast: string; serviceName: string };
}

export default function PublicBookingPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "sandton-smile-dental";

  const [data, setData] = useState<AvailabilityResponse | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState<string>("");
  const [selectedSlot, setSelectedSlot] = useState<string>("");
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("+27110005555");
  const [preferredWindow, setPreferredWindow] = useState("");
  const [note, setNote] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [paymentType, setPaymentType] = useState<"cash" | "medical_aid">("cash");
  const [medicalAidScheme, setMedicalAidScheme] = useState<string>(SA_MEDICAL_AID_SCHEMES[0]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BookingResult | null>(null);

  const loadAvailability = useCallback(
    async (serviceId?: string) => {
      setLoading(true);
      setError(null);
      try {
        const qs = serviceId ? `?serviceTypeId=${encodeURIComponent(serviceId)}` : "";
        const res = await fetch(`/api/public/${encodeURIComponent(slug)}/availability${qs}`);
        if (!res.ok) {
          setError("Could not load this clinic's availability.");
          setLoading(false);
          return;
        }
        const json = (await res.json()) as AvailabilityResponse;
        setData(json);
        setSelectedServiceId(json.selectedServiceId ?? "");
        setSelectedSlot(json.slots[0]?.startsAt ?? "");
      } catch {
        setError("Network error while loading slots.");
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    void loadAvailability();
  }, [loadAvailability]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`/api/public/${encodeURIComponent(slug)}/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceTypeId: selectedServiceId || undefined,
          patientName,
          patientPhoneE164: patientPhone,
          startsAtIso: data?.clinic.bookingMode === "direct_booking" ? selectedSlot || undefined : undefined,
          preferredWindow: preferredWindow || undefined,
          whatsappOptIn,
          paymentType,
          medicalAidScheme: paymentType === "medical_aid" ? medicalAidScheme : null,
          note: note || undefined,
        }),
      });
      const json = (await res.json()) as BookingResult & { error?: string };
      if (!res.ok && res.status !== 409) {
        setError(json.error ?? "Booking could not be saved.");
      } else {
        setResult(json);
        if (json.booked) {
          void loadAvailability(selectedServiceId);
        }
      }
    } catch {
      setError("Network error while submitting booking.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex items-center justify-between text-sm">
        <Link href="/" className="text-slate-600 hover:text-slate-900">
          ← Back to Sandbox Home
        </Link>
        <Link href="/dashboard" className="font-medium text-blue-700 hover:underline">
          View in Reception Dashboard →
        </Link>
      </div>

      <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
        <strong>Medical emergency?</strong> Do not use this online form. Hang up and dial{" "}
        <strong>10177</strong>, <strong>112</strong>, or <strong>Netcare 911 (082 911)</strong> immediately.
      </div>

      {loading && <p className="text-sm text-slate-600">Loading clinic availability (Johannesburg time)…</p>}
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>
      )}

      {data && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h1 className="text-2xl font-semibold">{data.clinic.name}</h1>
              <p className="mt-1 text-sm text-slate-600">
                {data.clinic.city ?? "South Africa"} · All times shown in{" "}
                <strong>{data.clinic.timezone}</strong>
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              {data.clinic.bookingMode === "direct_booking" ? "Live Instant Booking" : "Callback Request Queue"}
            </span>
          </div>

          {data.afterHoursNotice && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {data.afterHoursNotice}
            </div>
          )}

          {result && (
            <div
              className={`mt-5 rounded-lg border p-4 text-sm ${
                result.booked
                  ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                  : result.action === "emergency_referred"
                    ? "border-red-400 bg-red-50 text-red-950"
                    : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              <p className="font-semibold">{result.message}</p>
              {result.alternatives && result.alternatives.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {result.alternatives.map((alt) => (
                    <button
                      key={alt.startsAt}
                      type="button"
                      onClick={() => {
                        setSelectedSlot(alt.startsAt);
                        setResult(null);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Pick {alt.labelSast}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            {data.services.length > 0 && (
              <div>
                <label htmlFor="service" className="block text-sm font-medium text-slate-700">
                  1. Visit type
                </label>
                <select
                  id="service"
                  value={selectedServiceId}
                  onChange={(e) => {
                    setSelectedServiceId(e.target.value);
                    void loadAvailability(e.target.value);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {data.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.durationMinutes} min)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {data.clinic.bookingMode === "direct_booking" ? (
              <div>
                <span className="block text-sm font-medium text-slate-700">
                  2. Choose an open time (Johannesburg time)
                </span>
                {data.slots.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    No open slots right now — submitting will log a callback request for reception.
                  </p>
                ) : (
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {data.slots.slice(0, 12).map((slot) => {
                      const active = selectedSlot === slot.startsAt;
                      return (
                        <button
                          key={slot.startsAt}
                          type="button"
                          onClick={() => setSelectedSlot(slot.startsAt)}
                          className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                            active
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400"
                          }`}
                        >
                          {slot.labelSast}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="window" className="block text-sm font-medium text-slate-700">
                  2. Preferred day / time window
                </label>
                <input
                  id="window"
                  type="text"
                  value={preferredWindow}
                  onChange={(e) => setPreferredWindow(e.target.value)}
                  placeholder="e.g. Tomorrow morning between 09:00 and 11:00"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-slate-700">
                  Full name (fictional in sandbox)
                </label>
                <input
                  id="name"
                  required
                  type="text"
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="e.g. Sipho Ndlovu"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="phone" className="block text-sm font-medium text-slate-700">
                  Phone number (international format)
                </label>
                <input
                  id="phone"
                  required
                  type="tel"
                  value={patientPhone}
                  onChange={(e) => setPatientPhone(e.target.value)}
                  placeholder="+27110005555"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <fieldset>
              <legend className="block text-sm font-medium text-slate-700">How are you paying?</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(
                  [
                    ["cash", "Cash / Private Pay"],
                    ["medical_aid", "Medical Aid"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={paymentType === value}
                    onClick={() => setPaymentType(value)}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition ${
                      paymentType === value
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {paymentType === "medical_aid" && (
                <div className="mt-3">
                  <label htmlFor="scheme" className="block text-sm font-medium text-slate-700">
                    Medical aid scheme
                  </label>
                  <select
                    id="scheme"
                    value={medicalAidScheme}
                    onChange={(e) => setMedicalAidScheme(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {SA_MEDICAL_AID_SCHEMES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Scheme name only — do not enter your membership number or SA ID here.
                  </p>
                </div>
              )}
            </fieldset>

            <div>
              <label htmlFor="note" className="block text-sm font-medium text-slate-700">
                Short non-clinical note (optional — do not enter ID or medical aid numbers)
              </label>
              <input
                id="note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Routine check-up (try typing 'chest pain' or 'repeat prescription' to test safety rules)"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)}
                className="rounded border-slate-300"
              />
              It is safe to send me a neutral WhatsApp booking confirmation on this number (no clinical details).
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting
                ? "Saving…"
                : data.clinic.bookingMode === "direct_booking"
                  ? "Confirm Appointment"
                  : "Send Callback Request"}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}
