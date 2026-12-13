-- =============================================================================
-- rls_isolation_test.sql
-- Reproducible proof that:
--   1. Staff from Clinic A see ZERO rows of Clinic B (every Phase 1 table).
--   2. Staff from Clinic A cannot UPDATE, DELETE or INSERT into Clinic B.
--   3. The anon role cannot read any patient / call / appointment table.
--   4. Two overlapping CONFIRMED appointments raise exclusion_violation (23P01),
--      while back-to-back, cancelled, and other-clinic bookings are allowed.
--   5. A clinic cannot use its own Twilio number as its direct transfer number.
--
-- HOW TO RUN (Supabase SQL editor, or psql against your EU project):
--   Run migrations 0001 and 0002 first (0003 seed is NOT required - this script
--   creates its own throw-away clinics and users).
--   Paste this whole file and run. Everything happens inside a transaction that
--   is ROLLED BACK at the end, so nothing is left behind.
--   Success = every line prints "PASS" and the last notice is "ALL TESTS PASSED".
--   Failure = the script stops with an exception that starts with "FAIL".
-- =============================================================================

begin;

do $$
declare
  clinic_a   uuid := '99999999-0000-4000-8000-00000000000a';
  clinic_b   uuid := '99999999-0000-4000-8000-00000000000b';
  user_a     uuid := '99999999-0000-4000-8000-0000000000a1';
  user_b     uuid := '99999999-0000-4000-8000-0000000000b1';
  patient_b  uuid := '99999999-0000-4000-8000-0000000002b1';
  call_b     uuid := '99999999-0000-4000-8000-0000000005b1';
  appt_b     uuid := '99999999-0000-4000-8000-0000000004b1';
  cb_b       uuid := '99999999-0000-4000-8000-0000000006b1';
  n          integer;
  t          text;
  tables     text[] := array[
    'clinics', 'clinic_members', 'service_types', 'patients', 'guardians',
    'call_logs', 'appointments', 'callback_requests', 'whatsapp_messages',
    'audit_events'];
  rls_off    text;
