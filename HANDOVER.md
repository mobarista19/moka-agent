# Moka Agent | Start here

13 December 2026 • Founder planning draft, not approved for live healthcare data. Local demo only. Use fictional data. Save a separate handover at each stage and refresh this index before stopping.

Goal: a South African subscription service for private practices in Johannesburg and Cape Town. Answer overflow, missed and after-hours calls, arrange appointments and send WhatsApp follow-ups. Separately, enable authorised clinicians to review repeat requests, sign electronically and deliver prescriptions directly to pharmacies. Dental, veterinary and physiotherapy first; multi-doctor GP later.

Locked starting point (Gate A approved 13 Dec 2026): 4-week sandbox demo on a fictional English dental site using the cheapest compliant stack (Next.js + Postgres — runnable either on a clinic's existing always-on PC via free Cloudflare Tunnel at R0 hosting, or on managed Supabase EU Free/Pro), built in two modular packages (Base Reception WhatsApp + Voice AI Add-on) with Moka as the source-of-truth live booking system (`direct_booking`, plus `callback_queue` fallback for external-PMS clinics) and safe after-hours booking + emergency referral. Phase 2 real trial clinic is a multilingual **doctor's office (GP)** (Setswana + code-switching), gated behind Gate B. Keep prescribing strictly separate (Gate C).

1. [Starter audit](01-starter-code-audit.md) — complete (reviewed selected upstream files). Do not deploy as-is.
2. [Legal and vendor checks](02-legal-and-vendor-validation.md) — complete (Sonnet report saved and reconciled; SA legal review still required before Gate B).
3. [Architecture, database and routes](03-architecture-database-and-routes.md) — complete (updated with `appointments` overlap lock, `service_types`, `direct_booking` + `callback_queue` modes, and GP after-hours/code-switching guardrails).
4. Signing and pharmacy workflow — deferred until TrustFactory/Zoho API, accreditation, and ZAR pricing proof are obtained in writing (Gate C).
5. [ZAR costs and pricing](05-costs-and-pricing.md) — complete (Sonnet report saved and reconciled; lean EU-Supabase + clinic-PC hosting option + modular packaging captured in Stages 03 & 06).
6. [Founder decisions and roadmap](06-founder-decisions-and-roadmap.md) — Gate A locked (13 Dec 2026); Gate B (live GP callers) and Gate C (e-scripts) remain closed.
7. [Week 1 sandbox foundation](07-week1-build-handover.md) — complete (Next.js + TypeScript scaffold, Postgres/Supabase migrations 0001–0003 + deferred Gate C stub, 15/15 PGlite RLS & double-booking tests PASS, 181/181 unit tests PASS).
8. [Week 2 interactive app, webhooks & dashboard](08-week2-build-handover.md) — complete (17 API routes including signed Twilio/Retell/WhatsApp webhooks, public booking pages, Reception Dashboard UI, Call & WhatsApp Simulator, R0 local sandbox mode + `docker-compose.clinic-pc.yml` for clinic-PC hosting).
9. [GP pilot front-desk features & VeriClaim bridge](09-gp-pilot-features-handover.md) — complete via two Sonnet agents (Cash vs. Medical Aid scheme picker, Walk-In Queue, Batch WhatsApp Reminders, Cash/Card/SnapScan Receipts, Paperless Patient Directory + Clinician-Only Clinical Notes locking out Reception with 403, Level 1 VeriClaim Quick-Launch + 1-click Copy bridge; **210/210 tests PASS**, clean Next.js build).
10. [WhatsApp agent](10-whatsapp-agent-handover.md) — draft pull request (agent replies on the WhatsApp webhook: safety rules first, live slot booking or callback queue per clinic, practice questions, booking-only staff notes, optional Claude model behind a guard, replies in dry-run until switched on).

11. [ICD-10 search](11-icd10-code-search-handover.md) — existing dashboard search.
12. [Receptionist walkthrough, tests and Retell setup](12-receptionist-handover.md) — working typed sandbox and gated web audio. Voice uses the shared diary and reception queue.

Start with the two-tab walkthrough in Stage 12. The local demo requires MOKA_DEMO_MODE=true. Real patient calls, prescribing and external routing remain closed.
