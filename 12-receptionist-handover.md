# Moka receptionist demo

**Fictional data only.** The typed receptionist works locally without provider credentials. Web audio is a separate, disabled-by-default Retell integration. No patient calls, prescribing, WhatsApp delivery, phone forwarding, public tunnel or live migrations are part of this demo. Gate B and Gate C remain closed.

## Run locally

Use the existing Node environment and locked dependencies. Run `npm ci` after pulling dependency changes. Start one Next.js process with `MOKA_DEMO_MODE=true npm run dev -- --hostname 127.0.0.1`. Use the same origin for both tabs. The in-memory demo diary, call sessions and reception queue live in that process. Restarting it discards changes. A serverless or multi-instance deployment would need shared session storage and transactional persistence first.

### Two-tab walkthrough

1. Open [Soweto Schedule](http://127.0.0.1:3000/dashboard?clinic=soweto-family-gp&view=schedule) and the [reception simulator](http://127.0.0.1:3000/simulator?clinic=soweto-family-gp). Choose **Typed test**, **Next weekday · 09:00** and **Start typed test**. The demo starts at the next weekday 09:00 in Johannesburg. “Tomorrow” means the day after that simulated date, shown in the call controls. The actual shared demo diary supplies the choices. Repeating the demo may change the times.
2. Enter “Dumela, I need a GP appointment tomorrow morning.” Then “Actually, only after ten. How much is it if I pay cash?” The demo GP starts with a standard R550 fee. The reply should offer only matching slots. Pick “The second one”, “Naledi Molefe”, “Use the demo number” and “The last digit is four”. Check the new read-back before saying “Yes, book it”. Say “No WhatsApp”. Check Schedule for **one** row with the corrected number ending in 0004. Choose a different window if someone has already filled the morning.
3. Open [Soweto Inbox](http://127.0.0.1:3000/dashboard?clinic=soweto-family-gp&view=inbox) in the dashboard tab. Select **New call**. Ask “Can the doctor renew my script? I’d rather speak to someone.” Accept the callback, enter a made-up contact such as 0820000087, then approve the read-back. Look for one staff-only request in the reception queue. No medication name, diagnosis or patient history belongs in the handoff.
4. Click **Claim**, **Simulate overdue**, **Contacted**, then **Close**. Inspect the in-app backup alert and find the same request under **Closed**. These actions never notify an outside contact. Schedule and Inbox update across tabs, on focus and through a ten-second refresh. The desk refresh leaves unrelated staff drafts intact.
5. Switch to [Sandton Smile Dental](http://127.0.0.1:3000/simulator?clinic=sandton-smile-dental). Ask for its fee and Friday hours. The seeded answers are R650 and a 16:00 close. The two GP records should be absent from the dental Schedule and Inbox. Choose **Callback only** and request a check-up tomorrow morning. No time is reserved. The scenario narrows the current call without changing practice settings.
6. Try **After hours** and **Current time**. Ask for a person, decline a callback or interrupt a pending booking with a fictional emergency. No routine request should follow an emergency. Never call emergency numbers in tests. Clear removes displayed lines. Ending or changing practice releases the device and clears the conversation. The ten-minute session holds structured details only.

The WhatsApp tab runs the existing separate demo agent. Voice never assumes the caller's number, sends messages, synchronises a chart to VeriClaim or accesses the clinician workspace. The local rules cover English and selected Setswana phrases. They cannot reliably interpret arbitrary speech, medical descriptions or dialects. Date exceptions in `MOKA_VOICE_HOURS_EXCEPTIONS` affect the voice calendar only. Configure the other booking channels separately before relying on an exception across the practice.

## Authorised Retell sandbox checklist

Keep the following disabled until a fictional provider rehearsal is separately authorised. Do not paste secrets into a prompt or commit environment files. Start with writes off.

```dotenv
MOKA_DEMO_MODE=true
RETELL_WEB_ENABLED=false
RETELL_SANDBOX_WRITES=false
RETELL_API_KEY=<private-server-key>
RETELL_WEBHOOK_API_KEY=<designated-signing-key>
RETELL_WEB_PUBLIC_KEY=public_key_<domain-restricted-browser-key>
RETELL_WEBHOOK_ORIGIN=https://hooks.example.test
RETELL_GP_AGENT_ID=agent_<approved-gp>
RETELL_DENTAL_AGENT_ID=agent_<approved-dental>
```

1. Use separate fictional agents, distinct from the database seed placeholders. Configure only approved test domains and those agents for the browser key. Do not give it general access to calls or recordings. The optional transcript needs a compatible monitoring permission. Keep it off unless explicitly authorised. The implementation uses a domain-restricted key without a reCAPTCHA challenge. If the key requires reCAPTCHA, integrate a fresh token per call first. Review the [web SDK](https://docs.retellai.com/deploy/web-call) and [language list](https://docs.retellai.com/build/language-support). Validate English accents and code-switching on real devices before claiming support for a language.
2. Use the settings from `src/lib/voice/adapter.ts`. Set the first message to exactly `{{moka_opening}}` once. Use the entries in `SAFETY_PROMPT_RULES` as the system instruction. Turn off transfer, recordings and all unneeded tools. Use English (UK) for initial testing, enable interruption and limit the call to ten minutes. Set storage to `basic_attributes_only` and a retention period of one to seven days. Configure the agent webhook URL on the origin above with the exact events path below. Enable `call_started`, `transcript_updated` and `call_ended`. The handler also accepts `call_analyzed`. The server [checks agent settings](https://docs.retellai.com/api-references/get-agent) before issuing the browser configuration and pins that version.
3. On a separately approved HTTPS reverse proxy, forward **only** the five POST paths below to the same sandbox process. Keep the body byte-for-byte intact, forward the signature header and turn off request body, error payload and query logging. Reject all other routes. Keep the dashboard, browser session API, staff and database routes private. Never publish the development server. A remote provider cannot call localhost. Follow [Retell signature verification](https://docs.retellai.com/features/secure-webhook). The designated signing key can equal the server API key only when the account actually uses that key for signing.
4. Create four synchronous [custom functions](https://docs.retellai.com/build/conversation-flow/custom-function) with empty object parameters and no additional properties. Use the full signed envelope with `call`, `args` and `name`. Disable args-only and speech during tool execution. Return only `spokenReply` to the speaking model. A conflict returns fresh alternatives as a successful tool response so the agent can speak them. Incomplete, stale or missing evidence must never authorise a write.

| Purpose | HTTPS path |
|---|---|
| Lifecycle and emergency interruption signals | `/api/webhooks/retell/events` |
| `reception_turn` for questions, selection, contact and read-back | `/api/webhooks/retell/reception-turn` |
| `check_availability` for a search or changed window | `/api/webhooks/retell/availability` |
| `book_appointment` for clear approval of the current read-back | `/api/webhooks/retell/book-appointment` |
| `create_callback_request` for final approval of a callback | `/api/webhooks/retell/callback-request` |

5. Once approved, enable `RETELL_WEB_ENABLED=true` for an isolated rehearsal. Choose **Voice call**, review processing, give consent and choose **Talk to Moka**. Verify the microphone indicator, interruption, mute, end, permission denial, network failure and open dashboard. Inspect the verified call ID, version, event order and full current-turn evidence without retaining raw payloads. Keep writes off unless the real provider consistently supplies ordered, final signed caller turns and the exact preceding read-back. Only then enable `RETELL_SANDBOX_WRITES=true` for fictional demo rows. The server rejects a mismatched tool, call, practice, version or state. It cannot recover omitted speech. If evidence is incomplete, leave the integration read-only and use the typed test.
6. Disable the switches and restart to return to the local demo. Leave [telephone routing](https://docs.retellai.com/deploy/custom-telephony) out of this rehearsal.

**Privacy boundary.** Moka keeps no call recording or server transcript. The optional browser transcript lasts for the current session. Even with minimal storage, [Retell documents temporary recording and transcript processing](https://docs.retellai.com/features/webhook-overview). That setting does not prove zero temporary capture. If zero capture is required, leave provider audio disabled. No actual account settings were inspected in this build. Before any real use, obtain practice approval for emergency wording, language fallback, staffing, outage handling and consent. Have the privacy lead review operators, retention and cross-border transfers under [POPIA](https://www.justice.gov.za/legislation/acts/2013-004.pdf). Check the [government emergency directory](https://www.westerncape.gov.za/health-wellness/know-who-you-can-call-emergency) and [Netcare 911](https://www.netcare.co.za/netcare-911) when reviewing the script.

## Verification and limits

The automated tests use fictional data, fixed local dates, a fake SDK transport, mock account settings and signed fixtures. See `src/lib/voice/*.test.ts` and `src/lib/__tests__/provider*.test.ts`. Checks cover the 20 requested cases, including simultaneous confirmations, consent, endpoint validation, stale turns, privacy, date exceptions, communication failures and the staff handoff. The dashboard counts bookings separately from answered calls and tracks abandoned calls over the latest 50 call logs.

Browser checks used Chrome, including a 375-pixel viewport, both practice diaries, the typed booking and callback, staff escalation and closure, blocked audio without credentials and WhatsApp. A genuine microphone, Retell network session, interruption timing, live webhook delivery, actual retention and bilingual recognition still need a provider rehearsal.

A later 50-call rehearsal has proposed targets of 45 or more correct outcomes, every urgent case handled safely, zero false confirmations or disclosures, and ordinary pauses under two seconds on 95% of turns. No measured provider results are claimed.


### Local verification record

| Check | Result |
|---|---|
| `npm run typecheck` | Passed |
| `npm test` | 418 passed across 22 files |
| `npm run build` | Default Turbopack worker could not bind a local port in this environment |
| `npm run build -- --webpack` | Passed, 29 static pages generated |
| Isolated production browser run | Passed both clinics, cross-tab booking, staff-only queue, backup and closure, emergency stop, mobile, themes, WhatsApp and unavailable voice |
| Local development server on port 3000 | Passed simulator, price interruption, mobile, theme, WhatsApp and unavailable voice |

The earlier one-message voice route is retired. Signed flat requests are now rejection tests. The new provider integration suite verifies the corresponding successful operations through full signed call envelopes. All edits are local to the shared checkout based on `0bcbe25`.

### Changed files

- `.env.example`
- `12-receptionist-handover.md`
- `HANDOVER.md`
- `package-lock.json`
- `package.json`
- `src/app/api/__tests__/routes.test.ts`
- `src/app/api/appointments/reminders/route.ts`
- `src/app/api/callbacks/[id]/whatsapp-followup/route.ts`
- `src/app/api/sandbox/reception/route.ts`
- `src/app/api/sandbox/simulate/route.ts`
- `src/app/api/sandbox/voice/route.ts`
- `src/app/api/webhooks/retell/availability/route.ts`
- `src/app/api/webhooks/retell/book-appointment/route.ts`
- `src/app/api/webhooks/retell/callback-request/route.ts`
- `src/app/api/webhooks/retell/events/route.ts`
- `src/app/api/webhooks/retell/reception-turn/route.ts`
- `src/app/simulator/Simulator.tsx`
- `src/app/simulator/page.tsx`
- `src/app/simulator/simulator.module.css`
- `src/app/simulator/useReception.ts`
- `src/components/dashboard/DashboardShell.tsx`
- `src/components/dashboard/HomeView.tsx`
- `src/components/dashboard/InboxView.tsx`
- `src/components/dashboard/InsightsView.tsx`
- `src/components/dashboard/ScheduleView.tsx`
- `src/components/dashboard/SettingsView.tsx`
- `src/components/dashboard/Sidebar.tsx`
- `src/components/dashboard/TodayView.tsx`
- `src/components/dashboard/useDashboard.ts`
- `src/lib/__tests__/provider-integration.test.ts`
- `src/lib/__tests__/provider.test.ts`
- `src/lib/repo/demo-store.ts`
- `src/lib/voice/adapter.ts`
- `src/lib/voice/browser.test.ts`
- `src/lib/voice/browser.ts`
- `src/lib/voice/conversation-diary.ts`
- `src/lib/voice/conversation-hours.ts`
- `src/lib/voice/conversation-language.ts`
- `src/lib/voice/conversation.test.ts`
- `src/lib/voice/conversation.ts`
- `src/lib/voice/dashboard.test.ts`
- `src/lib/voice/dashboard.ts`
- `src/lib/voice/provider.ts`
- `src/lib/voice/retell-config.ts`
- `src/lib/voice/sessions.test.ts`
- `src/lib/voice/sessions.ts`
