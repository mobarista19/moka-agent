-- Moka Agent — Migration 0004: South African GP Pilot Front-Desk Extensions
-- Adds admin-only payment tags (Cash vs. Medical Aid scheme name — NO member numbers
-- or SA IDs in Phase 1 cloud), Walk-in Queue, Cash Receipts, Reminder tracking,
-- and VeriClaim / PMS quick-bridge configuration.
-- Safe to run on both Managed Supabase EU and a clinic's local Postgres PC.

alter table public.clinics
  add column if not exists pms_name text not null default 'VeriClaim',
  add column if not exists pms_portal_url text default 'https://www.vericlaim.co.za',
  add column if not exists default_consult_fee_zar numeric(10, 2) not null default 550.00
    check (default_consult_fee_zar >= 0);

alter table public.patients
  add column if not exists payment_type text not null default 'unknown'
    check (payment_type in ('cash', 'medical_aid', 'unknown')),
  add column if not exists medical_aid_scheme text,
  add column if not exists admin_notes text;

alter table public.appointments
  add column if not exists payment_type text not null default 'unknown'
    check (payment_type in ('cash', 'medical_aid', 'unknown')),
  add column if not exists medical_aid_scheme text,
  add column if not exists reminder_sent_at timestamptz;

alter table public.callback_requests
  add column if not exists payment_type text not null default 'unknown'
    check (payment_type in ('cash', 'medical_aid', 'unknown')),
  add column if not exists medical_aid_scheme text;

-- Hybrid Walk-in Queue (runs alongside booked appointments for SA GP practices)
create table if not exists public.walk_in_queue (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid references public.patients(id) on delete set null,
  patient_name text not null,
  patient_phone_e164 text not null,
  payment_type text not null default 'unknown'
    check (payment_type in ('cash', 'medical_aid', 'unknown')),
  medical_aid_scheme text,
  priority text not null default 'standard'
    check (priority in ('standard', 'priority_child_elderly', 'urgent_triage')),
  status text not null default 'waiting'
    check (status in ('waiting', 'in_consult', 'done', 'left')),
  checked_in_at timestamptz not null default now(),
  called_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_walk_in_queue_clinic_status
  on public.walk_in_queue (clinic_id, status, checked_in_at);

-- Simple Cash / Card / SnapScan receipts for private-pay visits
create table if not exists public.cash_receipts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  walk_in_id uuid references public.walk_in_queue(id) on delete set null,
  patient_name text not null,
  patient_phone_e164 text,
  description text not null,
  amount_zar numeric(10, 2) not null check (amount_zar >= 0),
  payment_method text not null default 'card'
    check (payment_method in ('cash', 'card', 'eft', 'snapscan')),
  receipt_number text not null unique,
  issued_by_member_id uuid references public.clinic_members(id) on delete set null,
  issued_at timestamptz not null default now()
);

create index if not exists idx_cash_receipts_clinic_issued
  on public.cash_receipts (clinic_id, issued_at desc);

-- Strict Row-Level Security on both new tables
alter table public.walk_in_queue enable row level security;
alter table public.cash_receipts enable row level security;

create policy "clinic_members_read_own_walk_ins"
  on public.walk_in_queue for select
  using (public.is_clinic_member(clinic_id));

create policy "clinic_members_insert_own_walk_ins"
  on public.walk_in_queue for insert
  with check (public.is_clinic_member(clinic_id));

create policy "clinic_members_update_own_walk_ins"
  on public.walk_in_queue for update
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

create policy "clinic_members_read_own_receipts"
  on public.cash_receipts for select
  using (public.is_clinic_member(clinic_id));

create policy "clinic_members_insert_own_receipts"
  on public.cash_receipts for insert
  with check (public.is_clinic_member(clinic_id));

-- ---------------------------------------------------------------------------
-- Clinician-only clinical notes (append-only visit notes)
--
-- WARNING (POPIA): these rows are FULL MEDICAL RECORDS, i.e. special personal
-- information under POPIA s26-27. Do NOT enable this table with real patients on
-- the managed cloud project. Host it on the clinic's own PC in South Africa, or
-- clear it through Gate B (legal / cross-border review) before live use.
--
-- Access model:
--   * Only 'owner' and 'clinician' members can read or insert notes.
--   * Receptionists and admins get ZERO access (no select, no insert).
--   * Append-only: there is deliberately NO update or delete policy for staff.
--   * Note text must NEVER be copied into audit_events, logs or WhatsApp.
-- ---------------------------------------------------------------------------
create table if not exists public.clinical_notes (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  author_member_id uuid references public.clinic_members(id) on delete set null,
  author_name text not null,
  visit_summary text not null,
  follow_up_plan text,
  created_at timestamptz not null default now()
);

create index if not exists idx_clinical_notes_clinic_patient_created
  on public.clinical_notes (clinic_id, patient_id, created_at desc);

alter table public.clinical_notes enable row level security;

create policy "clinicians_read_own_clinical_notes"
  on public.clinical_notes for select
  using (public.has_clinic_role(clinic_id, array['owner', 'clinician']));

create policy "clinicians_insert_own_clinical_notes"
  on public.clinical_notes for insert
  with check (public.has_clinic_role(clinic_id, array['owner', 'clinician']));
