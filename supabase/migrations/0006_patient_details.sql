-- =============================================================================
-- 0006: Patient details (front-desk patient record)
--
-- Adds contact, identity, address, emergency-contact and invoice-delivery
-- details to public.patients so reception can complete a patient record and
-- send invoices by email.
--
-- POPIA: these are personal information. They live only on the patients row,
-- protected by the existing clinic-member RLS policies (0002), and are NEVER
-- written to audit_events or logs. Medical aid MEMBER numbers are still not
-- stored (scheme name only, see 0004).
--
-- RLS: no new policies needed. The patients_select/insert/update_members
-- policies are row-level and cover every column, including these.
-- Safe to re-run: every statement is idempotent.
-- =============================================================================

alter table public.patients
  add column if not exists email text
    check (email is null or (char_length(email) <= 200 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  add column if not exists id_type text
    check (id_type is null or id_type in ('sa_id', 'passport')),
  add column if not exists id_number text
    check (id_number is null or char_length(id_number) between 5 and 20),
  add column if not exists passport_country text
    check (passport_country is null or char_length(passport_country) between 2 and 60),
  add column if not exists date_of_birth date
    check (date_of_birth is null or date_of_birth <= current_date),
  add column if not exists sex text
    check (sex is null or sex in ('female', 'male', 'other')),
  add column if not exists address_line text
    check (address_line is null or char_length(address_line) <= 200),
  add column if not exists city text
    check (city is null or char_length(city) <= 80),
  add column if not exists postal_code text
    check (postal_code is null or char_length(postal_code) <= 10),
  add column if not exists emergency_contact_name text
    check (emergency_contact_name is null or char_length(emergency_contact_name) <= 120),
  add column if not exists emergency_contact_phone_e164 text
    check (emergency_contact_phone_e164 is null or emergency_contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  add column if not exists emergency_contact_relationship text
    check (emergency_contact_relationship is null or char_length(emergency_contact_relationship) <= 60),
  add column if not exists preferred_invoice_channel text not null default 'whatsapp'
    check (preferred_invoice_channel in ('whatsapp', 'email', 'both'));

-- Preferred-pharmacy columns are used by the app (checkout handoffs) but were
-- never added by an earlier migration. Idempotent catch-up.
alter table public.patients
  add column if not exists preferred_pharmacy_name text,
  add column if not exists preferred_pharmacy_email text,
  add column if not exists preferred_pharmacy_phone text;

-- An ID number identifies one patient per clinic. Partial so patients without
-- an ID on file never collide.
create unique index if not exists patients_clinic_id_number_uidx
  on public.patients (clinic_id, id_type, id_number)
  where id_number is not null;

-- An ID number always needs its type.
alter table public.patients
  drop constraint if exists patients_id_number_has_type,
  add constraint patients_id_number_has_type
    check (id_number is null or id_type is not null);

comment on column public.patients.email is
  'Patient email, used as the recipient for emailed invoices. Never audited or logged.';
comment on column public.patients.id_number is
  'SA ID (13 digits) or passport number, per id_type. Never audited or logged.';

-- Fictional sandbox contact details (matches the Alpha test patient in 0003).
update public.patients
set email = 'alpha.test@example.com',
    preferred_invoice_channel = 'email'
where id = '00000000-0000-4000-8000-0000000002a1'
  and email is null;
