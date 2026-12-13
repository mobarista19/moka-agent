-- =============================================================================
-- 0002_rls_policies.sql
-- Row-Level Security for every Phase 1 table. Clinic A staff can never see or
-- change Clinic B rows. `anon` gets NO access to any table.
--
-- Webhooks (Twilio / Retell / Meta) use the service-role key, which bypasses
-- RLS, and ONLY inside signature-verified handlers. Staff browsers use their
-- own JWT so these policies do the isolating.
--
-- FICTIONAL SANDBOX ONLY - NOT APPROVED FOR LIVE PATIENT DATA.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.is_clinic_member(target_clinic_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.clinic_members cm
    where cm.clinic_id = target_clinic_id
      and cm.user_id = auth.uid()
      and cm.is_active = true
  );
$$;

-- Role-aware variant for settings that only owners/admins may change.
create or replace function public.has_clinic_role(target_clinic_id uuid, allowed_roles text[])
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.clinic_members cm
    where cm.clinic_id = target_clinic_id
      and cm.user_id = auth.uid()
      and cm.is_active = true
      and cm.role = any (allowed_roles)
  );
$$;

revoke all on function public.is_clinic_member(uuid) from public, anon;
revoke all on function public.has_clinic_role(uuid, text[]) from public, anon;
grant execute on function public.is_clinic_member(uuid) to authenticated, service_role;
grant execute on function public.has_clinic_role(uuid, text[]) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Lock the doors first: no anon access, and no blanket authenticated grants.
-- (RLS below then decides which rows an authenticated staff user can touch.)
-- -----------------------------------------------------------------------------
revoke all on
  public.clinics, public.clinic_members, public.service_types, public.patients,
  public.guardians, public.call_logs, public.appointments,
  public.callback_requests, public.whatsapp_messages, public.audit_events
from anon;

revoke all on
  public.clinics, public.clinic_members, public.service_types, public.patients,
  public.guardians, public.call_logs, public.appointments,
  public.callback_requests, public.whatsapp_messages, public.audit_events
from authenticated;

grant select, update on public.clinics to authenticated;
grant select on public.clinic_members to authenticated;
grant select, insert, update, delete on public.service_types to authenticated;
grant select, insert, update on public.patients to authenticated;
grant select, insert, update on public.guardians to authenticated;
grant select on public.call_logs to authenticated;
grant select, insert, update on public.appointments to authenticated;
grant select, insert, update on public.callback_requests to authenticated;
grant select on public.whatsapp_messages to authenticated;
-- Audit log is append-only for staff: insert + select, never update/delete.
grant select, insert on public.audit_events to authenticated;

-- -----------------------------------------------------------------------------
-- clinics: members read; only owner/admin edit settings. Creation/deletion is
-- done by the platform (service role), never from a browser.
-- -----------------------------------------------------------------------------
alter table public.clinics enable row level security;

create policy clinics_select_members on public.clinics
  for select to authenticated
  using (public.is_clinic_member(id));

create policy clinics_update_owner_admin on public.clinics
  for update to authenticated
  using (public.has_clinic_role(id, array['owner', 'admin']))
  with check (public.has_clinic_role(id, array['owner', 'admin']));

-- -----------------------------------------------------------------------------
-- clinic_members: staff can see colleagues in their own clinic. Membership is
-- managed by the platform (service role) in Phase 1.
-- -----------------------------------------------------------------------------
alter table public.clinic_members enable row level security;

create policy clinic_members_select_same_clinic on public.clinic_members
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- service_types: members read; owner/admin manage.
-- -----------------------------------------------------------------------------
alter table public.service_types enable row level security;

create policy service_types_select_members on public.service_types
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy service_types_insert_owner_admin on public.service_types
  for insert to authenticated
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));

create policy service_types_update_owner_admin on public.service_types
  for update to authenticated
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']))
  with check (public.has_clinic_role(clinic_id, array['owner', 'admin']));

create policy service_types_delete_owner_admin on public.service_types
  for delete to authenticated
  using (public.has_clinic_role(clinic_id, array['owner', 'admin']));

-- -----------------------------------------------------------------------------
-- patients
-- -----------------------------------------------------------------------------
alter table public.patients enable row level security;

create policy patients_select_members on public.patients
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy patients_insert_members on public.patients
  for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy patients_update_members on public.patients
  for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- guardians
-- -----------------------------------------------------------------------------
alter table public.guardians enable row level security;

create policy guardians_select_members on public.guardians
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy guardians_insert_members on public.guardians
  for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy guardians_update_members on public.guardians
  for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- call_logs: staff read only; rows are written by verified webhooks.
-- -----------------------------------------------------------------------------
alter table public.call_logs enable row level security;

create policy call_logs_select_members on public.call_logs
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- appointments
-- -----------------------------------------------------------------------------
alter table public.appointments enable row level security;

create policy appointments_select_members on public.appointments
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy appointments_insert_members on public.appointments
  for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy appointments_update_members on public.appointments
  for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- callback_requests
-- -----------------------------------------------------------------------------
alter table public.callback_requests enable row level security;

create policy callback_requests_select_members on public.callback_requests
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy callback_requests_insert_members on public.callback_requests
  for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy callback_requests_update_members on public.callback_requests
  for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- whatsapp_messages: staff read only; written by verified webhooks / server.
-- -----------------------------------------------------------------------------
alter table public.whatsapp_messages enable row level security;

create policy whatsapp_messages_select_members on public.whatsapp_messages
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

-- -----------------------------------------------------------------------------
-- audit_events: append-only for staff (no update/delete policy or grant).
-- -----------------------------------------------------------------------------
alter table public.audit_events enable row level security;

create policy audit_events_select_members on public.audit_events
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy audit_events_insert_members on public.audit_events
  for insert to authenticated
  with check (
    public.is_clinic_member(clinic_id)
    and (actor_user_id is null or actor_user_id = auth.uid())
  );
