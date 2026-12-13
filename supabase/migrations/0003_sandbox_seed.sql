-- =============================================================================
-- 0003_sandbox_seed.sql
-- FICTIONAL SANDBOX DATA ONLY. Not real clinics, not real people, not real
-- phone numbers. Every clinic below has is_sandbox = true.
-- Do NOT run this against a production project holding real patient data.
-- (Safe to re-run: every insert is guarded with ON CONFLICT DO NOTHING.)
-- =============================================================================

-- Fixed UUIDs so tests, docs and screenshots are reproducible.
-- 00000000-0000-4000-8000-0000000000a1  Sandton Smile Dental (Sandbox)
-- 00000000-0000-4000-8000-0000000000b1  Soweto Family GP (Sandbox)

insert into public.clinics (
  id, slug, name, specialty, city, timezone, is_sandbox, booking_mode,
  has_voice_ai, has_escripts, twilio_number_e164, direct_transfer_number_e164,
  retell_agent_id, whatsapp_phone_number_id, business_hours_json,
  emergency_script_text, after_hours_script_text,
  default_callback_sla_minutes, escalation_contact_phone
) values
(
  '00000000-0000-4000-8000-0000000000a1',
  'sandton-smile-dental-sandbox',
  'Sandton Smile Dental (Sandbox)',
  'dental', 'Johannesburg', 'Africa/Johannesburg', true, 'direct_booking',
  true, false, '+27110000001', '+27110000901',
  'sandbox_agent_dental_001', 'sandbox_wa_dental_001',
  '{
    "mon": [{"open":"08:00","close":"17:00"}],
    "tue": [{"open":"08:00","close":"17:00"}],
    "wed": [{"open":"08:00","close":"17:00"}],
    "thu": [{"open":"08:00","close":"17:00"}],
    "fri": [{"open":"08:00","close":"16:00"}],
    "sat": [{"open":"08:00","close":"12:00"}],
    "sun": []
  }'::jsonb,
  'SANDBOX WORDING - NOT CLINICALLY APPROVED. If this is a medical emergency, hang up now and dial 10177, 112, or 082 911.',
  'SANDBOX WORDING - NOT CLINICALLY APPROVED. The practice is closed and nobody is on call tonight. If this is a medical emergency, hang up and dial 10177, 112, or 082 911.',
  60, '+27110000991'
),
(
  '00000000-0000-4000-8000-0000000000b1',
  'soweto-family-gp-sandbox',
  'Soweto Family GP (Sandbox)',
  'gp', 'Johannesburg', 'Africa/Johannesburg', true, 'direct_booking',
  true, false, '+27110000002', '+27110000902',
  'sandbox_agent_gp_001', 'sandbox_wa_gp_001',
  '{
    "mon": [{"open":"08:00","close":"17:00"}],
    "tue": [{"open":"08:00","close":"17:00"}],
    "wed": [{"open":"08:00","close":"17:00"}],
    "thu": [{"open":"08:00","close":"17:00"}],
    "fri": [{"open":"08:00","close":"16:00"}],
    "sat": [{"open":"08:00","close":"13:00"}],
    "sun": []
  }'::jsonb,
  'SANDBOX WORDING - NOT DOCTOR-APPROVED. Chest pain, trouble breathing, heavy bleeding, fainting, stroke signs, a severe allergic reaction, or thoughts of suicide are emergencies. Hang up now and dial 10177, 112, or Netcare 911 on 082 911.',
  'SANDBOX WORDING - NOT DOCTOR-APPROVED. The practice is closed and no doctor is on call tonight. If this is an emergency, hang up and dial 10177, 112, or 082 911. For a routine visit I can book the next open day.',
  45, '+27110000992'
)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Service types
-- -----------------------------------------------------------------------------
insert into public.service_types
  (id, clinic_id, name, duration_minutes, buffer_minutes)
values
  ('00000000-0000-4000-8000-0000000001a1', '00000000-0000-4000-8000-0000000000a1', 'Check-up and clean', 30, 0),
  ('00000000-0000-4000-8000-0000000001a2', '00000000-0000-4000-8000-0000000000a1', 'Filling', 45, 15),
  ('00000000-0000-4000-8000-0000000001a3', '00000000-0000-4000-8000-0000000000a1', 'Tooth pain assessment', 30, 0),
  ('00000000-0000-4000-8000-0000000001a4', '00000000-0000-4000-8000-0000000000a1', 'Whitening consultation', 30, 0),
  ('00000000-0000-4000-8000-0000000001b1', '00000000-0000-4000-8000-0000000000b1', 'GP consultation', 20, 0),
  ('00000000-0000-4000-8000-0000000001b2', '00000000-0000-4000-8000-0000000000b1', 'Follow-up consultation', 15, 0),
  ('00000000-0000-4000-8000-0000000001b3', '00000000-0000-4000-8000-0000000000b1', 'Child vaccination visit', 20, 5),
  ('00000000-0000-4000-8000-0000000001b4', '00000000-0000-4000-8000-0000000000b1', 'Chronic review visit', 30, 0)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Fictional patients (names are invented; numbers are unallocated test ranges)
-- -----------------------------------------------------------------------------
insert into public.patients
  (id, clinic_id, full_name, phone_e164, preferred_language, whatsapp_opt_in, whatsapp_opt_in_at)
