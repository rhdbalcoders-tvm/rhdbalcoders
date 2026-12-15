// Pharmacy views: dashboard, prescription queue, verify & dispense, dispensing history.
import { sb, esc, fdate, fdatetime, inr, badge, sched, toast, errText, modal, closeModal,
         empty, loading, todayISO, REFUSAL } from '../lib.js';

const RX_SELECT = `id, rx_ref, status, created_at, valid_until, dispensed_at, diagnosis, notes,
  patients ( id, full_name, health_id, dob, sex ),
  profiles ( full_name ),
  prescription_items ( id, qty, dosage, duration_days, medicines ( id, name, strength, form, schedule ) )`;

const VERIFY_LABEL = { card: 'Health ID card', card_finger: 'Card + fingerprint', card_otp: 'Card + OTP', manual: 'ID document checked' };

let nextLookup = '';   // set when another page sends the pharmacist to Verify & dispense

// ---------------- dashboard ----------------
export async function dashboard(el, ctx) {
  el.innerHTML = loading();
  const since = todayISO() + 'T00:00:00';
  const [issued, dispToday, refused, pending, recent, activity] = await Promise.all([
    sb.from('prescriptions').select('id', { count: 'exact', head: true }).eq('status', 'issued'),
    sb.from('dispenses').select('id, total', { count: 'exact' }).gte('created_at', since),
    sb.from('audit_log').select('id', { count: 'exact', head: true }).eq('action', 'dispense_refused').gte('at', since),
    sb.from('patients').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    sb.from('prescriptions').select(RX_SELECT).order('created_at', { ascending: false }).limit(8),
    sb.from('audit_log').select('*').order('at', { ascending: false }).limit(12),
  ]);
  const err = [issued, dispToday, refused, pending, recent, activity].find(r => r.error);
  if (err) throw err.error;
  const value = (dispToday.data || []).reduce((s, d) => s + Number(d.total), 0);
  let setup = '';
  if (ctx?.profile?.role === 'admin') {
    const [docs, pharms, anyRx, anyDisp] = await Promise.all([
      sb.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'doctor'),
      sb.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'pharmacist').not('pharmacy_id', 'is', null),
      sb.from('prescriptions').select('id', { count: 'exact', head: true }),
      sb.from('dispenses').select('id', { count: 'exact', head: true }),
    ]);
    const steps = [
      [docs.count > 0, 'Add a doctor', 'users', `${docs.count || 0} doctor${docs.count === 1 ? '' : 's'}`],
      [pharms.count > 0, 'Add a pharmacist', 'users', `${pharms.count || 0} with a pharmacy`],
      [anyRx.count > 0, 'First prescription', 'guide', anyRx.count ? `${anyRx.count} written` : 'Doctor writes one'],
      [anyDisp.count > 0, 'First dispense', 'dispense', anyDisp.count ? `${anyDisp.count} done` : 'Pharmacist dispenses'],
    ];
    if (steps.some(x => !x[0])) setup = `<div class="card pad" style="margin-bottom:18px">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px"><b>Getting started</b>
        <a class="btn sm" href="#guide"><i class="ti ti-help-circle"></i>How it works</a></div>
      <div class="setup">${steps.map(([ok, t, r, n]) => `<a href="#${r}" class="${ok ? 'done' : ''}">
        <i class="ti ${ok ? 'ti-circle-check' : 'ti-circle-dashed'}"></i><div><b>${esc(t)}</b><small>${esc(n)}</small></div></a>`).join('')}</div></div>`;
  }

  el.innerHTML = `
    <div class="head"><div><h1>Dashboard</h1><p class="sub">Prescription queue and today's dispensing activity</p></div>
      <a class="btn p" href="#dispense"><i class="ti ti-shield-check"></i>Verify & dispense</a></div>
    ${setup}
    <div class="stats">
      ${stat('Waiting to be dispensed', issued.count, 'ti-file-text', 'var(--as)', 'var(--a)', 'Issued prescriptions')}
      ${stat('Dispensed today', dispToday.count, 'ti-package', 'var(--gs)', 'var(--g)', inr(value) + ' total')}
      ${stat('Refused today', refused.count, 'ti-ban', 'var(--rs)', 'var(--r)', 'Reuse, mismatch or checks')}
      ${stat('Patients without a card', pending.count, 'ti-id', 'var(--bls)', 'var(--bl)', 'Registered, card pending')}
    </div>
    <div class="cols">
      <div class="card"><div class="ct"><h2>Recent prescriptions</h2><a class="btn sm" href="#prescriptions">View all</a></div>
        ${rxTable(recent.data)}</div>
      <div class="card"><div class="ct"><h2>Activity</h2></div>
        ${activity.data.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>What</th></tr></thead><tbody>
          ${activity.data.map(a => `<tr><td><small>${esc(fdatetime(a.at))}</small></td><td>${esc(activityText(a))}</td></tr>`).join('')}
        </tbody></table></div>` : empty('No activity yet')}</div>
    </div>`;
  bindRxRows(el, recent.data);
}

const stat = (label, v, icon, bg, fg, note) => `<div class="card stat">
  <div class="l"><span>${esc(label)}</span><span class="ic" style="background:${bg};color:${fg}"><i class="ti ${icon}"></i></span></div>
  <div class="v">${esc(v ?? 0)}</div><div class="n">${esc(note)}</div></div>`;

function activityText(a) {
  const d = a.details || {};
  switch (a.action) {
    case 'dispensed':          return `${a.entity_id} dispensed (${VERIFY_LABEL[d.verification] || d.verification})`;
    case 'dispense_refused':   return `${a.entity_id} refused: ${REFUSAL[d.reason] || d.reason}`;
    case 'rx_created':         return `${a.entity_id} written`;
    case 'rx_cancelled':       return `${a.entity_id} cancelled`;
    case 'patient_registered': return `Patient registered: ${d.name || a.entity_id}`;
    case 'card_linked':        return `Card issued to ${a.entity_id}`;
    case 'lookup':             return `Looked up ${a.entity_id}`;
    case 'lookup_not_found':   return `Lookup found nothing for ${a.entity_id}`;
    default:                   return `${a.action} ${a.entity_id || ''}`;
  }
}

function rxTable(rows) {
  if (!rows || !rows.length) return empty('No prescriptions yet');
  return `<div class="scroll"><table class="stack"><thead><tr><th>Rx</th><th>Patient</th><th>Doctor</th><th>Medicines</th><th>Status</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="click" data-id="${esc(r.id)}" tabindex="0">
      <td class="rx mono">${esc(r.rx_ref)}</td>
      <td>${esc(r.patients?.full_name)}<small class="mono">${esc(r.patients?.health_id)}</small></td>
      <td>${esc(r.profiles?.full_name)}<small>${esc(fdate(r.created_at))}</small></td>
      <td>${esc(r.prescription_items.length)} item${r.prescription_items.length === 1 ? '' : 's'}
        ${r.prescription_items.some(i => ['H1', 'X'].includes(i.medicines?.schedule)) ? ' ' + sched('H1') : ''}</td>
      <td>${badge(r.status)}</td></tr>`).join('')}
  </tbody></table></div>`;
}

