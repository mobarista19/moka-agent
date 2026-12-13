-- =============================================================================
-- !!!  DO NOT RUN IN PHASE 1 (GATE C DEFERRED)  !!!
--
-- This file is a BLUEPRINT ONLY. It lives in supabase/migrations_deferred/ (not
-- supabase/migrations/) on purpose so no tool applies it automatically.
-- Electronic prescribing stays closed until Gate C proof exists in writing:
-- signing-provider API + accreditation + ZAR pricing, face-to-face prescriber
-- identity check, written pharmacy acceptance, and SA legal advice.
--
-- Hard guardrails baked in (see 03-architecture-database-and-routes.md s4.3):
--   1. Clinic must have has_escripts = true and must not be a physio clinic.
--   2. schedule_class = 'S6' is rejected by the database. S5 stays disabled by
--      default (pending legal advice) - it can be stored only as a draft.
--   3. repeats_allowed <= 6.
--   4. Any edit to prescription fields clears clinician_reviewed_at and the
--      draft hash, so a signed document always matches the reviewed draft.
--   5. No per-script fee / rebate columns (Medicines Act s18A).
-- =============================================================================

create table public.script_requests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  patient_id uuid not null references public.patients (id) on delete restrict,
  guardian_id uuid references public.guardians (id) on delete set null,
  prescriber_member_id uuid not null references public.clinic_members (id) on delete restrict,
  prescriber_council_number text not null,
  schedule_class text not null
    check (schedule_class in ('S0', 'S1', 'S2', 'S3', 'S4', 'S5')),
  constraint script_requests_no_s6 check (schedule_class <> 'S6'),
  medicine_name text not null,
  dosage_form text not null,
  strength text not null,
  quantity integer not null check (quantity > 0),
  dosage_instructions text not null,
  repeats_allowed integer not null default 0
    check (repeats_allowed >= 0 and repeats_allowed <= 6),
  vet_species text,
  vet_withdrawal_period text,
  draft_pdf_sha256 text,
  clinician_reviewed_at timestamptz,
  aes_provider text
    check (aes_provider is null or aes_provider in
      ('trustfactory_direct', 'zoho_trustfactory', 'lawtrust', 'impression')),
  aes_envelope_id text,
  aes_signed_at timestamptz,
  pharmacy_name text,
  pharmacy_verified_contact text,
  dispatch_status text not null default 'draft'
    check (dispatch_status in
      ('draft', 'awaiting_signature', 'signed', 'dispatched', 'pharmacy_acknowledged', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Signing or dispatching requires a clinician review first.
  -- Schedule 5: held DISABLED pending SA legal advice (6-month / specialist
  -- rules). It can exist only as a draft or failed record; it can never be
  -- sent for signature or dispatched until this constraint is deliberately
  -- relaxed by a future, legally reviewed migration.
  constraint script_requests_s5_held
    check (schedule_class <> 'S5' or dispatch_status in ('draft', 'failed')),
  constraint script_requests_signed_needs_review
    check (dispatch_status in ('draft', 'failed') or clinician_reviewed_at is not null)
);

create index script_requests_clinic_idx on public.script_requests (clinic_id, created_at desc);

-- Guardrails that need to look at other tables / the previous row.
create or replace function public.script_requests_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  c record;
begin
  select specialty, has_escripts into c from public.clinics where id = new.clinic_id;

  if c is null or c.has_escripts is not true then
    raise exception 'e-scripts are not enabled for this clinic (Gate C closed)'
      using errcode = 'check_violation';
  end if;

  if c.specialty = 'physio' then
    raise exception 'physiotherapy clinics cannot create script requests'
      using errcode = 'check_violation';
  end if;

  if tg_op = 'UPDATE' then
    -- Any edit to the prescription content invalidates review + draft hash.
    if (new.patient_id, new.guardian_id, new.prescriber_member_id,
        new.prescriber_council_number, new.schedule_class, new.medicine_name,
        new.dosage_form, new.strength, new.quantity, new.dosage_instructions,
        new.repeats_allowed, new.vet_species, new.vet_withdrawal_period)
       is distinct from
       (old.patient_id, old.guardian_id, old.prescriber_member_id,
        old.prescriber_council_number, old.schedule_class, old.medicine_name,
        old.dosage_form, old.strength, old.quantity, old.dosage_instructions,
        old.repeats_allowed, old.vet_species, old.vet_withdrawal_period)
    then
      new.clinician_reviewed_at := null;
      new.draft_pdf_sha256 := null;
      if old.dispatch_status <> 'draft' then
        new.dispatch_status := 'draft';
      end if;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger script_requests_guard_trg
  before insert or update on public.script_requests
  for each row execute function public.script_requests_guard();

-- RLS: same clinic-isolation pattern as Phase 1 tables.
alter table public.script_requests enable row level security;

create policy script_requests_select_members on public.script_requests
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

-- Only a clinician in the clinic may write script requests.
create policy script_requests_insert_clinician on public.script_requests
  for insert to authenticated
  with check (public.has_clinic_role(clinic_id, array['clinician']));

create policy script_requests_update_clinician on public.script_requests
  for update to authenticated
  using (public.has_clinic_role(clinic_id, array['clinician']))
  with check (public.has_clinic_role(clinic_id, array['clinician']));

revoke all on public.script_requests from anon, authenticated;
grant select, insert, update on public.script_requests to authenticated;
