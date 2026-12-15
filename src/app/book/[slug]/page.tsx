"use client";
import {
  Input,
  Select,
  Toggle,
  Button,
  PaymentPicker,
  StatusBadge,
  BrailleSpinner,
} from "@/components/ui";

import { TopBar, Breadcrumb, ThemeToggle } from "@/components/shell";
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
  const [paymentType, setPaymentType] = useState<"cash" | "medical_aid">(
    "cash",
  );
  const [medicalAidScheme, setMedicalAidScheme] = useState<string>(
    SA_MEDICAL_AID_SCHEMES[0],
  );
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BookingResult | null>(null);

  const loadAvailability = useCallback(
    async (serviceId?: string) => {
      setLoading(true);
      setError(null);
      try {
        const qs = serviceId
          ? `?serviceTypeId=${encodeURIComponent(serviceId)}`
          : "";
        const res = await fetch(
          `/api/public/${encodeURIComponent(slug)}/availability${qs}`,
        );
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

  useEffect(() => {
    if (error || result)
      document
        .getElementById("booking-feedback")
        ?.scrollIntoView({ block: "center" });
  }, [error, result]);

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
          startsAtIso:
            data?.clinic.bookingMode === "direct_booking"
              ? selectedSlot || undefined
              : undefined,
          preferredWindow: preferredWindow || undefined,
          whatsappOptIn,
          paymentType,
          medicalAidScheme:
            paymentType === "medical_aid" ? medicalAidScheme : null,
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
    <>
      <TopBar>
        <Breadcrumb
          root="Sandbox"
          title={data?.clinic.name.replace(" (Sandbox)", "") ?? "Booking"}
        />
        <Link href="/dashboard">Dashboard</Link>
        <ThemeToggle />
      </TopBar>
      <main className="booking max-w-2xl mx-auto p-6">
        <div role="alert" className="notice danger">
          {" "}
          <strong>Medical emergency?</strong> Do not use this online form. Hang
          up and dial <strong>10177</strong>, <strong>112</strong>, or{" "}
          <strong>Netcare 911 (082 911)</strong> immediately.
        </div>

        <Link href={`/checkin/${encodeURIComponent(slug)}`} className="ci-banner">
          <span>
            <strong>Already here?</strong> Check in now →
          </span>
          <small>Walk-ins and booked patients can check themselves in on their phone.</small>
        </Link>

        <div id="booking-feedback" />
        {loading && <BrailleSpinner />}
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        {data && (
          <div>
            <div className="line my-5">
              {" "}
              <div>
                <h1>{data.clinic.name}</h1>
                <p>
                  {data.clinic.city ?? "South Africa"} · All times shown in{" "}
                  <strong>{data.clinic.timezone}</strong>
                </p>
              </div>
              <StatusBadge>
                {" "}
                {data.clinic.bookingMode === "direct_booking"
                  ? "Live Instant Booking"
                  : "Callback Request Queue"}
              </StatusBadge>
            </div>
            {data.afterHoursNotice && (
              <div className="notice warning">{data.afterHoursNotice}</div>
            )}
            {result && (
              <div
                role="status"
                className={
                  "notice " +
                  (result.booked
                    ? "success"
                    : result.action === "emergency_referred"
                      ? "danger"
                      : "warning")
                }
              >
                {" "}
                <p>{result.message}</p>
                {result.alternatives && result.alternatives.length > 0 && (
                  <div>
                    {result.alternatives.map((alt) => (
                      <button
                        key={alt.startsAt}
                        type="button"
                        onClick={() => {
                          setSelectedSlot(alt.startsAt);
                          setResult(null);
                        }}
                      >
                        Pick {alt.labelSast}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit}>
              {data.services.length > 0 && (
                <div>
                  <label htmlFor="service">1. Visit type</label>
                  <Select
                    id="service"
                    value={selectedServiceId}
                    onChange={(e) => {
                      setSelectedServiceId(e.target.value);
                      void loadAvailability(e.target.value);
                    }}
                  >
                    {data.services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.durationMinutes} min)
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {data.clinic.bookingMode === "direct_booking" ? (
                <div>
                  <span>2. Choose an open time (Johannesburg time)</span>
                  {data.slots.length === 0 ? (
                    <p>
                      No open slots right now — submitting will log a callback
                      request for reception.
                    </p>
                  ) : (
                    <div className="slots">
                      {" "}
                      {data.slots.slice(0, 12).map((slot) => {
                        const active = selectedSlot === slot.startsAt;
                        return (
                          <button
                            key={slot.startsAt}
                            type="button"
                            onClick={() => setSelectedSlot(slot.startsAt)}
                            aria-pressed={active}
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
                  <label htmlFor="window">2. Preferred day / time window</label>
                  <Input
                    id="window"
                    type="text"
                    value={preferredWindow}
                    onChange={(e) => setPreferredWindow(e.target.value)}
                    placeholder="e.g. Tomorrow morning between 09:00 and 11:00"
                  />
                </div>
              )}
              <div className="pair">
                {" "}
                <div>
                  <label htmlFor="name">Full name (fictional in sandbox)</label>
                  <Input
                    id="name"
                    required
                    type="text"
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="e.g. Sipho Ndlovu"
                  />
                </div>
                <div>
                  <label htmlFor="phone">
                    Phone number (international format)
                  </label>
                  <Input
                    id="phone"
                    required
                    type="tel"
                    value={patientPhone}
                    onChange={(e) => setPatientPhone(e.target.value)}
                    placeholder="+27110005555"
                  />
                </div>
              </div>
              <PaymentPicker
                idPrefix="booking"
                type={paymentType}
                scheme={medicalAidScheme}
                onType={setPaymentType}
                onScheme={setMedicalAidScheme}
              />{" "}
              <div>
                <label htmlFor="note">
                  Short non-clinical note (optional — do not enter ID or medical
                  aid numbers)
                </label>
                <Input
                  id="note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Routine check-up (try typing 'chest pain' or 'repeat prescription' to test safety rules)"
                />
              </div>
              <label>
                <Toggle
                  checked={whatsappOptIn}
                  onChange={(e) => setWhatsappOptIn(e.target.checked)}
                />
                It is safe to send me a neutral WhatsApp booking confirmation on
                this number (no clinical details).
              </label>
              <Button type="submit" disabled={submitting || loading}>
                {submitting ? (
                  <BrailleSpinner />
                ) : data.clinic.bookingMode === "direct_booking" ? (
                  "Confirm Appointment"
                ) : (
                  "Send Callback Request"
                )}
              </Button>
            </form>
          </div>
        )}
      </main>
    </>
  );
}
