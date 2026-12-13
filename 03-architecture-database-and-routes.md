# Stage 03 handover | Architecture, database and routes (4-week lean MVP)

13 December 2026 · Engineering blueprint for the **4-week fictional-data sandbox demo** (Gate A locked). Written in plain language first, followed by the exact database schema and Next.js API routes for engineering.

> **Important boundaries:**
> - **Gate A (open):** Build and test everything below using **fictional data only** (English dental demo, built cleanly so it can switch to the real multilingual GP clinic later).
> - **Gate B (still closed):** Do not connect a real clinic's callers until legal contracts (POPIA operator contract + s72/s57(1)(d) legal opinion), HPCSA Booklet 20 / RICA scripts, doctor-approved GP emergency wording, and the live Retell + Twilio SA caller-ID test pass.
> - **Gate C (still closed):** Electronic prescriptions (`script_requests`) are included only as a **disabled future blueprint**. Do not build or enable live prescribing in the 4-week MVP.

---

## 1. Plain-language overview (how Moka works)

Think of Moka as **three simple boxes** instead of a complicated web of servers:

1. **The Clinic Dashboard & Booking System (Next.js website + Supabase EU database)**
   - Moka acts as the clinic's **single live booking system** (`booking_mode = 'direct_booking'`) — powering the AI receptionist, the clinic's modern public booking page, and reception's dashboard from one shared calendar so double-booking is impossible (even when a patient calls at 11pm to book tomorrow morning).
   - For any clinic still locked into an external closed PMS (like GoodX), a per-clinic switch (`booking_mode = 'callback_queue'`) safely falls back to collecting callback requests instead of guessing availability.
   - Reception staff also see one live **Callback Queue** for urgent reviews, medication enquiries, human opt-outs, and follow-ups, with overdue timers so nothing gets forgotten.
   - Because each clinic's data is locked inside its own private lane (Postgres Row-Level Security), Clinic A can never see Clinic B's callers.
   - **Why cloud (Supabase EU) and NOT clinic office PCs:** Hosting on a clinic's own PC fails in South Africa (load-shedding, office PCs switched off at 5pm, security risk of exposing an office router to public webhooks, and IT support headaches). Cloud hosting is **not** the expensive part: Supabase EU Free is R0 for the demo, and Supabase EU Pro (~R450/month) shared across 5–10 clinics is only **R45–R90 per clinic per month**. We keep the database **admin-only** (names, phone numbers, appointment times — zero diagnoses, ID numbers, medical aid numbers, or scripts).

