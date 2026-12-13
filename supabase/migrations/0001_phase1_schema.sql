-- =============================================================================
-- 0001_phase1_schema.sql
-- Moka Agent - Phase 1 schema (Supabase EU: Frankfurt or Zurich).
--
-- FICTIONAL SANDBOX ONLY - NOT APPROVED FOR LIVE PATIENT DATA (Gate B closed).
--
-- Data rule: ADMIN-ONLY columns. No clinical notes, no SA ID numbers,
-- no medical aid numbers, no scripts. Do not add them in Phase 1.
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

-- -----------------------------------------------------------------------------
-- Shared trigger: keep updated_at honest
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- clinics
-- -----------------------------------------------------------------------------
create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  specialty text not null
    check (specialty in ('dental', 'gp', 'vet', 'physio')),
  city text,
  timezone text not null default 'Africa/Johannesburg'
    check (timezone = 'Africa/Johannesburg'),
  is_sandbox boolean not null default true,
  booking_mode text not null default 'direct_booking'
    check (booking_mode in ('direct_booking', 'callback_queue')),
  has_voice_ai boolean not null default false,
  has_escripts boolean not null default false,
  twilio_number_e164 text unique
    check (twilio_number_e164 is null or twilio_number_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- Clinic's own staffed line for live transfers. MUST differ from the Twilio
  -- forwarding number or a transfer would loop back into Moka.
  direct_transfer_number_e164 text
    check (direct_transfer_number_e164 is null or direct_transfer_number_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  retell_agent_id text unique,
  whatsapp_phone_number_id text unique,
  -- Shape (Africa/Johannesburg local time):
  -- { "mon": [{"open":"08:00","close":"17:00"}], "tue": [...], ... "sun": [] }
  business_hours_json jsonb not null default '{}'::jsonb,
  emergency_script_text text,
  after_hours_script_text text,
  default_callback_sla_minutes integer not null default 60
    check (default_callback_sla_minutes > 0),
  escalation_contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clinics_no_call_loop
    -- (A bare "IS DISTINCT FROM" would reject rows where BOTH are NULL, so the
    -- NULL case is allowed explicitly.)
    check (
      direct_transfer_number_e164 is null
      or direct_transfer_number_e164 is distinct from twilio_number_e164
    ),
  -- e-scripts are a Gate C feature; a physio clinic can never enable them.
  constraint clinics_physio_no_escripts
    check (not (specialty = 'physio' and has_escripts))
);

create trigger clinics_set_updated_at
  before update on public.clinics
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- clinic_members (staff <-> clinic link; auth.users is managed by Supabase Auth)
-- -----------------------------------------------------------------------------
create table public.clinic_members (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null
    check (role in ('owner', 'clinician', 'reception', 'admin')),
  display_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (clinic_id, user_id)
);

create index clinic_members_user_idx on public.clinic_members (user_id) where is_active;

-- -----------------------------------------------------------------------------
-- service_types
-- -----------------------------------------------------------------------------
create table public.service_types (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  name text not null,
  duration_minutes integer not null default 30 check (duration_minutes > 0),
  buffer_minutes integer not null default 0 check (buffer_minutes >= 0),
  is_bookable_online boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (clinic_id, name)
);

create index service_types_clinic_idx on public.service_types (clinic_id);

-- -----------------------------------------------------------------------------
-- patients (minimal contact card)
-- -----------------------------------------------------------------------------
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  full_name text not null,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  preferred_language text not null default 'en',
  whatsapp_opt_in boolean not null default false,
  whatsapp_opt_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, phone_e164),
  constraint patients_opt_in_has_timestamp
    check (not whatsapp_opt_in or whatsapp_opt_in_at is not null)
);

create trigger patients_set_updated_at
  before update on public.patients
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- guardians
-- -----------------------------------------------------------------------------
create table public.guardians (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  patient_id uuid not null references public.patients (id) on delete cascade,
  guardian_name text not null,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  relationship text,
  authority_verified_by_staff boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint guardians_verified_has_timestamp
    check (not authority_verified_by_staff or verified_at is not null)
);

create index guardians_patient_idx on public.guardians (patient_id);
create index guardians_clinic_idx on public.guardians (clinic_id);

