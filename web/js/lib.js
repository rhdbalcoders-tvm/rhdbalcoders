// Shared helpers: Supabase client, escaping, formatting, toasts, modals.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// Every value from the database is text, never markup.
export const esc = v => String(v ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fdate = s => {
  if (!s) return '—';
  const d = new Date(s.length === 10 ? s + 'T00:00' : s);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
};
export const fdatetime = s => {
  if (!s) return '—';
  const d = new Date(s);
  return `${fdate(s)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const age = dob => {
  if (!dob) return '';
  const b = new Date(dob + 'T00:00'), n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
};

const STATUS_LABEL = {
  issued: 'Issued', dispensed: 'Dispensed', cancelled: 'Cancelled', expired: 'Expired',
  pending: 'Pending card', active: 'Active', blocked: 'Blocked',
};
export const badge = s => `<span class="b ${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;
export const sched = s => s ? `<span class="b sch">Sch. ${esc(s)}</span>` : '';

export const ROLE_LABEL = { admin: 'Admin', doctor: 'Doctor', pharmacist: 'Pharmacist', patient: 'Patient' };

export function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3800);
}

// Turns a Supabase / Postgres error into a readable sentence.
export function errText(e) {
  const m = (e && (e.message || e.error_description || e.hint)) || String(e);
  return m.replace(/^.*?ERROR:\s*/, '');
}

export function modal(title, bodyHtml, { wide = false } = {}) {
  const layer = document.getElementById('layer');
  layer.innerHTML = `<div class="ov" data-close><div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="mh"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close"><i class="ti ti-x"></i></button></div>
    <div class="mb">${bodyHtml}</div></div></div>`;
  const ov = layer.firstElementChild;
  ov.addEventListener('click', e => { if (e.target.hasAttribute('data-close')) closeModal(); });
  document.addEventListener('keydown', escClose);
  return ov.querySelector('.mb');
}
function escClose(e) { if (e.key === 'Escape') closeModal(); }
export function closeModal() {
  document.getElementById('layer').innerHTML = '';
  document.removeEventListener('keydown', escClose);
}

export const empty = (msg, icon = 'ti-inbox') =>
  `<div class="empty"><i class="ti ${icon}"></i><p>${esc(msg)}</p></div>`;

export const loading = () => `<div class="empty"><div class="spin"></div><p>Loading…</p></div>`;

// Friendly text for the reasons dispense_prescription() returns
export const REFUSAL = {
  already_dispensed: 'Already dispensed',
  cancelled: 'This prescription was cancelled by the doctor',
  expired: 'This prescription has expired',
  items_not_confirmed: 'Confirm every pack before dispensing',
  controlled_needs_second_check: 'Controlled medicine: a second check is required (fingerprint, OTP or ID document)',
  controlled_needs_online: 'Controlled medicines cannot be dispensed offline',
  caregiver_not_authorised: 'This person is not an authorised caregiver for the patient',
  no_pharmacy: 'Your account is not linked to a pharmacy. Ask an admin to set it.',
  not_found: 'Prescription not found',
};
