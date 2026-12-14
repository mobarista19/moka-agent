# Stage 10 | WhatsApp agent

14 December 2026 • Draft pull request, not merged. Sandbox only.

## What it does

Every new WhatsApp text that reaches `/api/webhooks/whatsapp` now goes to one agent (`src/lib/agent/`), which replies like a practice front desk:

1. **Safety rules first, no model involved.** Emergencies get the referral numbers and no booking. Medicine and script requests go to staff. "Human" (or similar) logs a callback.
2. **Bookings follow the clinic's booking mode.**
   - `direct_booking`: offers up to two live open slots (it understands "tomorrow", weekdays, "morning"/"afternoon", in English and Setswana), takes the patient's pick and name, inserts the appointment, and confirms only after the database accepts it. If someone took the slot meanwhile, it offers fresh ones.
   - `callback_queue`: logs a callback request and says plainly it is a request, not a confirmed appointment.
3. **Practice questions** (hours, services, fees, booking link) are answered from the clinic's own settings. Anything else becomes a callback for staff.
4. **Reschedules and cancellations** go to staff as callbacks.
5. **First contact** carries the AI disclosure. After hours, the reply says the practice is closed and gives the emergency numbers.

ICD-10, symptoms and medical advice are out of scope for this version.

## Privacy rule kept

Nothing the patient types is stored. The conversation state (`whatsapp_agent_conversations`) holds only the offered slot times, the picked slot, the service id and the name to book under, and expires after 24 hours. The new `callback_requests.staff_note` is built only from structured booking details (request type, service, preferred day and time of day, language, after hours). A test checks that a symptom in the message never reaches the note.

## The brain

- With no settings, the agent uses built-in keyword rules. The simulator and tests run this way, with no outside service.
- With `ANTHROPIC_API_KEY` and `MOKA_AGENT_MODEL` set, a Claude model reads each message and returns a small JSON decision. The rules answer if the model fails or takes longer than `MOKA_AGENT_TIMEOUT_MS` (default 8 s).
- The model never books. Booking replies and times are always written by our code from live data. Replies the model writes (greetings, practice answers) pass a guard that rejects booking claims, medical advice, links and times that are not the practice's opening times.

## Sending

Replies are free-form WhatsApp session messages (allowed inside 24 hours of the patient's message) with a typing indicator. They stay in **dry-run** unless all three hold: `WHATSAPP_ACCESS_TOKEN` is set, the clinic is not a sandbox clinic, and `MOKA_AGENT_SEND_REPLIES=true`. Sandbox clinics never send.

## Files

- `src/lib/agent/agent.ts` runs one turn; `brain.ts` (rules), `anthropic-brain.ts` (model), `guard.ts`, `staff-note.ts`, `state.ts`, `practice-info.ts`, `index.ts`.
- `supabase/migrations/0005_whatsapp_agent.sql`: `staff_note` column and the conversation table (RLS on, no staff access).
- Webhook and simulator routes use the agent; the simulator has "Start a new WhatsApp conversation". The reception inbox shows the staff note.
- New dependency: `@anthropic-ai/sdk` 1.20.0 (lockfile updated).

## Not done yet (needs the founder's yes)

- Install packages and run the full suite (`npm ci && npm run typecheck && npm test`). The 28 new agent tests passed in a local run without the packages installed; the existing suite has not been run on this branch.
- Run migration 0005 on a live database.
- Choose the model and add the Anthropic key, if using the model brain.
- Turn on real replies with `MOKA_AGENT_SEND_REPLIES=true` (Gate B still applies before real patients).
