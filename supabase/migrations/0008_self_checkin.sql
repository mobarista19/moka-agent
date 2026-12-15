-- =============================================================================
-- 0008: QR self check-in (replaces the paper intake forms)
--
-- * patients: medical aid plan / member number / dependant code / main member.
-- * guardians: ID number and "signs today" for under-18 check-ins.
-- * walk_in_queue: source (desk | self_checkin) and id_checked_at.
-- * patient_consents: append-only signed consent records.
-- * patient_intake_health: CLINICIAN-ONLY health answers (RLS by role).
--
-- POPIA: all of this is personal information, and the health answers are
-- special personal information. None of it is ever written to audit_events or
-- logs. The public check-in route writes with the service-role key; staff
-- read through RLS.
-- Safe to re-run: every statement is idempotent.
-- (0007 belongs to the rooms feature.)
-- =============================================================================

alter table public.patients
  add column if not exists preferred_name text
    check (preferred_name is null or char_length(preferred_name) <= 60),
  add column if not exists medical_aid_plan text
    check (medical_aid_plan is null or char_length(medical_aid_plan) <= 80),
  add column if not exists medical_aid_member_number text
    check (medical_aid_member_number is null or char_length(medical_aid_member_number) <= 30),
  add column if not exists medical_aid_dependant_code text
    check (medical_aid_dependant_code is null or char_length(medical_aid_dependant_code) <= 5),
  add column if not exists medical_aid_main_member_name text
    check (medical_aid_main_member_name is null or char_length(medical_aid_main_member_name) <= 120),
  add column if not exists medical_aid_main_member_id_number text
    check (medical_aid_main_member_id_number is null or char_length(medical_aid_main_member_id_number) <= 20);

comment on column public.patients.medical_aid_member_number is
  'Medical aid member number. Shown to the public check-in page only masked. Never audited or logged.';

alter table public.guardians
  add column if not exists id_number text
    check (id_number is null or char_length(id_number) <= 20),
  add column if not exists signs_today boolean not null default false;

alter table public.walk_in_queue
  add column if not exists source text not null default 'desk'
    check (source in ('desk', 'self_checkin')),
  add column if not exists id_checked_at timestamptz;

-- ---------------------------------------------------------------------------
-- patient_consents: append-only. Reception needs to see whether consent is on
-- file (not the health answers), so all clinic members may read and insert.
-- ---------------------------------------------------------------------------
create table if not exists public.patient_consents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  document_key text not null
    check (document_key in ('treatment_consent', 'privacy_popia', 'account_responsibility', 'reminders_optin')),
  document_version text not null,
  signed_at timestamptz not null default now(),
  signer_name text not null,
  signer_relationship text not null default 'self',
  signature_data text,
  source text not null default 'self_checkin'
    check (source in ('self_checkin', 'desk')),
  created_at timestamptz not null default now()
);

create index if not exists idx_patient_consents_patient
  on public.patient_consents (clinic_id, patient_id, document_key, signed_at desc);

alter table public.patient_consents enable row level security;

create policy "clinic_members_read_patient_consents"
  on public.patient_consents for select
  using (public.is_clinic_member(clinic_id));

create policy "clinic_members_insert_patient_consents"
  on public.patient_consents for insert
  with check (public.is_clinic_member(clinic_id));

-- ---------------------------------------------------------------------------
-- patient_intake_health: what the patient told us about their health.
--
--   * Only 'owner' and 'clinician' members can read or insert (same as
--     clinical_notes in 0004). Reception and admin get ZERO access.
--   * Append-only: no update or delete policy. A newer row supersedes.
--   * Answers must NEVER be copied into audit_events, logs or WhatsApp.
--   * The public check-in route inserts with the service-role key (which
--     bypasses RLS); the public page can never read these rows back.
-- ---------------------------------------------------------------------------
create table if not exists public.patient_intake_health (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_patient_intake_health_patient
  on public.patient_intake_health (clinic_id, patient_id, created_at desc);

alter table public.patient_intake_health enable row level security;

create policy "clinicians_read_patient_intake_health"
  on public.patient_intake_health for select
  using (public.has_clinic_role(clinic_id, array['owner', 'clinician']));

create policy "clinicians_insert_patient_intake_health"
  on public.patient_intake_health for insert
  with check (public.has_clinic_role(clinic_id, array['owner', 'clinician']));

grant select, insert on public.patient_consents to authenticated;
grant select, insert on public.patient_intake_health to authenticated;
