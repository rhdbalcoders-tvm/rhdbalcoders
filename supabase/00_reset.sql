-- DANGER: deletes every table, function and row this project created. Use only to start over.
drop trigger if exists trg_auth_user_created on auth.users;
drop table if exists audit_log, dispenses, terminals, prescription_items, prescriptions,
  inventory_batches, medicines, caregivers, patients, profiles, pharmacies cascade;
drop sequence if exists health_id_seq, rx_seq;
drop function if exists my_role, is_staff, is_service, write_audit, on_auth_user_created,
  guard_profile_update, register_patient, create_prescription, cancel_prescription, lookup,
  dispense_prescription, link_card cascade;
drop type if exists user_role, patient_status, rx_status, collector_kind, verify_method cascade;
