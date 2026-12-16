-- =============================================================================
-- 0009: Check-in form builder, practice documents and practice-block answers
--
-- Moka keeps the standard blocks (identity, contact, emergency contact,
-- guardians, medical aid, health history, privacy notice) in code, versioned.
-- A practice keeps its own forms, its own blocks and its own documents here.
--
-- * checkin_forms: one row per form (first_visit | returning | child | custom).
--   draft_json is what the editor works on; published_json is the immutable
--   snapshot (blocks and documents included) the public check-in reads, so
--   editing a block or a document never changes a live form until Publish.
-- * checkin_practice_blocks: the practice's own question blocks.
-- * clinic_documents: documents to sign or read. Append-only per version:
--   editing a document inserts the next version, so a signature stays traceable
--   to the exact text that was signed. share_with_assistant puts the text in the
--   facts the phone and WhatsApp assistant may state.
-- * checkin_answers: answers to practice-block questions, one row per
--   check-in and visibility. 'clinician' rows are CLINICIAN-ONLY (RLS), the same
--   as patient_intake_health in 0008. Never copied to audit_events or logs.
-- * patient_consents.document_key: any clinic document key, not just the four
--   built-in ones.
-- Safe to re-run.
-- =============================================================================

alter table public.patient_consents drop constraint if exists patient_consents_document_key_check;
alter table public.patient_consents
  add constraint patient_consents_document_key_check
  check (char_length(document_key) between 1 and 60);

-- ---------------------------------------------------------------------------
-- checkin_forms
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_forms (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  practice_type text check (practice_type is null or practice_type in ('gp', 'therapist', 'dentist', 'physio')),
  published_version integer not null default 0 check (published_version >= 0),
  published_json jsonb,
  published_at timestamptz,
  draft_json jsonb not null default '{}'::jsonb,
  draft_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, key)
);

alter table public.checkin_forms enable row level security;

drop policy if exists checkin_forms_select_members on public.checkin_forms;
create policy checkin_forms_select_members on public.checkin_forms for select
  using (public.is_clinic_member(clinic_id));
drop policy if exists checkin_forms_insert_owner_admin on public.checkin_forms;
create policy checkin_forms_insert_owner_admin on public.checkin_forms for insert
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));
drop policy if exists checkin_forms_update_owner_admin on public.checkin_forms;
create policy checkin_forms_update_owner_admin on public.checkin_forms for update
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']))
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));
drop policy if exists checkin_forms_delete_owner_admin on public.checkin_forms;
create policy checkin_forms_delete_owner_admin on public.checkin_forms for delete
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- ---------------------------------------------------------------------------
-- checkin_practice_blocks
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_practice_blocks (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  description text check (description is null or char_length(description) <= 300),
  -- [{ id, label, help, type, options, required, showIf, saveTo, visibility, documentKey? }]
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_checkin_practice_blocks_clinic on public.checkin_practice_blocks (clinic_id, created_at);

alter table public.checkin_practice_blocks enable row level security;

drop policy if exists checkin_practice_blocks_select_members on public.checkin_practice_blocks;
create policy checkin_practice_blocks_select_members on public.checkin_practice_blocks for select
  using (public.is_clinic_member(clinic_id));
drop policy if exists checkin_practice_blocks_insert_owner_admin on public.checkin_practice_blocks;
create policy checkin_practice_blocks_insert_owner_admin on public.checkin_practice_blocks for insert
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));
drop policy if exists checkin_practice_blocks_update_owner_admin on public.checkin_practice_blocks;
create policy checkin_practice_blocks_update_owner_admin on public.checkin_practice_blocks for update
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']))
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));
drop policy if exists checkin_practice_blocks_delete_owner_admin on public.checkin_practice_blocks;
create policy checkin_practice_blocks_delete_owner_admin on public.checkin_practice_blocks for delete
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- ---------------------------------------------------------------------------
-- clinic_documents: one row per (key, version)
-- ---------------------------------------------------------------------------
create table if not exists public.clinic_documents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,59}$'),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 20000),
  version integer not null default 1 check (version >= 1),
  requires_signature boolean not null default true,
  share_with_assistant boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, key, version)
);

create index if not exists idx_clinic_documents_clinic on public.clinic_documents (clinic_id, key, version desc);

alter table public.clinic_documents enable row level security;

drop policy if exists clinic_documents_select_members on public.clinic_documents;
create policy clinic_documents_select_members on public.clinic_documents for select
  using (public.is_clinic_member(clinic_id));
drop policy if exists clinic_documents_insert_owner_admin on public.clinic_documents;
create policy clinic_documents_insert_owner_admin on public.clinic_documents for insert
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));
drop policy if exists clinic_documents_update_owner_admin on public.clinic_documents;
create policy clinic_documents_update_owner_admin on public.clinic_documents for update
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']))
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- ---------------------------------------------------------------------------
-- checkin_answers
--
--   * 'clinician' rows: only owner and clinician members can read or insert
--     (reception and admin get ZERO access), exactly like patient_intake_health.
--   * 'reception_and_clinician' rows: every clinic member.
--   * Append-only. The public check-in route inserts with the service-role key.
--   * Answers must NEVER be copied into audit_events, logs or WhatsApp.
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_answers (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  walk_in_id uuid references public.walk_in_queue(id) on delete set null,
  form_key text not null,
  form_version integer not null default 0,
  visibility text not null check (visibility in ('clinician', 'reception_and_clinician')),
  -- { "<questionId>": { "block": "<block title>", "label": "<question>", "value": ... } }
  answers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_checkin_answers_patient
  on public.checkin_answers (clinic_id, patient_id, created_at desc);

alter table public.checkin_answers enable row level security;

drop policy if exists checkin_answers_select on public.checkin_answers;
create policy checkin_answers_select on public.checkin_answers for select
  using (
    public.has_clinic_role(clinic_id, array['owner', 'clinician'])
    or (visibility = 'reception_and_clinician' and public.is_clinic_member(clinic_id))
  );
drop policy if exists checkin_answers_insert on public.checkin_answers;
create policy checkin_answers_insert on public.checkin_answers for insert
  with check (
    public.has_clinic_role(clinic_id, array['owner', 'clinician'])
    or (visibility = 'reception_and_clinician' and public.is_clinic_member(clinic_id))
  );

grant select, insert, update, delete on public.checkin_forms to authenticated;
grant select, insert, update, delete on public.checkin_practice_blocks to authenticated;
grant select, insert, update on public.clinic_documents to authenticated;
grant select, insert on public.checkin_answers to authenticated;
