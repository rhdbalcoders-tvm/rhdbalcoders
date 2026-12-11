// Doctor views: my prescriptions, write a new prescription.
import { sb, esc, fdate, badge, sched, toast, errText, empty, loading, age, modal, closeModal } from '../lib.js';
import { rxDetail } from './pharmacy.js';

const RX_SELECT = `id, rx_ref, status, created_at, valid_until, dispensed_at, diagnosis, notes,
  patients ( id, full_name, health_id ), profiles ( full_name ),
  prescription_items ( id, qty, dosage, duration_days, medicines ( id, name, strength, form, schedule ) )`;

export async function myPrescriptions(el, ctx) {
  el.innerHTML = loading();
  const { data, error } = await sb.from('prescriptions').select(RX_SELECT)
    .eq('doctor_id', ctx.profile.id).order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  el.innerHTML = `<div class="head"><div><h1>My prescriptions</h1><p class="sub">Prescriptions you have written and where each one stands</p></div>
      <a class="btn p" href="#new-rx"><i class="ti ti-file-plus"></i>New prescription</a></div>
    <div class="card">${data.length ? `<div class="scroll"><table class="stack"><thead><tr>
      <th>Rx</th><th>Patient</th><th>Medicines</th><th>Written</th><th>Status</th><th></th></tr></thead><tbody>
      ${data.map(r => `<tr class="click" data-id="${esc(r.id)}" tabindex="0">
        <td class="rx mono">${esc(r.rx_ref)}</td>
        <td>${esc(r.patients?.full_name)}<small class="mono">${esc(r.patients?.health_id)}</small></td>
        <td>${esc(r.prescription_items.map(i => `${i.medicines?.name} ${i.medicines?.strength}`).join(', '))}</td>
        <td>${esc(fdate(r.created_at))}<small>valid to ${esc(fdate(r.valid_until))}</small></td>
        <td>${badge(r.status)}</td>
        <td class="num">${r.status === 'issued' ? `<button class="btn sm d" data-cancel="${esc(r.id)}">Cancel</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : empty('You have not written any prescriptions yet')}</div>`;

  el.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', e => {
    if (e.target.closest('[data-cancel]')) return;
    rxDetail(data.find(r => r.id === tr.dataset.id), { canDispense: false });
  }));
  el.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => {
    const r = data.find(x => x.id === b.dataset.cancel);
    const body = modal('Cancel ' + r.rx_ref, `<p>The pharmacy will no longer be able to dispense this prescription. This cannot be undone.</p>
      <div class="field"><label for="why">Reason</label><input class="in" id="why" placeholder="e.g. dosage changed"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Keep it</button>
      <button class="btn d" id="yes">Cancel prescription</button></div>`);
    body.querySelector('#yes').addEventListener('click', async () => {
      const { error } = await sb.rpc('cancel_prescription', { p_rx: r.id, p_reason: body.querySelector('#why').value.trim() || null });
      if (error) return toast(errText(error), 'bad');
      closeModal(); toast(r.rx_ref + ' cancelled', 'ok'); myPrescriptions(el, ctx);
    });
  }));
}

export async function newPrescription(el) {
  el.innerHTML = loading();
  const [pts, meds] = await Promise.all([
    sb.from('patients').select('id, full_name, health_id, dob, sex, status').neq('status', 'blocked').order('full_name'),
    sb.from('medicines').select('id, name, strength, form, schedule').order('name'),
  ]);
  if (pts.error) throw pts.error;
  if (meds.error) throw meds.error;

  const st = { patient: null, rows: [{ medicine_id: '', qty: '', dosage: '', duration_days: '' }] };
  el.innerHTML = `<div class="head"><div><h1>New prescription</h1><p class="sub">The prescription gets a unique reference and can be dispensed once</p></div></div>
    <div class="cols">
      <form class="card pad" id="f" novalidate>
        <div class="field"><label for="ps">Patient</label>
          <input class="in" id="ps" list="pl" placeholder="Type a name or Health ID" autocomplete="off">
          <datalist id="pl">${pts.data.map(p => `<option value="${esc(p.health_id)} · ${esc(p.full_name)}">`).join('')}</datalist>
          <span class="hint" id="pinfo">Patient not listed? Register them on the Patients page first.</span></div>
        <h3 style="font-size:14px;margin:6px 0 10px">Medicines</h3>
        <div id="rows"></div>
        <button type="button" class="btn sm" id="add"><i class="ti ti-plus"></i>Add medicine</button>
        <div class="field" style="margin-top:16px"><label for="dx">Diagnosis</label><input class="in" id="dx"></div>
        <div class="field"><label for="nt">Notes for the pharmacist (optional)</label><textarea class="in" id="nt"></textarea></div>
        <div class="field" style="max-width:220px"><label for="vd">Valid for (days)</label><input class="in" id="vd" type="number" min="1" max="180" value="30"></div>
        <div class="err" id="fe" role="alert"></div>
        <button class="btn p" type="submit" id="sub"><i class="ti ti-file-check"></i>Issue prescription</button>
      </form>
      <div class="card pad"><h2 style="font-size:15px;margin:0 0 8px">How it works</h2>
        <p class="note">The prescription goes straight to the pharmacy queue. The pharmacist confirms each pack, and the prescription locks after it is dispensed, so it can't be used twice.</p>
        <p class="note">Medicines marked ${sched('H1')} are controlled: the pharmacy needs a second identity check (fingerprint or ID document) and can't dispense them offline.</p>
      </div>
    </div>`;

  const rowsEl = el.querySelector('#rows');
  const drawRows = () => {
    rowsEl.innerHTML = st.rows.map((r, i) => `<div class="medrow" data-i="${i}">
      <div class="field"><label>Medicine</label><select class="in" data-k="medicine_id">
        <option value="">Choose…</option>${meds.data.map(m => `<option value="${esc(m.id)}"${r.medicine_id === m.id ? ' selected' : ''}>${esc(m.name)} ${esc(m.strength)}${m.schedule ? ' (Sch. ' + esc(m.schedule) + ')' : ''}</option>`).join('')}
      </select></div>
      <div class="field"><label>Qty</label><input class="in" type="number" min="1" data-k="qty" value="${esc(r.qty)}"></div>
      <div class="field"><label>Dosage</label><input class="in" data-k="dosage" placeholder="1-0-1 after food" value="${esc(r.dosage)}"></div>
      <div class="field"><label>Days</label><input class="in" type="number" min="1" data-k="duration_days" value="${esc(r.duration_days)}"></div>
      <button type="button" class="btn sm" data-del aria-label="Remove medicine"${st.rows.length === 1 ? ' disabled' : ''}><i class="ti ti-trash"></i></button>
    </div>`).join('');
  };
  rowsEl.addEventListener('input', e => {
    const k = e.target.dataset.k, i = +e.target.closest('[data-i]')?.dataset.i;
    if (k) st.rows[i][k] = e.target.value;
  });
  rowsEl.addEventListener('click', e => {
    if (!e.target.closest('[data-del]')) return;
    st.rows.splice(+e.target.closest('[data-i]').dataset.i, 1); drawRows();
  });
  el.querySelector('#add').addEventListener('click', () => { st.rows.push({ medicine_id: '', qty: '', dosage: '', duration_days: '' }); drawRows(); });
  drawRows();

  const ps = el.querySelector('#ps');
  ps.addEventListener('input', () => {
    const hid = ps.value.split(' · ')[0].trim().toUpperCase();
    st.patient = pts.data.find(p => p.health_id === hid) || null;
    el.querySelector('#pinfo').textContent = st.patient
      ? `${st.patient.full_name}${st.patient.dob ? ', ' + age(st.patient.dob) + ' y' : ''}${st.patient.sex ? ', ' + st.patient.sex : ''}`
      : 'Patient not listed? Register them on the Patients page first.';
  });

  el.querySelector('#f').addEventListener('submit', async e => {
    e.preventDefault();
    const fe = el.querySelector('#fe');
    const items = st.rows.filter(r => r.medicine_id).map(r => ({
      medicine_id: r.medicine_id, qty: parseInt(r.qty, 10), dosage: r.dosage.trim() || null,
      duration_days: r.duration_days ? parseInt(r.duration_days, 10) : null,
    }));
    if (!st.patient) return (fe.textContent = 'Choose a patient from the list.');
    if (!items.length) return (fe.textContent = 'Add at least one medicine.');
    if (items.some(i => !(i.qty > 0))) return (fe.textContent = 'Every medicine needs a quantity.');
    if (new Set(items.map(i => i.medicine_id)).size !== items.length) return (fe.textContent = 'The same medicine is listed twice.');
    fe.textContent = '';
    const btn = el.querySelector('#sub'); btn.disabled = true;
    const { data, error } = await sb.rpc('create_prescription', {
      p_patient: st.patient.id, p_items: items, p_diagnosis: el.querySelector('#dx').value.trim() || null,
      p_notes: el.querySelector('#nt').value.trim() || null, p_valid_days: parseInt(el.querySelector('#vd').value, 10) || 30,
    });
    btn.disabled = false;
    if (error) return (fe.textContent = errText(error));
    const body = modal('Prescription issued', `<div class="result ok"><i class="ti ti-circle-check"></i><div>
      <h3 class="mono">${esc(data.rx_ref)}</h3><p>For ${esc(st.patient.full_name)} (${esc(st.patient.health_id)}), valid until ${esc(fdate(data.valid_until))}.</p></div></div>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><a class="btn" href="#my-rx" data-close>My prescriptions</a>
      <button class="btn p" id="another">Write another</button></div>`);
    body.querySelector('#another').addEventListener('click', () => { closeModal(); newPrescription(el); });
    body.querySelector('a').addEventListener('click', closeModal);
  });
}
