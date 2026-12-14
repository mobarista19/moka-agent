import { TopBar, Breadcrumb, ThemeToggle, BrandMark } from "@/components/shell";
import Link from "next/link";

const packages = [
  {
    name: "Package 1: Base Reception",
    summary:
      "Missed-call WhatsApp follow-up plus a staff callback queue. Handles English, Setswana and mixed-language replies over text.",
    items: [
      "Neutral WhatsApp follow-up",
      "Reception callback queue",
      "Overdue reminders for staff",
    ],
  },
  {
    name: "Package 2: Voice AI Add-on",
    summary:
      "A 24/7 AI phone receptionist (Retell + Twilio South Africa) that opens by saying it is an AI, checks for emergencies first, and books live slots or logs a callback.",
    items: [
      "AI disclosure and human opt-out",
      "Emergency referral first",
      "After-hours next-day booking",
    ],
  },
] as const;

const clinics = [
  {
    slug: "sandton-smile-dental",
    name: "Sandton Smile Dental (Sandbox)",
    type: "Dental",
    languages: "English",
    number: "+27 11 000 0001",
    notes: "Direct booking. Both packages enabled.",
  },
  {
    slug: "soweto-family-gp",
    name: "Soweto Family GP (Sandbox)",
    type: "General practitioner",
    languages: "English, Setswana, mixed-language",
    number: "+27 11 000 0002",
    notes:
      "Direct booking. Both packages enabled. GP emergency and after-hours rules.",
  },
] as const;
export default function Home() {
  return (
    <>
      <TopBar>
        <Link href="/" className="brand-link" aria-label="Moka home">
          <BrandMark />
        </Link>
        <Breadcrumb title="Moka Agent" />
        <span className="sandbox">Fictional Sandbox Only</span>
        <ThemeToggle />
      </TopBar>
      <main className="launcher max-w-3xl mx-auto p-6">
        <h1 className="editorial-heading">Reception workspace</h1>
        <p>
          Manage appointments and callbacks, or test a patient’s journey with
          fictional data.
        </p>
        <div className="line my-5">
          <Link className="primary" href="/dashboard">
            Open Reception Dashboard
          </Link>
          <Link href="/simulator">Call &amp; WhatsApp Simulator</Link>
          <Link href="/book/sandton-smile-dental">Dental Booking</Link>
          <Link href="/book/soweto-family-gp">GP Booking</Link>
        </div>
        <h2>Modular Packages</h2>
        {packages.map((p) => (
          <article key={p.name}>
            <h3>{p.name}</h3>
            <p>{p.summary}</p>
          </article>
        ))}
        <h2>Sandbox Clinics</h2>
        {clinics.map((c) => (
          <article key={c.slug} className="line">
            <div className="grow">
              <h3>{c.name.replace(" (Sandbox)", "")}</h3>
              <p>
                {c.type} · {c.languages}
              </p>
              <code>{c.number}</code>
            </div>
            <Link href={"/book/" + c.slug}>Open booking page →</Link>
          </article>
        ))}
        <footer className="mt-8 text-muted-foreground">
          Fictional sandbox only. Not approved for live patient data. Gate B
          (real callers) and Gate C (e-scripts) remain closed. Emergency and
          after-hours wording shown anywhere in this project is sandbox wording
          and has not been clinically approved.
        </footer>
      </main>
    </>
  );
}
