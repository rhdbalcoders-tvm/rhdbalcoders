# RHDB · Secure prescription & medicine verification

The right medicine, to the right person, once, with every step on record.

| Folder | What it is |
|---|---|
| `web/` | The web app (doctor, pharmacy, patient, admin). Plain HTML/CSS/JS, no build step. |
| `supabase/` | Database: tables, security rules, functions, sample data. See `supabase/README.md`. |
| `terminal/` | Counter terminal firmware (coming in phase 5). |

## How it works
- **Doctor** writes a prescription → it gets a unique reference (e.g. `RX-26-10001`).
- **Pharmacist** finds the patient by Health ID, Rx reference or card, ticks each pack after checking
  name, strength and quantity, and dispenses. The prescription then **locks**: it can never be dispensed again,
  and every attempt to reuse it is refused and logged.
- **Controlled medicines** (Schedule H1/X) need a second identity check and can't be dispensed offline.
- A **caregiver** the pharmacy has added to a patient's record can collect on their behalf; the dispense records who collected.
- Every important action goes into an audit log that nobody can edit.

## Run it locally
Any static file server works, for example from this folder:
```
npx serve web        # or: python3 -m http.server -d web 8080
```
Then open the address it prints. (Opening `index.html` directly from disk will not work; it needs a server.)

## Deploy (free)
**Netlify:** Add new site → Import from GitHub → pick this repo. Settings are read from `netlify.toml`
(publish folder `web`, no build command). Deploy.

**Vercel:** Add New → Project → import this repo → Framework preset "Other", Output directory `web`,
no build command. Deploy.

After the first deploy, add the site's address in Supabase → Authentication → URL Configuration → Site URL.

## Accounts and roles
1. Supabase → Authentication → Users → **Add user** → email + password, tick **Auto Confirm User**.
2. The first time: run `supabase/03_make_admin.sql` with your email to become admin.
3. After that, use the app's **Users & roles** page to make people doctors or pharmacists
   (pharmacists also need a pharmacy selected).
4. Patients registered with an email can be given a login with that same email; it links automatically.

## Configuration
`web/js/config.js` holds the Supabase project address and its publishable key. The key is meant to be public:
what each signed-in user can see or change is enforced by the database's security rules.

## Status
- Phase 1 backend: done and live.
- Phase 2 web app: sign-in, doctor prescriptions, pharmacy verify & dispense, history, patients, caregivers, users.
- Next: inventory, reports and controlled-medicine register (phase 3), deploy (phase 4), terminal (phases 5–7).

Sample data only. No real patient information.
