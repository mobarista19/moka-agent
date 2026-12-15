-- =============================================================================
-- 0007: Consulting rooms, doctor "Ready" status and running-late
--
-- 1. rooms: one row per consulting room. Tracks which clinician is on duty
--    (clinic_members.id), the room status, when it last changed, how late the
--    doctor says they are running, and who is in the room right now.
--      status: busy  = not available (in a consult, or between patients)
--              ready = doctor pressed "I'm ready"; reception sends the next one in
--              break = doctor on a short break
--              off   = room not in use
-- 2. walk_in_queue.room_id / clinician_member_id: which room and doctor saw a
--    walk-in.
-- 3. appointments.clinician_member_id: which doctor a booking is with. Optional:
--    bookings made before this column existed (or by the voice/WhatsApp agent)
--    stay NULL, and the "Message patients" tool treats NULL as "any doctor".
--
-- No patient names, phone numbers or clinical data live on rooms: the current
-- patient is a reference to walk_in_queue / appointments only.
-- RLS follows the walk-in queue: any clinic member can read and update (the
-- API routes enforce who may do what); only owner/admin add rooms.
-- =============================================================================

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  clinician_member_id uuid references public.clinic_members(id) on delete set null,
  status text not null default 'off'
    check (status in ('busy', 'ready', 'break', 'off')),
  status_changed_at timestamptz not null default now(),
  running_late_minutes integer not null default 0
    check (running_late_minutes >= 0 and running_late_minutes <= 240),
  running_late_set_at timestamptz,
  current_walk_in_id uuid references public.walk_in_queue(id) on delete set null,
  current_appointment_id uuid references public.appointments(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_rooms_clinic_name
  on public.rooms (clinic_id, lower(btrim(name)));

create index if not exists idx_rooms_clinic on public.rooms (clinic_id);

alter table public.walk_in_queue
  add column if not exists room_id uuid references public.rooms(id) on delete set null,
  add column if not exists clinician_member_id uuid references public.clinic_members(id) on delete set null;

alter table public.appointments
  add column if not exists clinician_member_id uuid references public.clinic_members(id) on delete set null;

create index if not exists idx_appointments_clinician_starts
  on public.appointments (clinic_id, clinician_member_id, starts_at);

alter table public.rooms enable row level security;

create policy rooms_select_members on public.rooms
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy rooms_insert_owner_admin on public.rooms
  for insert to authenticated
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- Doctors flip their own status and reception sends patients in, so any clinic
-- member may update; /api/rooms/[id] decides which actions each role may take.
create policy rooms_update_members on public.rooms
  for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

create policy rooms_delete_owner_admin on public.rooms
  for delete to authenticated
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- Sandbox seed: two rooms for the fictional Soweto GP (doctors are assigned in Settings).
insert into public.rooms (id, clinic_id, name)
values
  ('22222222-4444-4222-8222-222222222201', '00000000-0000-4000-8000-0000000000b1', 'Room 1'),
  ('22222222-4444-4222-8222-222222222202', '00000000-0000-4000-8000-0000000000b1', 'Room 2')
on conflict (id) do nothing;
