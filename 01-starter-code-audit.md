# 01 | What we can reuse

Handover • 13 December 2026 • Selected source review, not a running test or comprehensive security assessment.

[Starter at reviewed commit](https://github.com/alibhatti59/ai-receptionist-saas/tree/79a611f619de9394562ef2119bb561dfdddc8165) (MIT at review). The local project started with a README only. No fork installed. Keep the dashboard layout and browser demonstration idea. Replace trust, scheduling and information handling before patient use.

| Area | What the review found | Required change and proof |
|---|---|---|
| Database | README references supabase/schema.sql but no matching migration found in reviewed tree. Per-business isolation is not proven. | Build versioned setup from scratch. Test that two clinics cannot see or change each other's records, exports or files. |
| [Booking](https://github.com/alibhatti59/ai-receptionist-saas/blob/79a611f619de9394562ef2119bb561dfdddc8165/app/api/retell/book-appointment/route.ts) | Handler trusts posted agent and caller details, uses a powerful server key, parses time without zone, checks identical starts separately from writing and doesn't check insert success before follow-up. | Authenticate provider, resolve clinic from trusted configuration, use Johannesburg time, prevent overlaps in the database and confirm only after success. Test simultaneous and repeated calls. |
| Availability | Elevated key reads businesses, availability_slots and appointments. Internal 30-minute slots are not evidence of live calendar sync. | Check actual service length, provider, closures, buffers and authoritative schedule. |
| Privacy and speed | Booking writes name to activity log and waits for an owner email with contact details. | Log record IDs only; queue generic staff alerts after commit. A mail outage must not stall the caller. |
| Browser test | create-web-call accepts supplied agentId and uses Asia/Karachi. | Require staff login, derive agent from membership, rate-limit and use a separate fake-data agent with Africa/Johannesburg time. |
| Google callback | Uses state as business ID and writes refresh token to businesses. | Bind a single-use random state to signed-in admin, clinic and expiry. Store tokens in a separate encrypted vault. Reject replays. |

Other routes in app/api: create-agent, create-checkout, google/connect, send-welcome-email. Review before enabling; skip automated onboarding and checkout in pilot. Inspect lib/supabase.ts and all secret handling before reuse.

[Dental workflow](https://github.com/MamiMrl/n8n-dental-voice-agent) and [QuickVoice](https://github.com/allgpt-co/QuickVoice) showed MIT in repository metadata. Preserve notices and verify dependencies if reused. [Prompt library](https://github.com/AmplifyAutomation/retell-prompt-library) had no detected licence; write original dialogue unless rights confirmed. Borrow the idea of offering two slots and falling back to staff, not a second automation platform.

Next owner: engineer. Recheck upstream changes against the pinned commit, demonstrate a clean database rebuild and isolation tests. Next planning stage: verify South African rules and vendor limits.
