-- =====================================================================
--  Project backend - phase 1: schema, security rules, core functions
--  Paste into Supabase > SQL Editor > New query > Run. Safe to run once
--  on an empty project. Re-running needs 00_reset.sql first.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type user_role       as enum ('admin', 'doctor', 'pharmacist', 'patient');
create type patient_status  as enum ('pending', 'active', 'blocked');
create type rx_status       as enum ('issued', 'dispensed', 'cancelled', 'expired');
create type collector_kind  as enum ('patient', 'caregiver');
create type verify_method   as enum ('card', 'card_finger', 'card_otp', 'manual');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table pharmacies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  license_no  text,
  address     text,
  created_at  timestamptz not null default now()
);

-- one row per login; created automatically when someone signs up
create table profiles (
  id              uuid primary key references auth.users(id) on delete cascade,
  full_name       text not null default '',
  email           text,
  phone           text,
  role            user_role not null default 'patient',
  registration_no text,                       -- doctor / pharmacist licence number
  pharmacy_id     uuid references pharmacies(id),
  created_at      timestamptz not null default now()
);

create sequence health_id_seq start 100001;

create table patients (
  id              uuid primary key default gen_random_uuid(),
  health_id       text not null unique,       -- in-house Health ID, also written to the card
  full_name       text not null,
  dob             date,
  sex             text check (sex in ('F', 'M', 'O')),
  phone           text,
  email           text,
  user_id         uuid unique references auth.users(id) on delete set null,  -- patient's own login, optional
  status          patient_status not null default 'pending',               -- active once card + finger are done
  card_uid        text unique,
  card_issued_at  timestamptz,
  finger_id       int,                        -- template slot on the terminal's sensor
  created_by      uuid references auth.users(id),
  created_at      timestamptz not null default now()
);

-- family member allowed to collect for a patient
create table caregivers (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references patients(id) on delete cascade,
  full_name   text not null,
  relation    text,
  phone       text,
  card_uid    text unique,
  finger_id   int,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table medicines (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  strength    text not null,
  form        text,
  gtin        text unique,
  schedule    text not null default '' check (schedule in ('', 'H', 'H1', 'X')),
  controlled  boolean generated always as (schedule in ('H1', 'X')) stored,
  unit_price  numeric(10,2) not null default 0,
  created_at  timestamptz not null default now(),
  unique (name, strength)
);

create table inventory_batches (
  id           uuid primary key default gen_random_uuid(),
  pharmacy_id  uuid not null references pharmacies(id),
  medicine_id  uuid not null references medicines(id),
  batch_no     text not null,
  expiry       date not null,
  qty          int not null check (qty >= 0),
  created_at   timestamptz not null default now(),
  unique (pharmacy_id, medicine_id, batch_no)
);

create sequence rx_seq start 10001;

create table prescriptions (
  id            uuid primary key default gen_random_uuid(),
  rx_ref        text not null unique,
  patient_id    uuid not null references patients(id),
  doctor_id     uuid not null references profiles(id),
  diagnosis     text,
  notes         text,
  status        rx_status not null default 'issued',
  valid_until   date not null,
  created_at    timestamptz not null default now(),
  dispensed_at  timestamptz
);

create table prescription_items (
  id               uuid primary key default gen_random_uuid(),
  prescription_id  uuid not null references prescriptions(id) on delete cascade,
  medicine_id      uuid not null references medicines(id),
  qty              int not null check (qty > 0),
  dosage           text,
  duration_days    int
);

create table terminals (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  pharmacy_id  uuid not null references pharmacies(id),
  key_hash     text not null,                 -- sha256 of the device key; the key itself is never stored
  active       boolean not null default true,
  last_seen    timestamptz,
  created_at   timestamptz not null default now()
);

-- one successful dispense per prescription, enforced by the unique key
create table dispenses (
  id               uuid primary key default gen_random_uuid(),
  prescription_id  uuid not null unique references prescriptions(id),
  pharmacy_id      uuid references pharmacies(id),
  pharmacist_id    uuid references profiles(id),
  terminal_id      uuid references terminals(id),
  collected_by     collector_kind not null default 'patient',
  caregiver_id     uuid references caregivers(id),
  verification     verify_method not null,
  token            text not null unique,
  items            jsonb not null,
  total            numeric(10,2) not null default 0,
  created_at       timestamptz not null default now()
);

-- append-only record of every important action
create table audit_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  actor        uuid,
  terminal_id  uuid,
  action       text not null,
  entity       text,
  entity_id    text,
  details      jsonb not null default '{}'
);

