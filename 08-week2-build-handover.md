# 08 | Week 2 build handover: interactive app, webhooks & reception dashboard

13 December 2026 • Written for the founder, in plain English. **Fictional sandbox only. Not approved for live patient data.** Gate B (real callers) and Gate C (e-scripts) remain closed.

## What you can actually do right now

Moka is now a **working, clickable web app** with all of its phone, WhatsApp, booking, and reception screens wired together. You can open it on your computer right now — with **R0 spent and zero external accounts needed** — using the built-in fictional sandbox store:

1. **Try the clinic public booking pages:**
   - Dental sandbox: `http://localhost:3000/book/sandton-smile-dental`
   - GP sandbox: `http://localhost:3000/book/soweto-family-gp`
   - Pick a visit type and a live Johannesburg time slot, confirm a booking, try booking the same slot twice (it blocks double-booking and offers the next 2 open times), or type `"chest pain"` / `"repeat prescription"` in the note box to see the safety guardrails trigger immediately.
2. **Manage bookings & callbacks in the Reception Dashboard:**
   - `http://localhost:3000/dashboard`
   - Switch between **Sandton Smile Dental** and **Soweto Family GP** to see strict clinic separation.
   - Manage **Live Appointments** (Complete, No-show, Cancel to free the slot).
   - Work the **Callback Queue** (Claim, Contacted, Confirmed Visit, Close, or send a Neutral WhatsApp follow-up).
   - Click **Run Overdue SLA Check** to watch the seeded overdue GP ticket automatically escalate and appear in the **Zero-PII Audit Trail**.
   - Toggle **Direct Live Booking vs. Callback Queue** and **Package 1 (Base WhatsApp) vs. Package 2 (Voice AI Add-on)** under **Clinic Settings** (and test the call-loop guard by trying to set the transfer number equal to the Twilio number).
3. **Test phone calls & Setswana/English WhatsApp without paying for minutes:**
   - `http://localhost:3000/simulator`
   - One-click presets test: GP chest-pain emergency, 11pm after-hours next-morning booking, Setswana + English code-switched WhatsApp reply, Schedule 5/6 repeat script routing, and caller declining AI ("human" opt-out). Every simulated ticket/booking lands live in `/dashboard`.

### How to open it on your Mac right now
In Terminal inside this project folder:
```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm run dev
```
Then open `http://localhost:3000` in your browser.

---

## What was built in Week 2

### 1. Plug-and-play data layer (`src/lib/repo/`)
- **`DemoMemoryRepository` (`demo-store.ts`):** Runs locally at R0 when Supabase isn't configured (`MOKA_DEMO_MODE=true`), enforcing the exact same clinic isolation, double-booking overlap lock (`23P01`), true retry idempotency, call-loop guard, and zero-PII audit scrubbing.
- **`SupabaseRepository` (`supabase.ts`):** Drops straight onto either **managed Supabase EU** OR a **local Postgres / self-hosted Supabase on a clinic's existing always-on PC** without changing any app code.

### 2. All 7 signed phone & WhatsApp webhooks (`src/app/api/webhooks/`)
Every route verifies the provider's cryptographic signature first (`401` if invalid or missing) and looks up the clinic from server-stored provider IDs:
- `POST /api/webhooks/twilio/voice` — routes Voice AI clinics (`has_voice_ai = true`) via SIP to Retell with verified SA caller ID; routes Base-only clinics (`has_voice_ai = false`) to an honest emergency + closed/missed-call voice message and triggers an async neutral WhatsApp follow-up.
- `POST /api/webhooks/twilio/status` — updates call duration and dropped/failed outcomes.
- `POST /api/webhooks/retell/availability` — returns next open Johannesburg slots (and after-hours wording when closed), zero patient PII.
- `POST /api/webhooks/retell/book-appointment` — emergency/medication check first, true idempotent retry handling, atomic booking in `direct_booking` mode (or next 2 slots on conflict), callback fallback in `callback_queue` mode, optional async neutral WhatsApp confirmation.
- `POST /api/webhooks/retell/callback-request` — saves idempotent callback tickets with SLA deadlines and routes medication enquiries to `medication_staff_only`.
- `POST /api/webhooks/retell/events` — saves call outcomes, language, and code-switching flags without storing raw clinical transcripts.
- `GET` & `POST /api/webhooks/whatsapp` — handles Meta's verification handshake, deduplicates repeated deliveries, updates delivery receipts, and triages English, Setswana, and mixed code-switching text replies.

### 3. Public booking, staff dashboard & escalation routes
- `GET /api/public/[slug]/availability` & `POST /api/public/[slug]/book` — powers the clinic's public booking website using the same overlap-locked calendar.
- `GET /api/callbacks`, `PATCH /api/callbacks/[id]`, `POST /api/callbacks/[id]/whatsapp-followup` — staff callback queue and neutral template follow-up.
- `GET /api/appointments`, `PATCH /api/appointments/[id]` — staff appointments view and status updates.
- `GET` & `PATCH /api/clinic/settings` — owner/admin package toggles, booking mode, SLA timer, and call-loop protection.
- `POST /api/cron/sla-escalations` — secret-authenticated 5-minute overdue escalation sweep.
- `POST /api/sandbox/simulate` — sandbox-only call & WhatsApp simulator (automatically disabled in live production).

### 4. Two R0/low-cost deployment paths ready
- **Option A — On the clinic's own existing always-on PC (R0 hosting):** See [`docker-compose.clinic-pc.yml`](docker-compose.clinic-pc.yml). Runs Postgres 16 inside the clinic in South Africa plus a free outbound-only Cloudflare Tunnel (no open router ports needed).
- **Option B — Managed Supabase EU (R0 Free tier for demo, ~R450/mo Pro shared across clinics later):** Paste `.env.local` keys and run `supabase/migrations/0001`–`0003`.

---

## Verification results (final run, 13 December 2026)

| Command | Result |
|---|---|
| `npm run typecheck` | **Pass**, 0 errors |
| `npm test` | **Pass**, 6 test files, **189/189 tests passed** (181 Week 1 core tests + 8 end-to-end API route tests) |
| `npm run build` | **Pass**, all 21 pages & API routes compiled cleanly |

---

## Next step: Week 3 (real call & WhatsApp testing — still testers only)
1. Plug in one test Twilio SA number + Retell sandbox agent + Meta WhatsApp test number in `.env.local` (either on a free Supabase EU project or on a clinic PC via Cloudflare Tunnel).
2. Run the **Retell + Twilio SA caller-ID live test** (verifying SA caller ID on transfers so rates don't jump ~7.5×).
3. Run the 50 staged tester calls (South African accents, Setswana/English WhatsApp code-switching, simultaneous double-booking attempts, and after-hours flows).
4. Complete **Gate B** (SA POPIA lawyer check, clinic operator contract, doctor-signed GP emergency & Setswana phrases) before allowing any real patient call.
