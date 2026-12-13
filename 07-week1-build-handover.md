# 07 | Week 1 build handover: sandbox foundation

13 December 2026 • Written for the founder, in plain English. **Fictional sandbox only. Not approved for live patient data.** Gate B (real callers) and Gate C (e-scripts) are still closed and nothing in this build opens them.

## The short version

The safe base of Moka is built and checked. It is code and a database design, not a finished product: there is no phone line, no WhatsApp and no reception screen yet. Those arrive in Week 2 and plug into what exists now.

- **All three automatic checks pass:** type check (no errors), 181 automatic tests (all pass), production build (succeeds).
- **The database design is proven on a test copy of Postgres**, including the two promises that matter most: one clinic can never see another clinic's records, and two people can never book the same time slot. I also broke those rules on purpose to prove the test would catch it, and it did.
- **Nothing real is in here.** Two invented clinics, invented patients, invented phone numbers (`+27 11 000 xxxx`, a range that isn't in use) and no passwords or keys.
- **Not yet proven:** the database scripts have not been run on a real Supabase project, and the Retell + Twilio phone test has not been done. Both are on your checklist below.

## What was built

### 1. The project (a website that will hold everything)
A Next.js + TypeScript + Tailwind project in the project folder. Your existing planning documents (`HANDOVER.md`, `01`, `02`, `03`, `05`, `06`) were **not changed**. `.env.example` lists the settings needed later, with placeholders only. Real settings go in a private `.env.local` file that git is told to ignore, so they cannot be committed by accident.

### 2. The database (three versioned scripts, plus one parked)
All in the `supabase/` folder. Run them in order.

| File | What it does, in plain words |
|---|---|
| `migrations/0001_phase1_schema.sql` | Creates the 10 Phase 1 tables: clinics, staff members, service types, patients, guardians, call logs, appointments, callback requests, WhatsApp messages, audit log. **Admin details only**: no clinical notes, no ID numbers, no medical aid numbers. Johannesburg time is the only allowed time zone. Appointments cannot end before they start. A clinic's staff transfer number cannot equal its Twilio number (that would loop a call back into Moka). Repeat requests are caught by unique keys. **The double-booking lock is in the database itself**: two confirmed appointments for the same clinic can't overlap, however many callers try at once. Back-to-back slots (9:00–9:30 then 9:30–10:00) are fine. |
| `migrations/0002_rls_policies.sql` | Locks every table so a staff member sees only their own clinic's rows. People who aren't logged in (`anon`) get **no access at all** to patient, call or appointment tables. The audit log is add-only: staff cannot rewrite history. Only a clinic owner or admin can change clinic settings. |
| `migrations/0003_sandbox_seed.sql` | Adds the two invented clinics, their visit types, a few invented patients, sample appointments for tomorrow morning, and sample callbacks. Safe to run twice. |
| `migrations_deferred/future_gate_c_escripts.sql` | **Do not run in Phase 1.** A parked blueprint for e-scripts, kept outside the normal folder so no tool applies it by accident. The database itself refuses Schedule 6, more than 6 repeats, physiotherapy clinics, and any clinic without e-scripts switched on. Schedule 5 is held as draft-only. Any edit to a script wipes the doctor's review, so a signature can never attach to a changed draft. |
| `tests/rls_isolation_test.sql` | The proof script (see checklist). Runs inside a transaction that is rolled back, so it leaves nothing behind. |

**The two invented clinics**
1. **Sandton Smile Dental (Sandbox)**: dental, English, direct booking, both packages on, test number `+27110000001`.
2. **Soweto Family GP (Sandbox)**: GP, English and Setswana/mixed language, direct booking, both packages on, GP emergency and after-hours wording, test number `+27110000002`.

### 3. The safety and booking engine (`src/lib/`)

| Piece | What it does |
|---|---|
| `timezone.ts` | Everything in Johannesburg time (UTC+2, no daylight saving). Works out open/closed (opens at exactly 08:00, closes at exactly 17:00), after-hours, the next opening time, and the list of slots for a day. It never reads the computer's own clock zone, so a server in Europe or a laptop in the US gives the same answer. |
| `safety.ts` | Spots possible emergencies (chest pain, trouble breathing, heavy bleeding, stroke signs, fainting, severe allergic reaction, suicidal crisis, baby with high fever, swelling that blocks swallowing or breathing) and answers with **only** "hang up and dial 10177, 112 or Netcare 911 on 082 911". It never diagnoses. Sends all medicine and prescription talk to staff with zero promises. Writes the upfront "I'm an AI, say 'human' for a person" opening (HPCSA Booklet 20). Builds the after-hours message: says plainly no doctor is on call tonight, gives the emergency numbers first, then offers tomorrow's slots (direct booking) or a callback at opening time (callback queue). Scrubs names, phone numbers, emails and 13-digit ID numbers out of audit-log entries. |
| `webhook-auth.ts` | Checks that a message really came from Twilio, Retell or Meta WhatsApp, using their signature scheme, with tamper-proof comparison. Anything missing, altered, or (for Retell) older than 5 minutes is rejected. Privileged database access is only available after a check has passed. |
| `booking.ts` | The slot maths. Finds open slots, detects clashes, and when a slot is taken offers the **next two** open slots. A caller at 23:10 is offered tomorrow's first slots. If the clinic is on callback queue mode it never promises a time. Also has helpers for "this retry was already saved" and "someone just took that slot". |
| `voice/adapter.ts` | A plug-in socket for the voice vendor, with Retell as the first plug. Builds the Retell settings: Johannesburg time, recording off (not switchable in Phase 1), minimal data kept, AI disclosure as the first line. After two failed tries understanding a caller, it apologises, offers a staff transfer (staffed hours only) and/or a WhatsApp text, and never hangs up on them. |
| `supabase/` helpers | Two separate doors to the database. The staff door obeys the clinic-isolation rules. The "all access" door can only be opened with proof that a webhook signature was checked. |

### 4. The status page
`src/app/page.tsx` shows a plain page headed **"Fictional Sandbox Only. Not Approved for Live Patient Data."**, the two packages (Base Reception, Voice AI Add-on) and the two invented clinics. I loaded the built page and confirmed all of that appears. No database connection is needed to see it.

## Exact commands and results

Run from the project folder. Results are from the final run on 13 December 2026.

| Command | Result |
|---|---|
| `npm run typecheck` | **Pass**, 0 errors (strict TypeScript, including checks for missing array items) |
| `npm test` | **Pass**: 5 files, **181 tests**, 0 failed (about 0.1 seconds) |
| `npm run build` | **Pass**: compiled, type-checked, 3 pages generated |
| `npm audit` | 0 known vulnerabilities |

Tests by area: timezone 36 · safety 67 · webhook signatures 29 · booking 32 · voice adapter 17. They cover opening and closing boundaries to the second, overnight booking for tomorrow morning, a Saturday afternoon call rolling to Monday, double-booking and the next-two-slots fallback, GP and dental emergencies, medicine escalation, personal-data scrubbing, and valid / tampered / missing / out-of-date signatures. The tests run deliberately with the computer's clock zone set to Los Angeles, to prove nothing depends on it.

**Database check.** `psql`/Docker aren't installed on this Mac, so I ran all the SQL on an in-memory test copy of Postgres (PGlite). Result: migrations 0001–0003 apply cleanly (0003 twice), the isolation script prints **15 PASS lines and "ALL TESTS PASSED"**, and the parked e-script file loads and its guardrails reject Schedule 6, 7 repeats, physio clinics and clinics without e-scripts. Two deliberate sabotages (a leaky patients rule, and removing the double-booking lock) each made the script fail, as they should. This is strong evidence, but it is a stand-in for real Supabase, which is why the checklist below still matters.

## Your Week 1 manual checklist (the short list)

1. **Create a free Supabase project in the EU (Frankfurt or Zurich).** Keep the project URL, anon key and service-role key somewhere private. Never paste them into a chat or a committed file; put them in `.env.local`.
2. **Run the migrations.** In the Supabase SQL editor, paste and run `0001_phase1_schema.sql`, then `0002_rls_policies.sql`, then `0003_sandbox_seed.sql`. Do not run the file in `migrations_deferred/`.
3. **Run the isolation proof.** Paste all of `supabase/tests/rls_isolation_test.sql` and run it. You want a list of `PASS` lines ending with `ALL TESTS PASSED`. Any line starting `FAIL` means stop and tell the engineer. It leaves no data behind.
4. **Run the Retell + Twilio SA caller-ID live test** (the one open gate-keeping test from Stage 03/06): confirm Retell accepts a Twilio SA SIP trunk, that a transfer to a staff phone shows a **verified South African caller ID** (otherwise Twilio's rate jumps about 7.5×), and how Retell copes with South African accents and Setswana/English mixing. Use only your own phone and fictional details. **Never dial 10177, 112 or 082 911 in any test.**
5. *(From Stage 03/06, not code)* Walk through the 20 invented calls with a receptionist and the clinical lead, including emergency, medication, identity, language and "no AI please" cases. The wording in this build is sandbox wording only.

## Things to know (caveats)

- **Node.js is installed** at `~/.local/node` (v26.14.0), although your global notes say it isn't. Everything ran with it. Only project-local packages were installed (in `node_modules`, which git ignores); nothing global. Package list is in `package.json`; I chose TypeScript 5.9 over the brand-new 7.x for compatibility.
- **Nothing was committed.** The new files are uncommitted; `package-lock.json` is included on purpose so builds are repeatable.
- **`HANDOVER.md` index is not updated** (I was told not to touch it). Its item 7 still says "in progress"; whoever resumes should refresh it.
- **One deliberate change from the brief:** the "transfer number must differ from Twilio number" rule is written so that a clinic with *no* transfer number yet is allowed. A bare `IS DISTINCT FROM` would have rejected clinics where both are empty. Equal numbers are still rejected (proven in the test).
- **Emergency detection is English only.** Setswana and mixed-language emergency phrases are **not** covered yet and need a doctor and a native speaker to supply them before Gate B. It is deliberately over-careful: "no chest pain" still triggers the referral, because a false alarm costs one sentence and a miss could cost a life. The WhatsApp/voice flows must run this check on every message.
- **All emergency, after-hours and AI-disclosure wording is sandbox wording**, not approved by a doctor or lawyer. Tests mention 10177/112/082 911 only as text the message must contain; nothing in the code or tests dials anything.
- **Retell details to confirm in the live test:** language is set to `en-GB` as the closest English option; vendor data storage is `basic_attributes_only` with a 7-day retention value. Retell's signature format was checked against their own SDK. Prompt and tools attach to Retell's LLM object in Week 2.
- **Seed appointments are "tomorrow" relative to when the seed is run** (in Johannesburg time), and may land on a Sunday. That is fine for sandbox data.
- **Slot buffers** (e.g. 15 minutes cleaning time) are respected when *offering* slots. The database lock itself checks only the exact start/end, so a booking made by another route could sit directly after one. Week 2's routes must always use `planBooking`.
- **Supabase types are hand-written** from the schema. After the real project exists, regenerate them (command is in `src/lib/supabase/types.ts`).

## What Week 2 snaps onto

- Webhook routes (`/api/webhooks/twilio/*`, `retell/*`, `whatsapp`) call the signature checkers, then `requireVerified` → `createServiceRoleClient`, look the clinic up from provider IDs, call `planBooking` / `classifyMessage`, and write with `buildIdempotencyKey`. On `23P01` they call `recommendAlternatives` again; on `23505` they treat it as a harmless retry.
- Audit rows go through `sanitizeAuditMetadata` first.
- The reception dashboard reads through `createStaffClient`, so isolation is enforced by the database rather than by page code.
- Still to build in Week 2: those routes, the callback queue screen, the 5-minute overdue-escalation job, and staff login.