create index on prescriptions (patient_id, status);
create index on prescriptions (doctor_id);
create index on prescription_items (prescription_id);
create index on inventory_batches (medicine_id, expiry);
create index on audit_log (at desc);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function my_role() returns user_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid()
$$;

create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin', 'doctor', 'pharmacist'), false)
$$;

create or replace function is_service() returns boolean
language sql stable set search_path = public as $$
  select coalesce(current_setting('request.jwt.claims', true)::json ->> 'role', '') = 'service_role'
$$;

create or replace function write_audit(p_action text, p_entity text, p_entity_id text,
                                       p_details jsonb default '{}', p_terminal uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into audit_log (actor, terminal_id, action, entity, entity_id, details)
  values (auth.uid(), p_terminal, p_action, p_entity, p_entity_id, coalesce(p_details, '{}'))
$$;

-- new login -> profile row (role patient); links to an existing patient record with the same email
create or replace function on_auth_user_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  update patients set user_id = new.id
   where user_id is null and email is not null and lower(email) = lower(new.email);
  return new;
end $$;

create trigger trg_auth_user_created after insert on auth.users
  for each row execute function on_auth_user_created();

-- nobody but an admin (or the SQL editor) can change a role or pharmacy
create or replace function guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.pharmacy_id is distinct from old.pharmacy_id)
     and auth.uid() is not null and coalesce(my_role() <> 'admin', true) then
    raise exception 'Only an admin can change roles';
  end if;
  return new;
end $$;

create trigger trg_guard_profile before update on profiles
  for each row execute function guard_profile_update();

-- ---------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------
alter table pharmacies          enable row level security;
alter table profiles            enable row level security;
alter table patients            enable row level security;
alter table caregivers          enable row level security;
alter table medicines           enable row level security;
alter table inventory_batches   enable row level security;
alter table prescriptions       enable row level security;
alter table prescription_items  enable row level security;
alter table terminals           enable row level security;
alter table dispenses           enable row level security;
alter table audit_log           enable row level security;

-- pharmacies
create policy ph_read  on pharmacies for select to authenticated using (true);
create policy ph_admin on pharmacies for all    to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');

-- profiles: own row; staff see everyone; admin edits anyone
create policy pr_read_own   on profiles for select to authenticated using (id = auth.uid() or is_staff());
create policy pr_update_own on profiles for update to authenticated using (id = auth.uid() or my_role() = 'admin')
                                                              with check (id = auth.uid() or my_role() = 'admin');

-- patients: staff read and register; patient reads own record
create policy pa_read   on patients for select to authenticated using (is_staff() or user_id = auth.uid());
create policy pa_insert on patients for insert to authenticated with check (is_staff());
create policy pa_update on patients for update to authenticated using (my_role() in ('admin', 'pharmacist'))
                                                         with check (my_role() in ('admin', 'pharmacist'));

-- caregivers
create policy cg_read  on caregivers for select to authenticated
  using (is_staff() or patient_id in (select id from patients where user_id = auth.uid()));
create policy cg_write on caregivers for all to authenticated
  using (my_role() in ('admin', 'pharmacist')) with check (my_role() in ('admin', 'pharmacist'));

-- medicines + inventory
create policy md_read  on medicines for select to authenticated using (true);
create policy md_write on medicines for all to authenticated
  using (my_role() in ('admin', 'pharmacist')) with check (my_role() in ('admin', 'pharmacist'));
create policy iv_read  on inventory_batches for select to authenticated using (is_staff());
create policy iv_write on inventory_batches for all to authenticated
  using (my_role() in ('admin', 'pharmacist')) with check (my_role() in ('admin', 'pharmacist'));

-- prescriptions: doctor sees own, pharmacy/admin see all, patient sees own. Writes only via functions.
create policy rx_read on prescriptions for select to authenticated using (
  my_role() in ('admin', 'pharmacist')
  or doctor_id = auth.uid()
  or patient_id in (select id from patients where user_id = auth.uid()));