function bindRxRows(el, rows) {
  el.querySelectorAll('tr[data-id]').forEach(tr => {
    const open = () => rxDetail(rows.find(r => r.id === tr.dataset.id));
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}

export function rxDetail(r, { canDispense = true } = {}) {
  const body = modal(r.rx_ref, `
    <dl class="kv">
      <dt>Status</dt><dd>${badge(r.status)}${r.dispensed_at ? ` <small class="note">on ${esc(fdatetime(r.dispensed_at))}</small>` : ''}</dd>
      <dt>Patient</dt><dd>${esc(r.patients?.full_name)} · <span class="mono">${esc(r.patients?.health_id)}</span></dd>
      <dt>Doctor</dt><dd>${esc(r.profiles?.full_name)}</dd>
      <dt>Written</dt><dd>${esc(fdatetime(r.created_at))}</dd>
      <dt>Valid until</dt><dd>${esc(fdate(r.valid_until))}</dd>
      ${r.diagnosis ? `<dt>Diagnosis</dt><dd>${esc(r.diagnosis)}</dd>` : ''}
      ${r.notes ? `<dt>Notes</dt><dd>${esc(r.notes)}</dd>` : ''}
    </dl>
    <h3 style="font-size:14px;margin:18px 0 8px">Medicines</h3>
    <div class="scroll"><table><thead><tr><th>Medicine</th><th>Dosage</th><th class="num">Qty</th></tr></thead><tbody>
      ${r.prescription_items.map(i => `<tr><td><b>${esc(i.medicines?.name)} ${esc(i.medicines?.strength)}</b> ${sched(i.medicines?.schedule)}
        <small>${esc(i.medicines?.form)}</small></td><td>${esc(i.dosage || '—')}${i.duration_days ? `<small>${esc(i.duration_days)} days</small>` : ''}</td>
        <td class="num">${esc(i.qty)}</td></tr>`).join('')}
    </tbody></table></div>
    ${canDispense && r.status === 'issued' ? `<div class="row" style="margin-top:16px;justify-content:flex-end">
      <button class="btn p" id="todisp"><i class="ti ti-shield-check"></i>Verify & dispense</button></div>` : ''}`, { wide: true });
  body.querySelector('#todisp')?.addEventListener('click', () => {
    nextLookup = r.rx_ref; closeModal(); location.hash = 'dispense';
  });
}

// ---------------- prescriptions ----------------
export async function prescriptions(el) {
  el.innerHTML = loading();
  const { data, error } = await sb.from('prescriptions').select(RX_SELECT).order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  let filter = 'all', q = '';
  el.innerHTML = `<div class="head"><div><h1>Prescriptions</h1><p class="sub">Every prescription written, newest first</p></div></div>
    <div class="card"><div class="ct">
      <div class="chips" id="chips">${['all', 'issued', 'dispensed', 'expired', 'cancelled'].map(s =>
        `<button class="chip${s === 'all' ? ' on' : ''}" data-s="${s}">${s === 'all' ? 'All' : s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
      <input class="in" id="q" placeholder="Search Rx, patient or Health ID" style="max-width:320px" aria-label="Search prescriptions">
    </div><div id="list"></div></div>`;
  const draw = () => {
    const ql = q.toLowerCase();
    const rows = data.filter(r => (filter === 'all' || r.status === filter) &&
      (!ql || [r.rx_ref, r.patients?.full_name, r.patients?.health_id, r.profiles?.full_name].some(v => (v || '').toLowerCase().includes(ql))));
    el.querySelector('#list').innerHTML = rxTable(rows);
    bindRxRows(el.querySelector('#list'), rows);
  };
  el.querySelector('#chips').addEventListener('click', e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    filter = b.dataset.s;
    el.querySelectorAll('#chips .chip').forEach(c => c.classList.toggle('on', c === b));
    draw();
  });
  el.querySelector('#q').addEventListener('input', e => { q = e.target.value.trim(); draw(); });
  draw();
}

// ---------------- verify & dispense ----------------
export async function dispense(el) {
  el.innerHTML = `<div class="head"><div><h1>Verify & dispense</h1>
      <p class="sub">Find the patient, confirm every pack, then dispense. Each prescription can be dispensed only once.</p></div></div>
    <div class="card pad" style="margin-bottom:16px">
      <form class="lookup" id="lf">
        <input class="in" id="key" placeholder="Health ID, Rx reference or card number" aria-label="Health ID, Rx reference or card number" autocomplete="off">
        <button class="btn p" type="submit"><i class="ti ti-search"></i>Find</button>
      </form>
      <p class="note" style="margin:8px 0 0">Example: HID-26-100001 or RX-26-10001. The counter terminal does this step with a card tap.</p>
    </div>
    <div id="out"></div>`;
  const out = el.querySelector('#out');
  const form = el.querySelector('#lf');
  const st = { key: '', data: null, rx: null, confirmed: new Set(), verification: 'card', collector: 'patient', caregiver: '' , result: null };

  async function find(key) {
    st.key = key.trim().toUpperCase();
    if (!st.key) return;
    out.innerHTML = loading();
    const { data, error } = await sb.rpc('lookup', { p_key: st.key });
    if (error) { out.innerHTML = `<div class="card pad err">${esc(errText(error))}</div>`; return; }
    st.data = data; st.result = null; st.confirmed = new Set();
    st.rx = data.found ? (data.open.find(r => r.rx_ref === st.key) || data.open[0] || null) : null;
    st.verification = 'card'; st.collector = 'patient'; st.caregiver = '';
    draw();
  }

  function draw() {
    const d = st.data;
    if (!d.found) { out.innerHTML = `<div class="card">${empty('No patient or prescription matches ' + st.key, 'ti-user-question')}</div>`; return; }
    const p = d.patient;
    const reused = d.recent.find(r => r.rx_ref === st.key && r.status !== 'issued');
    out.innerHTML = `
      ${reused ? `<div class="result bad" style="margin-bottom:16px"><i class="ti ti-lock"></i><div>
        <h3>${esc(reused.rx_ref)} is ${reused.status === 'dispensed' ? 'already dispensed' : esc(reused.status)}</h3>
        <p>${reused.dispensed_at ? 'Dispensed on ' + esc(fdatetime(reused.dispensed_at)) + '. ' : ''}It cannot be used again.</p></div></div>` : ''}
      <div class="cols">
        <div>
          <div class="card pad" style="margin-bottom:16px">
            <div class="pt"><div class="av">${esc(p.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2))}</div>
              <div><b style="font-size:16px">${esc(p.name)}</b><div class="mono">${esc(p.health_id)}</div></div>
              <div style="margin-left:auto">${badge(p.status)}</div></div>
            ${p.status === 'pending' ? '<p class="note" style="margin:10px 0 0">No Health ID card issued yet. Check a photo ID before dispensing.</p>' : ''}
          </div>
          <div class="card"><div class="ct"><h2>Open prescriptions</h2><span class="note">${esc(d.open.length)}</span></div>
            <div class="pad">${d.open.length ? d.open.map(r => `<button class="rxpick${st.rx && st.rx.id === r.id ? ' on' : ''}" data-rx="${esc(r.id)}">
              <div class="t"><span class="mono rx">${esc(r.rx_ref)}</span>${r.controlled ? sched('H1') : ''}</div>
              <div class="m">${esc(r.doctor)} · ${esc(r.items.length)} item${r.items.length === 1 ? '' : 's'} · valid to ${esc(fdate(r.valid_until))}</div></button>`).join('')
              : empty('Nothing waiting to be dispensed', 'ti-circle-check')}</div></div>
          ${d.recent.length ? `<div class="card" style="margin-top:16px"><div class="ct"><h2>Recently closed</h2></div>
            <div class="scroll"><table class="stack"><tbody>${d.recent.map(r => `<tr><td class="mono">${esc(r.rx_ref)}</td>
              <td>${badge(r.status)}</td><td><small>${esc(fdatetime(r.dispensed_at))}</small></td></tr>`).join('')}</tbody></table></div></div>` : ''}
        </div>
        <div id="panel">${panel()}</div>
      </div>`;
    out.querySelectorAll('[data-rx]').forEach(b => b.addEventListener('click', () => {
      st.rx = d.open.find(r => r.id === b.dataset.rx); st.confirmed = new Set(); st.result = null; draw();
    }));
    bindPanel();
  }

  function panel() {
    if (st.result) return resultHtml(st.result);
    const r = st.rx;
    if (!r) return `<div class="card">${empty('Pick a prescription to verify', 'ti-hand-click')}</div>`;
    const n = r.items.length, done = r.items.filter(i => st.confirmed.has(i.medicine_id)).length;
    const cg = st.data.caregivers;
    const needSecond = r.controlled && st.verification === 'card';
    const ready = done === n && !needSecond && (st.collector === 'patient' || st.caregiver);
    return `<div class="card"><div class="ct"><h2>Confirm packs · <span class="mono">${esc(r.rx_ref)}</span></h2><span class="note">${done} of ${n}</span></div>
      <div class="pad">
        <div class="prog"><span style="width:${n ? done / n * 100 : 0}%"></span></div>
        <p class="note" style="margin:0 0 10px">Tick each pack only after checking its name, strength and quantity against the prescription.</p>
        ${r.items.map(i => `<label class="pack${st.confirmed.has(i.medicine_id) ? ' ok' : ''}">
          <input type="checkbox" data-med="${esc(i.medicine_id)}"${st.confirmed.has(i.medicine_id) ? ' checked' : ''}>
          <div><b>${esc(i.name)} ${esc(i.strength)}</b> ${sched(i.schedule)}
          <small>${esc(i.form)} · qty ${esc(i.qty)}${i.dosage ? ' · ' + esc(i.dosage) : ''}</small></div></label>`).join('')}

        <div class="grid2" style="margin-top:14px">
          <div class="field"><label for="ver">Identity check</label>
            <select class="in" id="ver">
              <option value="card"${st.verification === 'card' ? ' selected' : ''}>Health ID card</option>
              <option value="manual"${st.verification === 'manual' ? ' selected' : ''}>Card + photo ID document checked</option>
              <option value="card_otp" disabled>Card + OTP (later)</option>
            </select></div>
          <div class="field"><label for="col">Collected by</label>
            <select class="in" id="col">
              <option value="patient">The patient</option>
              ${cg.map(c => `<option value="${esc(c.id)}"${st.caregiver === c.id ? ' selected' : ''}>${esc(c.name)} (${esc(c.relation || 'caregiver')})</option>`).join('')}
            </select></div>
        </div>
        ${needSecond ? '<p class="err" style="margin:0 0 10px">Controlled medicine: choose a second check (photo ID now; fingerprint at the terminal).</p>' : ''}
        <button class="btn p block" id="disp"${ready ? '' : ' disabled'}><i class="ti ti-lock"></i>Dispense and lock prescription</button>
      </div></div>`;
  }

  function resultHtml(res) {
    if (res.ok) return `<div class="result ok"><i class="ti ti-circle-check"></i><div><h3>Dispensed</h3>
      <p>${esc(res.rx_ref)} is now locked. Total ${esc(inr(res.total))}.</p>
      <p style="margin-top:10px" class="token">${esc(res.token)}</p><p class="note">Dispense token, also in the history.</p>
      <button class="btn" id="again" style="margin-top:14px">Next patient</button></div></div>`;
    return `<div class="result bad"><i class="ti ti-ban"></i><div><h3>${esc(REFUSAL[res.reason] || res.reason)}</h3>
      <p>${res.dispensed_at ? 'Dispensed on ' + esc(fdatetime(res.dispensed_at)) + '. ' : ''}The attempt has been logged.</p>
      <button class="btn" id="back" style="margin-top:14px">Back</button></div></div>`;
  }

  function bindPanel() {
    const pn = out.querySelector('#panel');
    pn.querySelectorAll('[data-med]').forEach(cb => cb.addEventListener('change', () => {
      cb.checked ? st.confirmed.add(cb.dataset.med) : st.confirmed.delete(cb.dataset.med);
      pn.innerHTML = panel(); bindPanel();
    }));
    pn.querySelector('#ver')?.addEventListener('change', e => { st.verification = e.target.value; pn.innerHTML = panel(); bindPanel(); });
    pn.querySelector('#col')?.addEventListener('change', e => {
      st.collector = e.target.value === 'patient' ? 'patient' : 'caregiver';
      st.caregiver = st.collector === 'caregiver' ? e.target.value : '';
      pn.innerHTML = panel(); bindPanel();
    });
    pn.querySelector('#disp')?.addEventListener('click', async e => {
      e.target.disabled = true; e.target.textContent = 'Dispensing…';
      const { data, error } = await sb.rpc('dispense_prescription', {
        p_rx: st.rx.id, p_confirmed: [...st.confirmed], p_verification: st.verification,
        p_collected_by: st.collector, p_caregiver: st.caregiver || null,
      });
      if (error) { toast(errText(error), 'bad'); pn.innerHTML = panel(); bindPanel(); return; }
      st.result = data;
      toast(data.ok ? 'Dispensed and locked' : (REFUSAL[data.reason] || data.reason), data.ok ? 'ok' : 'bad');
      pn.innerHTML = panel(); bindPanel();
    });
    pn.querySelector('#again')?.addEventListener('click', () => { form.key.value = ''; out.innerHTML = ''; form.key.focus(); });
    pn.querySelector('#back')?.addEventListener('click', () => find(st.key));
  }

  form.addEventListener('submit', e => { e.preventDefault(); find(form.key.value); });
  if (nextLookup) { form.key.value = nextLookup; find(nextLookup); nextLookup = ''; }
  else form.key.focus();
}

// ---------------- history ----------------
export async function history(el) {
  el.innerHTML = loading();
  const { data, error } = await sb.from('dispenses')
    .select('id, token, total, verification, collected_by, created_at, items, prescriptions ( rx_ref, patients ( full_name, health_id ) ), profiles ( full_name ), caregivers ( full_name, relation )')
    .order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  el.innerHTML = `<div class="head"><div><h1>Dispensing history</h1><p class="sub">Every completed dispense with its token</p></div></div>
    <div class="card"><div class="ct"><h2>${esc(data.length)} dispense${data.length === 1 ? '' : 's'}</h2>
      <input class="in" id="q" placeholder="Search token, Rx or patient" style="max-width:320px" aria-label="Search history"></div><div id="list"></div></div>`;
  const draw = q => {
    const ql = (q || '').toLowerCase();
    const rows = data.filter(d => !ql || [d.token, d.prescriptions?.rx_ref, d.prescriptions?.patients?.full_name, d.prescriptions?.patients?.health_id]
      .some(v => (v || '').toLowerCase().includes(ql)));
    el.querySelector('#list').innerHTML = rows.length ? `<div class="scroll"><table class="stack"><thead><tr>
      <th>Token</th><th>Prescription</th><th>Items</th><th>Check</th><th>Collected by</th><th>Pharmacist</th><th>When</th><th class="num">Amount</th></tr></thead><tbody>
      ${rows.map(d => `<tr><td class="mono">${esc(d.token)}</td>
        <td><span class="rx mono">${esc(d.prescriptions?.rx_ref)}</span><small>${esc(d.prescriptions?.patients?.full_name)}</small></td>
        <td>${esc((d.items || []).map(i => `${i.name} ${i.strength} ×${i.qty}`).join(', '))}</td>
        <td>${esc(VERIFY_LABEL[d.verification] || d.verification)}</td>
        <td>${d.collected_by === 'caregiver' ? esc(`${d.caregivers?.full_name} (${d.caregivers?.relation || 'caregiver'})`) : 'Patient'}</td>
        <td>${esc(d.profiles?.full_name || 'Terminal')}</td>
        <td>${esc(fdatetime(d.created_at))}</td><td class="num">${esc(inr(d.total))}</td></tr>`).join('')}
    </tbody></table></div>` : empty('No dispenses yet');
  };
  el.querySelector('#q').addEventListener('input', e => draw(e.target.value.trim()));
  draw('');
}