values
  ('00000000-0000-4000-8000-0000000002a1', '00000000-0000-4000-8000-0000000000a1', 'Test Patient Alpha', '+27110000101', 'en', true, now()),
  ('00000000-0000-4000-8000-0000000002a2', '00000000-0000-4000-8000-0000000000a1', 'Test Patient Bravo', '+27110000102', 'en', false, null),
  ('00000000-0000-4000-8000-0000000002b1', '00000000-0000-4000-8000-0000000000b1', 'Test Patient Charlie', '+27110000201', 'tn', true, now()),
  ('00000000-0000-4000-8000-0000000002b2', '00000000-0000-4000-8000-0000000000b1', 'Test Patient Delta', '+27110000202', 'en', false, null)
on conflict (id) do nothing;

-- A fictional guardian for a fictional minor.
insert into public.guardians
  (id, clinic_id, patient_id, guardian_name, phone_e164, relationship, authority_verified_by_staff, verified_at)
values
  ('00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-0000000000b1',
   '00000000-0000-4000-8000-0000000002b2', 'Test Guardian Echo', '+27110000203', 'parent', false, null)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Sample appointments: tomorrow morning in Africa/Johannesburg time.
-- -----------------------------------------------------------------------------
insert into public.appointments
  (id, clinic_id, service_type_id, patient_id, idempotency_key, patient_name,
   patient_phone_e164, starts_at, ends_at, status, source)
select
  v.id, v.clinic_id, v.service_type_id, v.patient_id, v.idem, v.patient_name, v.phone,
  tomorrow.d + (v.start_t - time '00:00'),
  tomorrow.d + (v.start_t - time '00:00') + make_interval(mins => v.minutes),
  'confirmed', v.src
from (
  values
    ('00000000-0000-4000-8000-0000000004a1'::uuid, '00000000-0000-4000-8000-0000000000a1'::uuid,
     '00000000-0000-4000-8000-0000000001a1'::uuid, '00000000-0000-4000-8000-0000000002a1'::uuid,
     'seed-appt-dental-1', 'Test Patient Alpha', '+27110000101', time '09:00', 30, 'staff'),
    ('00000000-0000-4000-8000-0000000004a2'::uuid, '00000000-0000-4000-8000-0000000000a1'::uuid,
     '00000000-0000-4000-8000-0000000001a2'::uuid, '00000000-0000-4000-8000-0000000002a2'::uuid,
     'seed-appt-dental-2', 'Test Patient Bravo', '+27110000102', time '10:00', 45, 'voice_ai'),
    ('00000000-0000-4000-8000-0000000004b1'::uuid, '00000000-0000-4000-8000-0000000000b1'::uuid,
     '00000000-0000-4000-8000-0000000001b1'::uuid, '00000000-0000-4000-8000-0000000002b1'::uuid,
     'seed-appt-gp-1', 'Test Patient Charlie', '+27110000201', time '08:40', 20, 'whatsapp')
) as v(id, clinic_id, service_type_id, patient_id, idem, patient_name, phone, start_t, minutes, src)
cross join lateral (
  -- Midnight tomorrow in Johannesburg, expressed as a timestamptz.
  select ((date_trunc('day', now() at time zone 'Africa/Johannesburg') + interval '1 day')
          at time zone 'Africa/Johannesburg') as d
) as tomorrow
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Sample call logs + callback requests (fictional)
-- -----------------------------------------------------------------------------
insert into public.call_logs
  (id, clinic_id, external_call_id, channel, caller_phone_e164, is_after_hours,
   ai_disclosed, recording_enabled, detected_language, code_switching_detected,
   emergency_triggered, outcome, duration_seconds, started_at, ended_at)
values
  ('00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1',
   'seed-call-dental-1', 'voice_ai', '+27110000103', true, true, false, 'en', false, false,
   'callback_requested', 74, now() - interval '3 hours', now() - interval '3 hours' + interval '74 seconds'),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000000b1',
   'seed-call-gp-1', 'voice_ai', '+27110000204', true, true, false, 'tn', true, false,
   'whatsapp_sent', 121, now() - interval '5 hours', now() - interval '5 hours' + interval '121 seconds')
on conflict (id) do nothing;

insert into public.callback_requests
  (id, clinic_id, call_log_id, patient_id, idempotency_key, source, request_type,
   caller_name, caller_phone_e164, preferred_window, preferred_language,
   is_after_hours, urgency_flag, status, response_due_at)
values
  ('00000000-0000-4000-8000-0000000006a1', '00000000-0000-4000-8000-0000000000a1',
   '00000000-0000-4000-8000-0000000005a1', null, 'seed-call-dental-1:request',
   'voice_ai', 'new_appointment', 'Test Caller Foxtrot', '+27110000103',
   'Weekday mornings', 'en', true, 'routine', 'new', now() + interval '1 hour'),
  ('00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000000b1',
   '00000000-0000-4000-8000-0000000005b1', null, 'seed-call-gp-1:request',
   'whatsapp', 'medication_enquiry', 'Test Caller Golf', '+27110000204',
   'After 2pm', 'tn', true, 'medication_staff_only', 'new', now() + interval '45 minutes')
on conflict (id) do nothing;

-- A fictional audit trail entry: IDs only, no names or numbers.
insert into public.audit_events
  (id, clinic_id, event_type, entity_type, entity_id, metadata_no_pii)
values
  ('00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000000a1',
   'callback_request.created', 'callback_request', '00000000-0000-4000-8000-0000000006a1',
   '{"source":"voice_ai","urgency_flag":"routine"}'::jsonb)
on conflict (id) do nothing;
