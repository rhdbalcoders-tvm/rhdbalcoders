# Project backend - phase 1 setup

Supabase project: https://jnygnpknqegccqugbkyh.supabase.co

## 1. Create the database
Supabase dashboard > **SQL Editor** > **New query**. Run these files in order (paste, then **Run**):

1. `01_schema.sql` - tables, security rules, functions
2. `02_seed.sql`   - sample pharmacy, 12 medicines with stock, 3 sample patients, 1 caregiver

Expected: "Success. No rows returned" for each. Check **Table Editor**: 11 tables appear.
To start over at any time: run `00_reset.sql`, then 01 and 02 again (deletes all data).

## 2. Turn on email OTP login
Authentication > **Sign In / Providers** > **Email**: enabled, "Confirm email" on.
Authentication > **Emails** > **Magic Link** template: make sure the body contains `{{ .Token }}`
so the email shows a 6-digit code (the web app asks for the code).

Note: Supabase's built-in email sender is meant for testing only and is heavily rate-limited.
Before the team starts using it, add a free SMTP sender (for example Brevo or Resend) under
Authentication > **Emails** > **SMTP Settings**.

## 3. Make yourself admin (after your first sign-in, in phase 2)
Edit the email in `03_make_admin.sql` and run it. Other people's roles are set the same way
(or later from the web app's admin page).

## What the backend enforces
| Rule | How |
|---|---|
| Roles: admin, doctor, pharmacist, patient | Every login gets a profile; only an admin can change roles |
| Only doctors write prescriptions | `create_prescription()` |
| A prescription is dispensed once, ever | Row lock + unique key on `dispenses.prescription_id`; reuse is refused and logged with the date |
| Every pack confirmed before dispensing | `dispense_prescription()` refuses if any item is unconfirmed |
| Controlled medicines (Schedule H1/X) | Need card + second check (fingerprint or OTP); refused while offline |
| Family collection | Only an authorised caregiver of that patient; recorded on the dispense |
| Stock | Taken first-expiry-first; expired batches never used; out of stock rolls back |
| Audit trail | Every lookup, registration, prescription, dispense and refusal; nobody can edit or delete it |
| Patients see only their own records | Row level security |

Tested locally on PostgreSQL 16 with Supabase's auth layout simulated: role escalation blocked,
reuse refused, controlled rule, caregiver path, stock first-expiry-first, and three counters
dispensing the same prescription at once (exactly one succeeded).
