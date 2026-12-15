// App shell: sign-in, role-based navigation and hash routing.
import { sb, esc, toast, errText, ROLE_LABEL } from './lib.js';
import { APP_NAME, APP_TAGLINE } from './config.js';
import * as pharmacy from './views/pharmacy.js';
import * as doctor from './views/doctor.js';
import * as patients from './views/patients.js';
import * as admin from './views/admin.js';
import * as patient from './views/patient.js';
import { guide } from './views/guide.js';

const app = document.getElementById('app');
export const ctx = { session: null, profile: null };

// route -> [label, icon, roles, render]
const ROUTES = {
  dashboard:     ['Dashboard',          'ti-layout-dashboard', ['admin', 'pharmacist'], pharmacy.dashboard],
  prescriptions: ['Prescriptions',      'ti-file-text',        ['admin', 'pharmacist'], pharmacy.prescriptions],
  dispense:      ['Verify & dispense',  'ti-shield-check',     ['admin', 'pharmacist'], pharmacy.dispense],
  history:       ['Dispensing history', 'ti-history',          ['admin', 'pharmacist'], pharmacy.history],
  'my-rx':       ['My prescriptions',   'ti-file-text',        ['doctor'],              doctor.myPrescriptions],
  'new-rx':      ['New prescription',   'ti-file-plus',        ['doctor'],              doctor.newPrescription],
  patients:      ['Patients',           'ti-users',            ['admin', 'pharmacist', 'doctor'], patients.list],
  users:         ['Users & roles',      'ti-user-cog',         ['admin'],               admin.users],
  card:          ['My health card',     'ti-id',               ['patient'],             patient.card],
  'patient-rx':  ['My prescriptions',   'ti-file-text',        ['patient'],             patient.prescriptions],
  guide:         ['How it works',       'ti-help-circle',      ['admin', 'pharmacist', 'doctor', 'patient'], guide],
};
const HOME = { admin: 'dashboard', pharmacist: 'dashboard', doctor: 'my-rx', patient: 'card' };

const allowed = r => Object.keys(ROUTES).filter(k => ROUTES[k][2].includes(r));

// ---------------- sign-in ----------------
function renderLogin(msg = '') {
  app.innerHTML = `<div class="login">
    <div class="side">
      <div class="brand" style="padding:0"><div class="logo" style="background:var(--gi);color:var(--g)"><i class="ti ti-shield-check"></i></div>
        <div><b>${esc(APP_NAME)}</b><small style="color:inherit;opacity:.85">${esc(APP_TAGLINE)}</small></div></div>
      <div>
        <h1>The right medicine, to the right person, once.</h1>
        <p>Doctors issue digital prescriptions. Pharmacies verify the patient and every pack, and each prescription locks after it is dispensed.</p>
        <div class="steps">
          <div><i class="ti ti-file-plus"></i>Doctor writes the prescription</div>
          <div><i class="ti ti-id"></i>Patient shows their Health ID card</div>
          <div><i class="ti ti-checklist"></i>Pharmacist confirms every pack</div>
          <div><i class="ti ti-lock"></i>Dispensed once, then locked and logged</div>
        </div>
      </div>
      <small style="opacity:.8">Sample data only. No real patient information.</small>
    </div>
    <div class="form">
      <form id="lf" novalidate>
        <h2>Sign in</h2>
        <p class="sub" style="margin-bottom:18px">Use the email and password your admin gave you.</p>
        <div class="field"><label for="em">Email</label><input class="in" id="em" type="email" autocomplete="username" required></div>
        <div class="field"><label for="pw">Password</label><input class="in" id="pw" type="password" autocomplete="current-password" required></div>
        <button class="btn p block" id="go" type="submit">Sign in</button>
        <div class="err" id="le" role="alert">${esc(msg)}</div>
        <p class="note" style="margin-top:18px">No account yet? Ask the admin to add you. Accounts are created in Supabase under Authentication, then given a role on the Users page.</p>
      </form>
    </div>
  </div>`;
  const f = document.getElementById('lf');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const email = f.em.value.trim(), password = f.pw.value;
    const le = document.getElementById('le');
    if (!email || !password) { le.textContent = 'Enter your email and password.'; return; }
    const go = document.getElementById('go');
    go.disabled = true; go.textContent = 'Signing in…'; le.textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) { le.textContent = error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message; go.disabled = false; go.textContent = 'Sign in'; }
  });
}

