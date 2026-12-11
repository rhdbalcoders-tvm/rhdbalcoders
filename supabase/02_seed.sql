-- =====================================================================
--  Phase 1: sample data for testing and the showcase (all made up)
--  Run after 01_schema.sql.
-- =====================================================================

insert into pharmacies (id, name, license_no, address)
values ('00000000-0000-0000-0000-0000000000a1', 'Demo Pharmacy', 'DL-DEMO-0001', 'Showcase counter');

insert into medicines (name, strength, form, gtin, schedule, unit_price) values
  ('Metformin HCl',        '500 mg',     'Tablet SR, strip of 10',  '8901234500011', '',   2.50),
  ('Metformin HCl',        '1000 mg',    'Tablet SR, strip of 15',  '8901234500035', '',   4.00),
  ('Telmisartan',          '40 mg',      'Tablet, strip of 10',     '8901234500028', '',   6.00),
  ('Amlodipine',           '5 mg',       'Tablet, strip of 10',     '8901234500042', '',   1.80),
  ('Atorvastatin',         '10 mg',      'Tablet, strip of 10',     '8901234500059', '',   3.20),
  ('Paracetamol',          '650 mg',     'Tablet, strip of 15',     '8901234500066', '',   1.20),
  ('Amoxicillin + Clav.',  '625 mg',     'Tablet, strip of 10',     '8901234500073', 'H',  9.50),
  ('Azithromycin',         '500 mg',     'Tablet, strip of 3',      '8901234500080', 'H', 12.00),
  ('Pantoprazole',         '40 mg',      'Tablet, strip of 15',     '8901234500097', '',   2.10),
  ('Tramadol',             '50 mg',      'Capsule, strip of 10',    '8901234500103', 'H1', 4.50),
  ('Alprazolam',           '0.5 mg',     'Tablet, strip of 10',     '8901234500110', 'H1', 2.80),
  ('Salbutamol inhaler',   '100 mcg',    'Inhaler, 200 doses',      '8901234500127', '', 145.00);

insert into inventory_batches (pharmacy_id, medicine_id, batch_no, expiry, qty)
select '00000000-0000-0000-0000-0000000000a1', id,
       upper(left(replace(name, ' ', ''), 3)) || '-' || to_char(current_date, 'YYMM') || '-A',
       current_date + 300, 200
  from medicines;

-- one near-expiry and one already-expired batch, to show the stock checks
insert into inventory_batches (pharmacy_id, medicine_id, batch_no, expiry, qty)
select '00000000-0000-0000-0000-0000000000a1', id, 'TEL-OLD-1', current_date + 20, 15
  from medicines where name = 'Telmisartan';
insert into inventory_batches (pharmacy_id, medicine_id, batch_no, expiry, qty)
select '00000000-0000-0000-0000-0000000000a1', id, 'PAR-EXP-1', current_date - 5, 40
  from medicines where name = 'Paracetamol';

-- sample patients (pending until a card and finger are added at the terminal)
insert into patients (health_id, full_name, dob, sex, phone) values
  ('HID-' || to_char(now(), 'YY') || '-' || nextval('health_id_seq'), 'Lakshmi Rao',  '1958-04-12', 'F', '9000000001'),
  ('HID-' || to_char(now(), 'YY') || '-' || nextval('health_id_seq'), 'Arjun Shetty', '1985-09-30', 'M', '9000000002'),
  ('HID-' || to_char(now(), 'YY') || '-' || nextval('health_id_seq'), 'Meena Kumar',  '1972-01-05', 'F', '9000000003');

insert into caregivers (patient_id, full_name, relation, phone)
select id, 'Ravi Rao', 'Son', '9000000011' from patients where full_name = 'Lakshmi Rao';