create policy rxi_read on prescription_items for select to authenticated using (
  prescription_id in (select id from prescriptions));   -- inherits the prescriptions rule above

-- terminals: admin only
create policy tm_admin on terminals for all to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');

-- dispenses: pharmacy/admin, and the patient's own. Inserts only via dispense_prescription().
create policy dp_read on dispenses for select to authenticated using (
  my_role() in ('admin', 'pharmacist')
  or prescription_id in (select id from prescriptions where patient_id in
        (select id from patients where user_id = auth.uid())));

-- audit: read by admin/pharmacist, never edited or deleted by anyone through the API
create policy al_read on audit_log for select to authenticated using (my_role() in ('admin', 'pharmacist'));

-- ---------------------------------------------------------------------
-- Functions the app and the terminal call
-- ---------------------------------------------------------------------

-- Register a patient (status pending until card + finger are added at the terminal)
create or replace function register_patient(p_full_name text, p_dob date, p_sex text,
                                            p_phone text, p_email text)
returns patients language plpgsql security definer set search_path = public as $$
declare r patients;
begin
  if not is_staff() and not is_service() then raise exception 'Not allowed'; end if;
  insert into patients (health_id, full_name, dob, sex, phone, email, created_by, user_id)
  values ('HID-' || to_char(now(), 'YY') || '-' || nextval('health_id_seq'),
          trim(p_full_name), p_dob, p_sex, p_phone, nullif(lower(trim(p_email)), ''), auth.uid(),
          (select id from auth.users where lower(email) = lower(trim(p_email)) limit 1))
  returning * into r;
  perform write_audit('patient_registered', 'patient', r.health_id, jsonb_build_object('name', r.full_name));
  return r;
end $$;

-- Doctor writes a prescription. p_items: [{"medicine_id":"..","qty":30,"dosage":"1-0-1","duration_days":15}]
create or replace function create_prescription(p_patient uuid, p_items jsonb, p_diagnosis text,
                                               p_notes text, p_valid_days int default 30)
returns prescriptions language plpgsql security definer set search_path = public as $$
declare r prescriptions; it jsonb;
begin
  if my_role() is distinct from 'doctor' then raise exception 'Only doctors can write prescriptions'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'A prescription needs at least one medicine';
  end if;
  if not exists (select 1 from patients where id = p_patient and status <> 'blocked') then
    raise exception 'Patient not found or blocked';
  end if;

  insert into prescriptions (rx_ref, patient_id, doctor_id, diagnosis, notes, valid_until)
  values ('RX-' || to_char(now(), 'YY') || '-' || nextval('rx_seq'), p_patient, auth.uid(),
          p_diagnosis, p_notes, current_date + greatest(1, least(coalesce(p_valid_days, 30), 180)))
  returning * into r;

  for it in select * from jsonb_array_elements(p_items) loop
    insert into prescription_items (prescription_id, medicine_id, qty, dosage, duration_days)
    values (r.id, (it ->> 'medicine_id')::uuid, (it ->> 'qty')::int, it ->> 'dosage', (it ->> 'duration_days')::int);
  end loop;

  perform write_audit('rx_created', 'prescription', r.rx_ref, jsonb_build_object('items', jsonb_array_length(p_items)));
  return r;
end $$;

