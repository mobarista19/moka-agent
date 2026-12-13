import Link from "next/link";

const packages = [
  {
    name: "Package 1: Base Reception",
    summary:
      "Missed-call WhatsApp follow-up plus a staff callback queue. Handles English, Setswana and mixed-language replies over text.",
    items: ["Neutral WhatsApp follow-up", "Reception callback queue", "Overdue reminders for staff"],
  },
  {
    name: "Package 2: Voice AI Add-on",
    summary:
      "A 24/7 AI phone receptionist (Retell + Twilio South Africa) that opens by saying it is an AI, checks for emergencies first, and books live slots or logs a callback.",
    items: ["AI disclosure and human opt-out", "Emergency referral first", "After-hours next-day booking"],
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
    notes: "Direct booking. Both packages enabled. GP emergency and after-hours rules.",
  },
] as const;

export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div
        role="status"
        className="mb-8 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
      >
        Fictional Sandbox Only. Not Approved for Live Patient Data.
      </div>

      <header className="mb-10">
        <p className="text-sm font-medium uppercase tracking-wide text-slate-500">Week 2 of 4</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Moka Agent: Interactive Sandbox</h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Test the clinic booking pages, manage live appointments and callbacks in the reception dashboard, or simulate
          phone calls, emergencies, and Setswana/English WhatsApp replies — all using fictional data.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/dashboard"
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Open Reception Dashboard
          </Link>
          <Link
            href="/simulator"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Open Call &amp; WhatsApp Simulator
          </Link>
          <Link
            href="/book/sandton-smile-dental"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Try Dental Booking Page
          </Link>
          <Link
            href="/book/soweto-family-gp"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Try GP Booking Page
          </Link>
        </div>
      </header>

      <section aria-labelledby="packages" className="mb-10">
        <h2 id="packages" className="mb-4 text-xl font-semibold">
          Two modular packages
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {packages.map((p) => (
            <article key={p.name} className="rounded-lg border border-slate-200 bg-white p-5">
              <h3 className="font-semibold">{p.name}</h3>
              <p className="mt-2 text-sm text-slate-600">{p.summary}</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">
                {p.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="clinics" className="mb-10">
        <h2 id="clinics" className="mb-4 text-xl font-semibold">
          Fictional sandbox clinics
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {clinics.map((c) => (
            <article key={c.slug} className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{c.name}</h3>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  Sandbox
                </span>
              </div>
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex gap-2">
                  <dt className="w-24 text-slate-500">Type</dt>
                  <dd>{c.type}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-24 text-slate-500">Languages</dt>
                  <dd>{c.languages}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-24 text-slate-500">Test number</dt>
                  <dd>{c.number}</dd>
                </div>
              </dl>
              <p className="mt-3 text-sm text-slate-600">{c.notes}</p>
              <div className="mt-4">
                <Link
                  href={`/book/${c.slug}`}
                  className="text-sm font-medium text-blue-700 hover:underline"
                >
                  Open public booking page →
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      <footer className="border-t border-slate-200 pt-4 text-xs text-slate-500">
        Gate B (real callers) and Gate C (e-scripts) remain closed. Emergency and after-hours wording shown anywhere in
        this project is sandbox wording and has not been clinically approved.
      </footer>
    </main>
  );
}