2. **Package 1 — Base Reception (Missed-Call WhatsApp + Callback Queue)**
   - A patient calls the clinic and nobody answers (or it's after hours).
   - The clinic's existing phone line forwards the unanswered call to Moka's South African Twilio number.
   - If the clinic only has the Base package, Twilio plays a short clinic message (including the emergency warning) and immediately triggers a **neutral WhatsApp message** via Meta's Cloud API directly.
   - The patient replies on WhatsApp in **English, Setswana, or mixed code-switching** — written AI handles South African languages far more accurately and ~10× cheaper than live voice AI — and Moka drops a clean callback ticket into reception's dashboard.

3. **Package 2 — Voice AI Add-on (Retell AI + Twilio SA SIP Trunk)**
   - If the clinic turns on the Voice AI package (`has_voice_ai = true`), the forwarded call goes straight to **Retell AI**.
   - Retell opens with the mandatory AI disclosure (HPCSA Booklet 20) and an option to skip AI, checks immediately for medical emergencies (especially strict for GP practices — tells callers to hang up and dial 10177 / 112 / 082 911 because Twilio cannot dial SA emergency numbers), never reveals patient history, and saves a **callback request** (never promising a confirmed appointment!).
   - If a call happens after hours, Retell first gives the emergency instruction (*"The practice is closed — if this is a medical emergency, hang up and dial 10177, 112, or Netcare 911 on 082 911"*). For non-urgent visits, if `booking_mode = 'direct_booking'`, Retell checks live slots in Moka and **books a confirmed appointment for the next open day**; if `booking_mode = 'callback_queue'`, it logs a callback request for opening time.

### What we deliberately left OUT of the 4-week MVP (to stay fast and cheap)
- **No `n8n` automation server** — Next.js API routes handle webhooks directly (one fewer server to pay for, secure, or debug).
- **No external PMS integrations (GoodX / Healthbridge) or Google/Outlook OAuth sync** — Moka's own `appointments` table is the source of truth (with `callback_queue` mode as safe fallback for external-PMS clinics).
- **No self-hosted clinic PC hosting** — cloud-hosted Supabase EU + Next.js keeps the 24/7 receptionist online through load-shedding and closed office hours.
- **No self-hosted voice (QuickVoice / LiveKit)** — keep Retell behind a small code wrapper (`lib/voice/`) so you can swap voice vendors later if volume justifies it.
- **No self-serve billing (`create-checkout`) or auto-agent creation (`create-agent`)** — onboard your first clinics manually.
- **No live e-scripts** — medication callers are flagged `medication_staff_only` for clinic staff to handle manually until Gate C clears.

---

## 2. How the pieces talk to each other (system flow)

```mermaid
flowchart LR
    Caller["Patient Call (011/021)"] --> ClinicLine["Clinic Phone (Unanswered / After Hours)"]
    ClinicLine -->|"Call Forwarding"| Twilio["Twilio SA Local Number"]
    Twilio -->|"Package 2: has_voice_ai = true"| Retell["Retell Voice AI (SIP Trunk)"]
    Twilio -->|"Package 1: Base Only"| BaseFlow["Play Emergency/Closed Msg + Hangup"]
    Retell -->|"Verified Webhook"| API["Next.js API Routes"]
    BaseFlow -->|"Verified Webhook"| API
    API -->|"Save Admin Ticket Only"| DB["Supabase EU (Postgres + RLS)"]
    API -->|"Async Neutral Template"| WA["Meta WhatsApp Cloud API"]
    WA -->|"Patient Reply (EN / Setswana / Code-Switch)"| API
    DB -->|"Live Queue + Overdue Alerts"| Dash["Clinic Reception Dashboard"]
```

### Latency rules (keeping voice pauses under 2 seconds)
1. **Never make the caller wait for WhatsApp or email.** The webhook saves the callback request to Supabase, returns `200 OK` to Retell immediately, and fires WhatsApp/staff alerts asynchronously in the background.
2. **Pre-load clinic rules onto the voice agent.** Business hours, approved emergency script, and after-hours wording are synced to the clinic's Retell configuration rather than queried repeatedly mid-sentence.
3. **Keep voice tool calls to one single write.** During a call, Retell makes at most **one** API call (`POST /api/webhooks/retell/callback-request`) once it has the caller's name, callback number, and preferred window.

---

## 3. Fixes required over `alibhatti59/ai-receptionist-saas` (from Stage 01)

Treat the starter repo as **UI inspiration only**. Replace its backend completely:

| Starter repo flaw | How Moka fixes it in Stage 03 |
|---|---|
| Missing `supabase/schema.sql` & unproven clinic isolation | Versioned SQL migrations below with `ENABLE ROW LEVEL SECURITY` on every table + automated cross-clinic test (`Clinic A` cannot read/write `Clinic B`). |
| Trusts posted `agentId` and caller details with admin key | Verify cryptographic signatures (`x-retell-signature`, `X-Twilio-Signature`, `X-Hub-Signature-256`) and look up `clinic_id` strictly from server-stored provider IDs. |
| `Asia/Karachi` timezone & unzoned dates | Store all timestamps in UTC (`timestamptz`) and compute business hours / display times in `Africa/Johannesburg`. |
| Duplicate records on retries & unverified DB inserts | Enforce `UNIQUE` idempotency keys (`external_call_id`, `idempotency_key`, `meta_message_id`) and confirm to callers **only** after DB commit succeeds. |
| Writes patient names to logs & blocks calls waiting for email | `audit_events` logs record IDs only (zero PII); notifications run asynchronously after commit. |
| Unauthenticated `/api/create-web-call` | Require logged-in staff session, check `clinic_members`, rate-limit, and point only to a dedicated **fictional-data sandbox agent**. |

---

## 4. Exact Supabase database schema (EU — Frankfurt or Zurich)

Every table includes `clinic_id` (except `clinics` itself) and enforces **Row-Level Security (RLS)** via a helper function `public.is_clinic_member(target_clinic_id uuid)`.

### 4.1 Phase 1 tables (build these in the 4-week MVP)

| Table | Plain-English purpose | Key columns (admin-only — no clinical notes or ID numbers) |
|---|---|---|
| `clinics` | One row per practice, its package flags, booking mode, hours, and approved safety wording | `id (uuid PK)`, `slug (text UNIQUE)`, `name`, `specialty ('dental' \| 'gp' \| 'vet' \| 'physio')`, `city`, `timezone (default 'Africa/Johannesburg')`, `is_sandbox (bool default true)`, `booking_mode ('direct_booking' \| 'callback_queue' default 'direct_booking')`, `has_voice_ai (bool default false)`, `has_escripts (bool default false)`, `twilio_number_e164 (unique)`, `direct_transfer_number_e164` *(must never equal clinic forwarding number)*, `retell_agent_id (unique)`, `whatsapp_phone_number_id (unique)`, `business_hours_json (jsonb)`, `emergency_script_text`, `after_hours_script_text`, `default_callback_sla_minutes (int default 60)`, `escalation_contact_phone`, `created_at` |
| `clinic_members` | Links logged-in staff accounts to their clinic and role | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `user_id (FK -> auth.users)`, `role ('owner' \| 'clinician' \| 'reception' \| 'admin')`, `display_name`, `is_active (bool default true)`, `created_at`. `UNIQUE (clinic_id, user_id)` |
| `service_types` | Bookable visit types and slot lengths per clinic (e.g., 30-min Dental Check-up, 20-min GP Consultation) | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `name`, `duration_minutes (int default 30 CHECK > 0)`, `buffer_minutes (int default 0 CHECK >= 0)`, `is_bookable_online (bool default true)`, `is_active (bool default true)`, `created_at` |
| `appointments` | **Source-of-truth live bookings** shared by Voice AI, WhatsApp, public clinic web booking, and reception — prevents double-booking inside Postgres | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `service_type_id (FK -> service_types)`, `patient_id (FK -> patients, nullable)`, `call_log_id (FK -> call_logs, nullable)`, `idempotency_key (text UNIQUE)`, `patient_name`, `patient_phone_e164`, `starts_at (timestamptz)`, `ends_at (timestamptz, CHECK ends_at > starts_at)`, `status ('confirmed' \| 'cancelled' \| 'rescheduled' \| 'no_show' \| 'completed')`, `source ('voice_ai' \| 'whatsapp' \| 'web_booking' \| 'staff')`, `created_at`, `updated_at`. **Hard overlap lock:** `EXCLUDE USING gist (clinic_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status = 'confirmed')` (requires `btree_gist` extension) |
| `patients` | Minimal contact card (NO diagnoses, NO SA ID, NO medical aid in Phase 1) | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `full_name`, `phone_e164`, `preferred_language (default 'en')`, `whatsapp_opt_in (bool default false)`, `whatsapp_opt_in_at (timestamptz)`, `created_at`, `updated_at`. `UNIQUE (clinic_id, phone_e164)` |
| `guardians` | Parent/guardian link for minors or dependants so staff verify authority first | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `patient_id (FK -> patients)`, `guardian_name`, `phone_e164`, `relationship`, `authority_verified_by_staff (bool default false)`, `verified_at (timestamptz)`, `created_at` |
| `call_logs` | Operational log of each call (recording OFF by default; no full clinical transcripts) | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `external_call_id (text UNIQUE)`, `channel ('voice_ai' \| 'missed_call_whatsapp' \| 'web_sandbox')`, `caller_phone_e164`, `is_after_hours (bool)`, `ai_disclosed (bool)`, `recording_enabled (bool default false)`, `detected_language`, `code_switching_detected (bool default false)`, `emergency_triggered (bool default false)`, `outcome ('callback_requested' \| 'transferred' \| 'emergency_referred' \| 'declined_ai' \| 'whatsapp_sent' \| 'dropped' \| 'failed')`, `duration_seconds (int)`, `started_at (timestamptz)`, `ended_at (timestamptz)`, `created_at` |
| `callback_requests` | **The heart of Phase 1** — reception's live queue of appointment & callback requests | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `call_log_id (FK -> call_logs, nullable)`, `patient_id (FK -> patients, nullable)`, `idempotency_key (text UNIQUE)`, `source ('voice_ai' \| 'whatsapp' \| 'manual')`, `request_type ('new_appointment' \| 'reschedule' \| 'medication_enquiry' \| 'general_callback')`, `caller_name`, `caller_phone_e164`, `preferred_window`, `preferred_language (default 'en')`, `is_after_hours (bool default false)`, `urgency_flag ('routine' \| 'urgent_review' \| 'medication_staff_only')`, `status ('new' \| 'claimed' \| 'contacted' \| 'confirmed_visit' \| 'closed' \| 'escalated')`, `assigned_to_member_id (FK -> clinic_members, nullable)`, `response_due_at (timestamptz)`, `escalated_at (timestamptz)`, `closed_at (timestamptz)`, `created_at`, `updated_at` |
| `whatsapp_messages` | Tracks outbound neutral templates and inbound WhatsApp replies (including Setswana / code-switching) | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `callback_request_id (FK -> callback_requests, nullable)`, `meta_message_id (text UNIQUE)`, `direction ('outbound' \| 'inbound')`, `peer_phone_e164`, `template_name (nullable)`, `message_category ('utility' \| 'service')`, `delivery_status ('queued' \| 'sent' \| 'delivered' \| 'read' \| 'failed')`, `detected_language (nullable)`, `created_at` *(avoid storing raw clinical descriptions; redact/expire message text on a short retention schedule once closed)* |
| `audit_events` | Tamper-evident compliance log — **IDs only, zero patient names or phone numbers** | `id (uuid PK)`, `clinic_id (FK -> clinics)`, `actor_user_id (uuid nullable)`, `event_type`, `entity_type`, `entity_id (uuid)`, `metadata_no_pii (jsonb)`, `created_at` |

### 4.2 Row-Level Security (RLS) policy pattern (mandatory on every table)

```sql
-- Helper: checks if the signed-in staff user belongs to the row's clinic
create or replace function public.is_clinic_member(target_clinic_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1
    from public.clinic_members cm
    where cm.clinic_id = target_clinic_id
      and cm.user_id = auth.uid()
      and cm.is_active = true
  );
$$;

-- Example applied to callback_requests (repeat exact pattern for patients, guardians, call_logs, whatsapp_messages, audit_events)
alter table public.callback_requests enable row level security;

create policy "clinic_members_read_own_requests"
  on public.callback_requests for select
  using (public.is_clinic_member(clinic_id));

create policy "clinic_members_update_own_requests"
  on public.callback_requests for update
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));
```

- **Server webhooks** (Twilio, Retell, Meta) use the service-role client **only inside verified webhook handlers** after checking the cryptographic provider signature and resolving `clinic_id` from server configuration.
- **Browser / Dashboard** calls always use the signed-in staff user's JWT so RLS enforces clinic separation automatically.
- **Proof required before Gate B:** Automated test script creating `Sandbox Clinic A` and `Sandbox Clinic B` and proving `Clinic A` staff receive zero rows and `403/0-row` errors when querying or updating any `Clinic B` ID.

### 4.3 Phase 2 / Gate C table stub (`script_requests` — DO NOT ENABLE IN PHASE 1)

Kept in a separate migration (`migrations/future_gate_c_escripts.sql`) so Phase 1 stays legally clean and Stage 04 can snap in later without rewrites:

- `script_requests`: `id`, `clinic_id`, `patient_id`, `guardian_id (nullable)`, `prescriber_member_id`, `prescriber_council_number`, `schedule_class` *(CHECK constraint hard-blocking `'S6'` and holding `'S5'` disabled by default)*, `medicine_name`, `dosage_form`, `strength`, `quantity`, `dosage_instructions`, `repeats_allowed (int CHECK <= 6)`, `vet_species (nullable)`, `vet_withdrawal_period (nullable)`, `draft_pdf_sha256`, `clinician_reviewed_at`, `aes_provider ('trustfactory_direct' | 'zoho_trustfactory' | 'lawtrust' | 'impression')`, `aes_envelope_id`, `aes_signed_at`, `pharmacy_name`, `pharmacy_verified_contact`, `dispatch_status ('draft' | 'awaiting_signature' | 'signed' | 'dispatched' | 'pharmacy_acknowledged' | 'failed')`, `created_at`.
- **Hard guardrails baked into the schema:** (1) Clinic must have `has_escripts = true` and `specialty != 'physio'`; (2) `schedule_class = 'S6'` rejected at database level; (3) any edit to prescription fields clears `clinician_reviewed_at` and invalidates any draft hash; (4) zero per-script fee/rebate columns (Medicines Act s18A).

---

## 5. Exact Next.js API routes (`app/api/...`)

### 5.1 Inbound telephony & messaging webhooks (signature-verified, idempotent)

| Route | Method | Who calls it | What it does |
|---|---|---|---|
| `/api/webhooks/twilio/voice` | `POST` | Twilio SA number | Verifies `X-Twilio-Signature`. Looks up `clinic` by `To` number. Checks `Africa/Johannesburg` business hours (`is_after_hours`). If `has_voice_ai = true`, returns TwiML routing via SIP to Retell (passing `is_after_hours` and `clinic_id` context). If `has_voice_ai = false` (Base Package), plays the clinic's emergency + closed/missed-call notice, logs `call_logs`, triggers async neutral WhatsApp follow-up, and ends call cleanly. |
| `/api/webhooks/twilio/status` | `POST` | Twilio | Verifies `X-Twilio-Signature`. Updates `call_logs` (`duration_seconds`, `ended_at`, dropped/failed transfer alerts). |
| `/api/webhooks/retell/availability` | `POST` | Retell AI tool call | Verifies `x-retell-signature`. Looks up clinic from `agent_id`. Returns next available `Africa/Johannesburg` slots (typically 2–3 choices for tomorrow/requested day) based on `business_hours_json`, `service_types`, and existing confirmed `appointments`. Zero patient PII returned. |
| `/api/webhooks/retell/book-appointment` | `POST` | Retell AI tool call | Verifies `x-retell-signature`. If `booking_mode = 'direct_booking'`, atomically inserts into `appointments` with `idempotency_key`; on overlap conflict (`23P01`), returns the next 2 open slots instead of failing blindly. If `booking_mode = 'callback_queue'`, creates a `callback_requests` ticket instead. Sends async neutral WhatsApp confirmation only if opted in. |
| `/api/public/[slug]/availability` & `/api/public/[slug]/book` | `GET` / `POST` | Clinic public booking website | Powers the clinic's modernized web booking widget using the exact same `appointments` table & overlap lock as the AI receptionist (rate-limited, zero existing-patient PII exposed). |
| `/api/webhooks/retell/callback-request` | `POST` | Retell AI tool call | Verifies `x-retell-signature`. Resolves `clinic` strictly from `agent_id` (never trusts payload `clinic_id`). Uses `idempotency_key` (`call_id + ':request'`) so retries never create duplicates. Inserts into `callback_requests` (routing any medication mention to `urgency_flag = 'medication_staff_only'`), writes an ID-only `audit_events` row, triggers async WhatsApp confirmation *only if caller opted in*, and returns confirmation text + response deadline to Retell in <500ms. |
| `/api/webhooks/retell/events` | `POST` | Retell AI post-call webhook | Verifies `x-retell-signature`. Updates `call_logs` (`outcome`, `ai_disclosed`, `detected_language`, `code_switching_detected`, `emergency_triggered`, `duration_seconds`). Does **not** persist raw clinical transcripts in Phase 1. |
| `/api/webhooks/whatsapp` | `GET` / `POST` | Meta WhatsApp Cloud API | `GET`: verifies Meta webhook token. `POST`: verifies `X-Hub-Signature-256`. Deduplicates on `meta_message_id`. Handles delivery receipts and inbound patient replies (supporting English, Setswana, and code-switched text via a lightweight text LLM that asks for preferred callback window and updates/creates the `callback_requests` row; flags any emergency keywords with immediate 10177/112/082 911 referral text). |

### 5.2 Staff dashboard routes (authenticated via Supabase Auth + RLS)

| Route | Method | Who calls it | What it does |
|---|---|---|---|
| `/api/callbacks` | `GET` | Logged-in clinic staff | Lists the clinic's `callback_requests` (filterable by `status`, `is_after_hours`, `urgency_flag`, `preferred_language`). Enforced by RLS. |
| `/api/callbacks/[id]` | `PATCH` | Logged-in clinic staff | Claims a ticket (`status = 'claimed'`), marks contacted, marks `confirmed_visit` (for pilot ROI tracking!), or closes with outcome. Logs ID-only `audit_events`. |
| `/api/callbacks/[id]/whatsapp-followup` | `POST` | Logged-in clinic staff | Sends an approved, neutral pre-registered Meta utility template (e.g., *"Hi, [Clinic Name] tried to reach you about your appointment request. Please reply with a good time to call."*) — zero clinical details. |
| `/api/sandbox/web-call` | `POST` | Logged-in staff (demo only) | Replaces starter repo's unsafe `/api/create-web-call`. Requires login + `clinic_members` check + rate limit; creates a Retell browser test call strictly against the clinic's **sandbox fictional-data agent** with `Africa/Johannesburg` time. |
| `/api/clinic/settings` | `GET` / `PATCH` | Clinic `owner` / `admin` | Updates business hours, `default_callback_sla_minutes`, `escalation_contact_phone`, `direct_transfer_number_e164` (rejects save if equal to `twilio_number_e164` to prevent call loops!), and approved emergency/after-hours wording. |
| `/api/cron/sla-escalations` | `POST` | Scheduled job (every 5 min) | Authenticated with cron secret. Finds open `callback_requests` past `response_due_at` with `escalated_at IS NULL`, marks `escalated`, and sends a generic (zero-PII) alert to the clinic's backup owner. |

---

## 6. Special safety rules for the real GP trial clinic (Gate B checklist)

Because the real Phase 2 trial practice is a **doctor's office (GP)** handling **after-hours missed calls** and **Setswana / code-switching callers**, engineering must build these four guardrails from Day 1:

1. **GP-grade emergency interruption (voice & WhatsApp):** Any mention of chest pain, trouble breathing, heavy bleeding, fainting, severe allergic reaction, stroke signs, suicidal crisis, or high fever in a baby immediately stops the booking flow and gives the doctor-approved instruction to hang up and dial **10177, 112, or Netcare 911 (082 911)**.
2. **After-hours booking + emergency honesty:** Outside `business_hours_json` (`Africa/Johannesburg`), Moka states clearly that no doctor is on call tonight and gives immediate emergency numbers (**10177 / 112 / 082 911**). For routine visits, when `booking_mode = 'direct_booking'` (Moka is the clinic's live booking system), Moka **books a confirmed slot for the next open day** atomically; when `booking_mode = 'callback_queue'`, it logs a callback request for opening time.
3. **Code-switching safety net:** If Retell cannot understand a Setswana / code-switched caller after 2 attempts, it must **never** loop or hang up abruptly — it apologises, offers either a live transfer (during staffed hours) or an instant WhatsApp text message (where text AI handles Setswana/code-switching far better), and logs `code_switching_detected = true` so we measure real-world performance.
4. **HPCSA Booklet 20 opt-out:** Every voice call opens by stating Moka is an AI assistant for the practice and immediately gives a simple way to request a human callback without using AI.

---

## 7. Next step (4-week sandbox build plan)

- **Week 1:** Set up Supabase EU (Frankfurt/Zurich) free tier, run Phase 1 SQL migrations + RLS isolation tests, verify Retell + Twilio SA SIP trunk and SA caller ID on a test transfer, and lock the 20 fictional English dental test scripts (including GP-style emergency and after-hours edge cases).
- **Week 2:** Build the Next.js webhook routes (`/api/webhooks/twilio/*`, `/api/webhooks/retell/*`, `/api/webhooks/whatsapp`) + Reception Callback Queue dashboard + 5-minute overdue escalation cron.
- **Week 3:** Run 50 staged calls + WhatsApp tests (including South African accents, Setswana/English WhatsApp code-switching, duplicate webhooks, dropped calls, and after-hours flows).
- **Week 4:** Demo the complete two-package product (Base WhatsApp + Voice AI Add-on) on the fictional English dental practice, then review **Gate B** (SA lawyer POPIA sign-off, GP doctor emergency script approval, clinic operator contract) before touching any real patient calls.