// ---------------- first sign-in: ask for a name ----------------
function renderNameStep() {
  app.innerHTML = `<div class="login"><div class="form" style="grid-column:1/-1;min-height:100vh"><form id="nf" novalidate>
    <h2>Welcome</h2><p class="sub" style="margin-bottom:18px">What name should appear on your prescriptions and records?</p>
    <div class="field"><label for="fn">Full name</label><input class="in" id="fn" required autocomplete="name"></div>
    <div class="field"><label for="ph">Phone (optional)</label><input class="in" id="ph" type="tel" autocomplete="tel"></div>
    <button class="btn p block" type="submit">Continue</button><div class="err" id="ne" role="alert"></div>
  </form></div></div>`;
  const f = document.getElementById('nf');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const name = f.fn.value.trim();
    if (name.length < 2) { document.getElementById('ne').textContent = 'Enter your full name.'; return; }
    const { error } = await sb.from('profiles').update({ full_name: name, phone: f.ph.value.trim() || null }).eq('id', ctx.profile.id);
    if (error) { document.getElementById('ne').textContent = errText(error); return; }
    ctx.profile.full_name = name;
    renderShell();
  });
}

// ---------------- shell ----------------
function renderShell() {
  const p = ctx.profile;
  const routes = allowed(p.role);
  const initials = (p.full_name || p.email || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  app.innerHTML = `<div class="app">
    <aside>
      <div class="brand"><div class="logo"><i class="ti ti-shield-check"></i></div><div><b>${esc(APP_NAME)}</b><small>${esc(APP_TAGLINE)}</small></div></div>
      <div class="menu-l">Menu</div>
      <nav id="nav">${routes.map(k => `<a href="#${k}" data-r="${k}"><i class="ti ${ROUTES[k][1]}"></i>${esc(ROUTES[k][0])}</a>`).join('')}</nav>
      <div class="me"><div class="av">${esc(initials)}</div>
        <div><b>${esc(p.full_name || p.email)}</b><small>${esc(ROLE_LABEL[p.role])}</small></div>
        <button id="out" title="Sign out" aria-label="Sign out"><i class="ti ti-logout"></i></button></div>
    </aside>
    <main><div class="wrap" id="view"></div></main>
  </div>`;
  document.getElementById('out').addEventListener('click', () => sb.auth.signOut());
  route();
}

async function route() {
  if (!ctx.profile) return;
  const routes = allowed(ctx.profile.role);
  let r = location.hash.replace(/^#/, '');
  if (!routes.includes(r)) r = HOME[ctx.profile.role];
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === r));
  const view = document.getElementById('view');
  if (!view) return;
  try { await ROUTES[r][3](view, ctx); }
  catch (e) { console.error(e); view.innerHTML = `<div class="card pad"><b>Something went wrong.</b><p class="sub">${esc(errText(e))}</p></div>`; }
}
window.addEventListener('hashchange', route);

// ---------------- session ----------------
async function loadProfile(session) {
  ctx.session = session;
  const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error || !data) { toast('Could not load your profile: ' + errText(error || 'missing'), 'bad'); return renderLogin(); }
  ctx.profile = data;
  if (!data.full_name) return renderNameStep();
  renderShell();
}

// Re-render only when the signed-in user changes (token refreshes keep the page as it is).
// Supabase calls are deferred out of the callback, as supabase-js recommends.
let current;
sb.auth.onAuthStateChange((event, session) => {
  const uid = session?.user?.id || null;
  if (uid === current) return;
  current = uid;
  setTimeout(() => {
    if (!session) { ctx.profile = null; renderLogin(); }
    else loadProfile(session);
  }, 0);
});
