# Stage 11 | ICD-10 code search (staff only)

14 December 2026 • Draft pull request, not merged. Sandbox sample data only.

## What it does

A new **ICD-10 Codes** page in the dashboard's front-desk menu (all staff roles) lets reception and clinicians look up a code:

- Search by code, with or without the dot (`J06.9`, `j069`, `J06`), or by words in the description (`acute pharyngitis`). Every word has to match.
- Each result shows the description, whether the code is **valid for claims** or too general, and plain notes from the MIT flags: not allowed as the primary code, dagger or asterisk pairing, sequelae, gender limit and age range.
- A **Copy** button puts the code on the clipboard, so staff paste it into the claim or the checkout card themselves.

## Privacy rule kept

- Reference only. Nothing is saved: no table, no migration, no patient link.
- `GET /api/icd10` needs a staff identity, sends `Cache-Control: no-store`, and never logs or audits the search text (it may name a condition).
- The WhatsApp agent, the webhooks, `safety.ts` and the public booking page never import the lookup. A test fails if they do.

## Where the codes come from

South African medical scheme claims use the **ICD-10 Master Industry Table (MIT)** published by the National Department of Health (latest release: MIT 2021, Excel, 16 March 2021). It is WHO ICD-10 plus SA validity flags.

The MIT is **not in this repository**. The server reads it from a file you supply:

1. Get the MIT from the NDoH ICD-10 page, open it in Excel and save it as CSV (UTF-8 or the Windows default both work).
2. Put it on the server, outside the repo, and set `MOKA_ICD10_MIT_PATH` to its absolute path.
3. Restart the app. The page then says "ICD-10 Master Industry Table (N codes)" instead of the sample warning. Discontinued codes are left out.

Without the file, search runs over a 24-code sandbox sample with short labels, and the page says so.

## Licence: what we found, and what's still open

Read on 14 December 2026:

- **NDoH website terms:** content may be copied and distributed "only for non-commercial, informational or reference purposes". Commercial use needs the Department's prior written permission (info@health.gov.za, 012 395 8000).
- **WHO (ICD-10 licensing page):** WHO issues commercial licences to companies that build classifications into software for sale, and does not allow "simple redistribution of the classification data". WHO's current copyright page puts ICD-11 under CC BY-ND 3.0 IGO (commercial use allowed, no changes to the codes) but says nothing new about ICD-10.
- **Not confirmed:** whether the NDoH's own WHO arrangement covers SA software vendors using the MIT, and whether WHO's ICD-10 licensing page is still current.

Because Moka is a paid product and this repo is public, the MIT is kept out of git (`.gitignore` blocks MIT files). Before setting `MOKA_ICD10_MIT_PATH` for a paying clinic, get written permission from the NDoH and ask WHO whether a licence is needed.

## Files

- `src/lib/clinical/icd10.ts`: types, sample list, MIT CSV parser, search and flag notes.
- `src/lib/clinical/icd10-source.ts`: server loader for `MOKA_ICD10_MIT_PATH` (cached, falls back to the sample).
- `src/app/api/icd10/route.ts`: staff-only search route.
- `src/components/dashboard/CodesView.tsx`: the page. Nav: `codes` tab in `src/lib/staff/profiles.ts`, `Sidebar.tsx`, `DashboardShell.tsx`, `useDashboard.ts`.
- `src/lib/__tests__/icd10.test.ts`: parser, search, loader, route and the patient-facing import guard.

## Possible next step

Offer the search inside the checkout card's ICD-10 field (Scripts & Certs), which today only has six quick codes and free text.