-- -----------------------------------------------------------------------------
-- call_logs (recording OFF by default; no transcripts)
-- -----------------------------------------------------------------------------
create table public.call_logs (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  external_call_id text not null unique,
  channel text not null
    check (channel in ('voice_ai', 'missed_call_whatsapp', 'web_sandbox')),
  caller_phone_e164 text,
  is_after_hours boolean not null default false,
  ai_disclosed boolean not null default false,
  recording_enabled boolean not null default false,
  detected_language text,
  code_switching_detected boolean not null default false,
  emergency_triggered boolean not null default false,
  outcome text
    check (outcome is null or outcome in (
      'callback_requested', 'transferred', 'emergency_referred',
      'declined_ai', 'whatsapp_sent', 'dropped', 'failed')),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  constraint call_logs_end_after_start
    check (ended_at is null or started_at is null or ended_at >= started_at)
);

create index call_logs_clinic_started_idx on public.call_logs (clinic_id, started_at desc);

-- -----------------------------------------------------------------------------
-- appointments (source of truth; Postgres enforces no double-booking)
-- -----------------------------------------------------------------------------
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  service_type_id uuid references public.service_types (id) on delete set null,
  patient_id uuid references public.patients (id) on delete set null,
  call_log_id uuid references public.call_logs (id) on delete set null,
  idempotency_key text not null unique,
  patient_name text not null,
  patient_phone_e164 text not null check (patient_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'confirmed'
    check (status in ('confirmed', 'cancelled', 'rescheduled', 'no_show', 'completed')),
  source text not null
    check (source in ('voice_ai', 'whatsapp', 'web_booking', 'staff')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appointments_ends_after_starts check (ends_at > starts_at),
  -- Hard overlap lock: two confirmed bookings for one clinic can never overlap.
  constraint appointments_no_overlap_confirmed
    exclude using gist (
      clinic_id with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    ) where (status = 'confirmed')
);

create index appointments_clinic_starts_idx on public.appointments (clinic_id, starts_at);
create index appointments_patient_idx on public.appointments (patient_id);

create trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- callback_requests (reception queue)
-- -----------------------------------------------------------------------------
create table public.callback_requests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  call_log_id uuid references public.call_logs (id) on delete set null,
  patient_id uuid references public.patients (id) on delete set null,
  idempotency_key text not null unique,
  source text not null check (source in ('voice_ai', 'whatsapp', 'manual')),
  request_type text not null
    check (request_type in ('new_appointment', 'reschedule', 'medication_enquiry', 'general_callback')),
  caller_name text,
  caller_phone_e164 text not null check (caller_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  preferred_window text,
  preferred_language text not null default 'en',
  is_after_hours boolean not null default false,
  urgency_flag text not null default 'routine'
    check (urgency_flag in ('routine', 'urgent_review', 'medication_staff_only')),
  status text not null default 'new'
    check (status in ('new', 'claimed', 'contacted', 'confirmed_visit', 'closed', 'escalated')),
  assigned_to_member_id uuid references public.clinic_members (id) on delete set null,
  response_due_at timestamptz,
  escalated_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index callback_requests_queue_idx
  on public.callback_requests (clinic_id, status, response_due_at);
-- Used by the SLA escalation cron: open + overdue + not yet escalated.
create index callback_requests_overdue_idx
  on public.callback_requests (response_due_at)
  where status in ('new', 'claimed', 'contacted') and escalated_at is null;

create trigger callback_requests_set_updated_at
  before update on public.callback_requests
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- whatsapp_messages (no raw clinical text; expire message content once closed)
-- -----------------------------------------------------------------------------
create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  callback_request_id uuid references public.callback_requests (id) on delete set null,
  meta_message_id text not null unique,
  direction text not null check (direction in ('outbound', 'inbound')),
  peer_phone_e164 text not null check (peer_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  template_name text,
  message_category text not null check (message_category in ('utility', 'service')),
  delivery_status text not null default 'queued'
    check (delivery_status in ('queued', 'sent', 'delivered', 'read', 'failed')),
  detected_language text,
  created_at timestamptz not null default now()
);

create index whatsapp_messages_clinic_idx on public.whatsapp_messages (clinic_id, created_at desc);
create index whatsapp_messages_request_idx on public.whatsapp_messages (callback_request_id);

-- -----------------------------------------------------------------------------
-- audit_events (IDs only; zero patient names / phone numbers)
-- -----------------------------------------------------------------------------
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  actor_user_id uuid,
  event_type text not null,
  entity_type text not null,
  entity_id uuid,
  metadata_no_pii jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_clinic_idx on public.audit_events (clinic_id, created_at desc);
create index audit_events_entity_idx on public.audit_events (entity_type, entity_id);
