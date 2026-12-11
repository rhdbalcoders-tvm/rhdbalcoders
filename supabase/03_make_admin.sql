-- Make yourself admin. First sign in once on the web app (or add the user in
-- Supabase > Authentication), then put your email below and run this.
update profiles
   set role = 'admin', pharmacy_id = '00000000-0000-0000-0000-0000000000a1'
 where lower(email) = lower('your-email@example.com');

-- Give other people their roles the same way, e.g.:
-- update profiles set role = 'doctor'     where lower(email) = lower('doctor@example.com');
-- update profiles set role = 'pharmacist', pharmacy_id = '00000000-0000-0000-0000-0000000000a1'
--  where lower(email) = lower('pharmacist@example.com');
