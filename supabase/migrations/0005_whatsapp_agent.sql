-- =============================================================================
-- 0005: WhatsApp AI front-desk agent
--
-- 1. callback_requests.staff_note: a short handoff line for reception, built
--    by the agent from BOOKING DETAILS ONLY (request type, service name, the
--    day/time the patient asked for, language, after-hours). It is never built
--    from the patient's own words, so no symptoms or diagnoses can land here.
--
-- 2. whatsapp_agent_conversations: the agent's short-lived booking state per
--    WhatsApp number (which slots it offered, which one was picked, the name to
--    book under). No message text is stored. Rows expire after 24 hours, which
--    matches Meta's customer-service window.
--
-- Webhook-only table: written by the signature-verified WhatsApp webhook with
-- the service role. Staff dashboards never read it, so RLS is on with no staff
-- policies.
-- =============================================================================

alter table public.callback_requests
  add column if not exists staff_note text
    check (staff_note is null or char_length(staff_note) <= 300);

comment on column public.callback_requests.staff_note is
  'Agent handoff note for reception. Booking details only, never symptoms or patient free text.';

create table if not exists public.whatsapp_agent_conversations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  peer_phone_e164 text not null check (peer_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  stage text not null default 'idle'
    check (stage in ('idle', 'awaiting_slot_choice', 'awaiting_name')),
  -- Structured booking state only (offered slot times, chosen slot, service id,
  -- name to book under). Never raw message text.
  state_json jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, peer_phone_e164)
);

create index if not exists whatsapp_agent_conversations_expiry_idx
  on public.whatsapp_agent_conversations (expires_at);

create trigger whatsapp_agent_conversations_set_updated_at
  before update on public.whatsapp_agent_conversations
  for each row execute function public.set_updated_at();

alter table public.whatsapp_agent_conversations enable row level security;