create or replace function cancel_prescription(p_rx uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r prescriptions;
begin
  select * into r from prescriptions where id = p_rx for update;
  if not found then raise exception 'Prescription not found'; end if;
  if not (my_role() = 'admin' or (my_role() = 'doctor' and r.doctor_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;
  if r.status <> 'issued' then raise exception 'Only an issued prescription can be cancelled'; end if;
  update prescriptions set status = 'cancelled' where id = p_rx;
  perform write_audit('rx_cancelled', 'prescription', r.rx_ref, jsonb_build_object('reason', p_reason));
end $$;

-- Look up a patient's prescriptions by Health ID, card UID or Rx reference.
-- Returns the patient, open prescriptions with items, and recent dispensed ones (for "already dispensed on").
create or replace function lookup(p_key text, p_terminal uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pa patients; out jsonb;
begin
  if not (coalesce(my_role() in ('admin', 'pharmacist'), false) or is_service()) then raise exception 'Not allowed'; end if;

  -- expire old issued prescriptions first
  update prescriptions set status = 'expired' where status = 'issued' and valid_until < current_date;

  select * into pa from patients
   where health_id = p_key or card_uid = p_key
      or id = (select patient_id from prescriptions where rx_ref = p_key)
   limit 1;

  if not found then
    perform write_audit('lookup_not_found', 'patient', p_key, '{}', p_terminal);
    return jsonb_build_object('found', false);
  end if;

  select jsonb_build_object(
    'found', true,
    'patient', jsonb_build_object('id', pa.id, 'health_id', pa.health_id, 'name', pa.full_name,
                                  'status', pa.status, 'finger_id', pa.finger_id),
    'caregivers', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name,
                                  'relation', c.relation, 'finger_id', c.finger_id))
                            from caregivers c where c.patient_id = pa.id and c.active), '[]'),
    'open', coalesce((select jsonb_agg(jsonb_build_object(
                'id', r.id, 'rx_ref', r.rx_ref, 'valid_until', r.valid_until,
                'doctor', d.full_name, 'diagnosis', r.diagnosis,
                'controlled', exists (select 1 from prescription_items i join medicines m on m.id = i.medicine_id
                                      where i.prescription_id = r.id and m.controlled),
                'items', (select jsonb_agg(jsonb_build_object('item_id', i.id, 'medicine_id', m.id,
                                  'name', m.name, 'strength', m.strength, 'form', m.form, 'qty', i.qty,
                                  'dosage', i.dosage, 'schedule', m.schedule) order by m.name)
                          from prescription_items i join medicines m on m.id = i.medicine_id
                          where i.prescription_id = r.id)) order by r.created_at)
             from prescriptions r join profiles d on d.id = r.doctor_id
             where r.patient_id = pa.id and r.status = 'issued'), '[]'),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('rx_ref', r.rx_ref, 'status', r.status,
                'dispensed_at', r.dispensed_at) order by r.created_at desc)
             from (select * from prescriptions where patient_id = pa.id and status <> 'issued'
                   order by created_at desc limit 5) r), '[]')
  ) into out;

  perform write_audit('lookup', 'patient', pa.health_id, '{}', p_terminal);
  return out;
end $$;