begin
  -- ---------------------------------------------------------------------------
  -- 0. Structural check: RLS is enabled on EVERY Phase 1 table.
  -- ---------------------------------------------------------------------------
  select string_agg(c.relname, ', ') into rls_off
  from pg_class c
  join pg_namespace ns on ns.oid = c.relnamespace
  where ns.nspname = 'public' and c.relname = any (tables) and not c.relrowsecurity;
  if rls_off is not null then
    raise exception 'FAIL: RLS is not enabled on: %', rls_off;
  end if;
  raise notice 'PASS: RLS enabled on all % Phase 1 tables', array_length(tables, 1);

  -- ---------------------------------------------------------------------------
  -- Fixtures (inserted as the privileged migration role, bypassing RLS).
  -- ---------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email)
  values
    (user_a, 'authenticated', 'authenticated', 'staff-a@sandbox.invalid'),
    (user_b, 'authenticated', 'authenticated', 'staff-b@sandbox.invalid');

  insert into public.clinics (id, slug, name, specialty, twilio_number_e164)
  values
    (clinic_a, 'rls-test-a', 'RLS Test Clinic A (Sandbox)', 'dental', '+27110009001'),
    (clinic_b, 'rls-test-b', 'RLS Test Clinic B (Sandbox)', 'gp',     '+27110009002');

  insert into public.clinic_members (clinic_id, user_id, role)
  values (clinic_a, user_a, 'reception'), (clinic_b, user_b, 'reception');

  insert into public.service_types (clinic_id, name) values (clinic_b, 'RLS test visit');
  insert into public.patients (id, clinic_id, full_name, phone_e164)
    values (patient_b, clinic_b, 'Test Patient B', '+27110009102');
  insert into public.guardians (clinic_id, patient_id, guardian_name, phone_e164)
    values (clinic_b, patient_b, 'Test Guardian B', '+27110009103');
  insert into public.call_logs (id, clinic_id, external_call_id, channel)
    values (call_b, clinic_b, 'rls-test-call-b', 'voice_ai');
  insert into public.appointments
    (id, clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
    values (appt_b, clinic_b, 'rls-test-appt-b', 'Test Patient B', '+27110009102',
            '2031-03-04 07:00+00', '2031-03-04 07:30+00', 'staff');
  insert into public.callback_requests
    (id, clinic_id, idempotency_key, source, request_type, caller_phone_e164)
    values (cb_b, clinic_b, 'rls-test-cb-b', 'manual', 'general_callback', '+27110009102');
  insert into public.whatsapp_messages
    (clinic_id, meta_message_id, direction, peer_phone_e164, message_category)
    values (clinic_b, 'rls-test-wamid-b', 'outbound', '+27110009102', 'utility');
  insert into public.audit_events (clinic_id, event_type, entity_type, entity_id)
    values (clinic_b, 'test.event', 'callback_request', cb_b);

  -- ---------------------------------------------------------------------------
  -- 1. Act as Clinic A staff (same mechanism Supabase uses for a real JWT).
  -- ---------------------------------------------------------------------------
  perform set_config('request.jwt.claims',
    json_build_object('sub', user_a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', user_a::text, true);
  set local role authenticated;

  -- 1a. Zero visibility of Clinic B in every table.
  foreach t in array tables loop
    if t = 'clinics' then
      execute format('select count(*) from public.%I where id = $1', t) into n using clinic_b;
    else
      execute format('select count(*) from public.%I where clinic_id = $1', t) into n using clinic_b;
    end if;
    if n <> 0 then
      raise exception 'FAIL: Clinic A staff can see % Clinic B row(s) in %', n, t;
    end if;
  end loop;
  raise notice 'PASS: Clinic A staff see 0 Clinic B rows in all % tables', array_length(tables, 1);

  -- 1b. Sanity: Clinic A staff CAN see their own clinic row (policy not too strict).
  select count(*) into n from public.clinics where id = clinic_a;
  if n <> 1 then
    raise exception 'FAIL: Clinic A staff cannot see their own clinic (got % rows)', n;
  end if;
  raise notice 'PASS: Clinic A staff can see their own clinic';

  -- 1c. Cannot UPDATE Clinic B rows (0 rows affected).
  update public.patients set full_name = 'HACKED' where id = patient_b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Clinic A updated % Clinic B patient(s)', n; end if;

  update public.appointments set status = 'cancelled' where id = appt_b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Clinic A updated % Clinic B appointment(s)', n; end if;

  update public.callback_requests set status = 'closed' where id = cb_b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Clinic A updated % Clinic B callback(s)', n; end if;

  update public.clinics set name = 'HACKED' where id = clinic_b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Clinic A updated Clinic B clinic row'; end if;
  raise notice 'PASS: Clinic A staff updated 0 Clinic B rows (patients, appointments, callbacks, clinics)';

  -- 1d. Cannot DELETE Clinic B rows.
  begin
    delete from public.service_types where clinic_id = clinic_b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: Clinic A deleted % Clinic B service type(s)', n; end if;
  exception when insufficient_privilege then
    null; -- also acceptable: a role with no delete right at all
  end;
  raise notice 'PASS: Clinic A staff deleted 0 Clinic B rows';

  -- 1e. Cannot INSERT into Clinic B (RLS WITH CHECK violation = 42501).
  begin
    insert into public.callback_requests
      (clinic_id, idempotency_key, source, request_type, caller_phone_e164)
      values (clinic_b, 'rls-test-injected', 'manual', 'general_callback', '+27110009199');
    raise exception 'FAIL: Clinic A staff inserted a callback request into Clinic B';
  exception when insufficient_privilege then
    raise notice 'PASS: Clinic A staff blocked from inserting into Clinic B (42501)';
  end;

  -- 1f. Audit log is append-only: staff cannot rewrite or delete history.
  begin
    update public.audit_events set event_type = 'tampered' where clinic_id = clinic_a;
    raise exception 'FAIL: audit_events UPDATE was allowed';
  exception when insufficient_privilege then
    raise notice 'PASS: audit_events cannot be updated by staff';
  end;

  -- ---------------------------------------------------------------------------
  -- 2. anon (no login) cannot read patient / call / appointment tables at all.
  -- ---------------------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;

  foreach t in array array['patients', 'call_logs', 'appointments', 'callback_requests',
                           'guardians', 'whatsapp_messages', 'audit_events'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      raise exception 'FAIL: anon could query public.% (% rows visible)', t, n;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
  raise notice 'PASS: anon is denied on patients, call_logs, appointments, callback_requests, guardians, whatsapp_messages, audit_events';

  reset role;

  -- ---------------------------------------------------------------------------
  -- 3. Appointment overlap lock (Postgres exclusion constraint, 23P01).
  -- ---------------------------------------------------------------------------
  -- Existing confirmed appt_b: 07:00-07:30 UTC on 2031-03-04 (Clinic B).
  begin
    insert into public.appointments
      (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
      values (clinic_b, 'rls-test-overlap', 'Test Overlap', '+27110009104',
              '2031-03-04 07:15+00', '2031-03-04 07:45+00', 'voice_ai');
    raise exception 'FAIL: overlapping confirmed appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: overlapping confirmed appointment rejected (23P01)';
  end;

  -- Exactly adjacent slot ([start, end) boundary) must be allowed.
  insert into public.appointments
    (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
    values (clinic_b, 'rls-test-adjacent', 'Test Adjacent', '+27110009105',
            '2031-03-04 07:30+00', '2031-03-04 08:00+00', 'voice_ai');
  raise notice 'PASS: back-to-back appointment accepted (half-open range)';

  -- Same time in a different clinic must be allowed.
  insert into public.appointments
    (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
    values (clinic_a, 'rls-test-other-clinic', 'Test Other Clinic', '+27110009106',
            '2031-03-04 07:00+00', '2031-03-04 07:30+00', 'voice_ai');
  raise notice 'PASS: same time in a different clinic accepted';

  -- A cancelled booking does not block the slot.
  update public.appointments set status = 'cancelled' where id = appt_b;
  insert into public.appointments
    (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
    values (clinic_b, 'rls-test-reuse-slot', 'Test Reuse', '+27110009107',
            '2031-03-04 07:00+00', '2031-03-04 07:30+00', 'staff');
  raise notice 'PASS: cancelled slot can be re-booked';

  -- Duplicate idempotency key is rejected (retries never double-create).
  begin
    insert into public.appointments
      (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
      values (clinic_b, 'rls-test-reuse-slot', 'Test Dupe', '+27110009108',
              '2031-03-05 07:00+00', '2031-03-05 07:30+00', 'staff');
    raise exception 'FAIL: duplicate idempotency key accepted';
  exception when unique_violation then
    raise notice 'PASS: duplicate idempotency key rejected (23505)';
  end;

  -- ends_at must be after starts_at.
  begin
    insert into public.appointments
      (clinic_id, idempotency_key, patient_name, patient_phone_e164, starts_at, ends_at, source)
      values (clinic_b, 'rls-test-backwards', 'Test Backwards', '+27110009109',
              '2031-03-06 08:00+00', '2031-03-06 07:00+00', 'staff');
    raise exception 'FAIL: appointment ending before it starts was accepted';
  exception when check_violation then
    raise notice 'PASS: ends_at <= starts_at rejected (23514)';
  end;

  -- ---------------------------------------------------------------------------
  -- 4. Call-loop guard: transfer number may not equal the Twilio number.
  -- ---------------------------------------------------------------------------
  begin
    update public.clinics
       set direct_transfer_number_e164 = twilio_number_e164
     where id = clinic_a;
    raise exception 'FAIL: direct_transfer_number equal to twilio number was accepted';
  exception when check_violation then
    raise notice 'PASS: transfer number equal to Twilio number rejected (call-loop guard)';
  end;

  raise notice 'ALL TESTS PASSED';
end;
$$;

rollback;