-- THE single-use lock. Dispenses a prescription exactly once.
-- p_confirmed: medicine_ids the pharmacist confirmed, e.g. ["uuid1","uuid2"] (every item must be there)
-- Returns {"ok":true,"token":..} or {"ok":false,"reason":..,"dispensed_at":..}. Refusals are logged.
create or replace function dispense_prescription(
    p_rx           uuid,
    p_confirmed    jsonb,
    p_verification verify_method,
    p_collected_by collector_kind default 'patient',
    p_caregiver    uuid default null,
    p_terminal     uuid default null,
    p_online       boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r          prescriptions;
  v_pharm    uuid;
  v_ctrl     boolean;
  v_missing  int;
  v_items    jsonb := '[]';
  v_total    numeric := 0;
  v_token    text;
  it         record;
  need       int;
  b          record;
  take       int;
  refuse     text := null;
begin
  if not (coalesce(my_role() in ('admin', 'pharmacist'), false) or is_service()) then raise exception 'Not allowed'; end if;

  -- lock the prescription row: a second counter pressing Dispense at the same moment waits here
  select * into r from prescriptions where id = p_rx for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  v_pharm := coalesce((select pharmacy_id from terminals where id = p_terminal),
                      (select pharmacy_id from profiles where id = auth.uid()));

  select bool_or(m.controlled) into v_ctrl
    from prescription_items i join medicines m on m.id = i.medicine_id where i.prescription_id = r.id;

  select count(*) into v_missing from prescription_items i
   where i.prescription_id = r.id
     and not (coalesce(p_confirmed, '[]') ? i.medicine_id::text);

  if    r.status = 'dispensed'                         then refuse := 'already_dispensed';
  elsif r.status = 'cancelled'                         then refuse := 'cancelled';
  elsif r.status = 'expired' or r.valid_until < current_date then refuse := 'expired';
  elsif v_missing > 0                                  then refuse := 'items_not_confirmed';
  elsif v_ctrl and p_verification = 'card'             then refuse := 'controlled_needs_second_check';
  elsif v_ctrl and not p_online                        then refuse := 'controlled_needs_online';
  elsif p_collected_by = 'caregiver' and not exists
        (select 1 from caregivers where id = p_caregiver and patient_id = r.patient_id and active)
                                                       then refuse := 'caregiver_not_authorised';
  elsif v_pharm is null                                then refuse := 'no_pharmacy';
  end if;

  if refuse is not null then
    perform write_audit('dispense_refused', 'prescription', r.rx_ref,
                        jsonb_build_object('reason', refuse, 'verification', p_verification), p_terminal);
    return jsonb_build_object('ok', false, 'reason', refuse, 'rx_ref', r.rx_ref, 'dispensed_at', r.dispensed_at);
  end if;

  -- take stock first-expiry-first from unexpired batches
  for it in select i.medicine_id, i.qty, m.name, m.strength, m.unit_price
              from prescription_items i join medicines m on m.id = i.medicine_id
             where i.prescription_id = r.id loop
    need := it.qty;
    for b in select * from inventory_batches
              where pharmacy_id = v_pharm and medicine_id = it.medicine_id and expiry >= current_date and qty > 0
              order by expiry for update loop
      exit when need = 0;
      take := least(need, b.qty);
      update inventory_batches set qty = qty - take where id = b.id;
      v_items := v_items || jsonb_build_object('medicine_id', it.medicine_id, 'name', it.name,
                   'strength', it.strength, 'batch', b.batch_no, 'qty', take);
      need := need - take;
    end loop;
    if need > 0 then
      raise exception 'Out of stock: % %', it.name, it.strength;   -- rolls back stock changes
    end if;
    v_total := v_total + it.qty * it.unit_price;
  end loop;

  v_token := 'DSP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into dispenses (prescription_id, pharmacy_id, pharmacist_id, terminal_id, collected_by,
                         caregiver_id, verification, token, items, total)
  values (r.id, v_pharm, auth.uid(), p_terminal, p_collected_by, p_caregiver, p_verification,
          v_token, v_items, v_total);

  update prescriptions set status = 'dispensed', dispensed_at = now() where id = r.id;

  perform write_audit('dispensed', 'prescription', r.rx_ref,
                      jsonb_build_object('token', v_token, 'verification', p_verification,
                                         'collected_by', p_collected_by), p_terminal);
  return jsonb_build_object('ok', true, 'token', v_token, 'rx_ref', r.rx_ref, 'total', v_total);
end $$;

-- Terminal: link a card (and optionally a finger slot) to a patient; activates the patient
create or replace function link_card(p_patient uuid, p_card_uid text, p_finger_id int, p_terminal uuid default null)
returns patients language plpgsql security definer set search_path = public as $$
declare r patients;
begin
  if not (coalesce(my_role() in ('admin', 'pharmacist'), false) or is_service()) then raise exception 'Not allowed'; end if;
  update patients set card_uid = p_card_uid, card_issued_at = now(),
         finger_id = coalesce(p_finger_id, finger_id), status = 'active'
   where id = p_patient returning * into r;
  if not found then raise exception 'Patient not found'; end if;
  perform write_audit('card_linked', 'patient', r.health_id,
                      jsonb_build_object('finger_id', p_finger_id), p_terminal);
  return r;
end $$;

-- Lock function access down: only signed-in users (and the server) may call these
revoke execute on all functions in schema public from anon, public;
grant  execute on function my_role(), is_staff(), register_patient(text, date, text, text, text),
       create_prescription(uuid, jsonb, text, text, int), cancel_prescription(uuid, text),
       lookup(text, uuid), dispense_prescription(uuid, jsonb, verify_method, collector_kind, uuid, uuid, boolean),
       link_card(uuid, text, int, uuid)
  to authenticated;
revoke execute on function write_audit(text, text, text, jsonb, uuid) from authenticated;
grant  execute on all functions in schema public to service_role;     -- the terminal's server function
revoke execute on function on_auth_user_created() from authenticated, anon, public;
revoke execute on function guard_profile_update() from authenticated, anon, public;
revoke execute on function is_service() from authenticated, anon, public;
revoke execute on function write_audit(text, text, text, jsonb, uuid) from authenticated, anon, public;
