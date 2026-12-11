// Patients: list, register, details (caregivers, prescriptions).
import { sb, esc, fdate, fdatetime, badge, toast, errText, empty, loading, age, modal, closeModal } from '../lib.js';

export async function list(el, ctx) {
  el.innerHTML = loading();
  const { data, error } = await sb.from('patients').select('*').order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  const canEdit = ['admin', 'pharmacist'].includes(ctx.profile.role);
  el.innerHTML = `<div class="head"><div><h1>Patients</h1><p class="sub">Registered patients and their Health IDs</p></div>
      <button class="btn p" id="reg"><i class="ti ti-user-plus"></i>Register patient</button></div>
    <div class="card"><div class="ct"><h2>${esc(data.length)} patient${data.length === 1 ? '' : 's'}</h2>
      <input class="in" id="q" placeholder="Search name, Health ID or phone" style="max-width:320px" aria-label="Search patients"></div>
      <div id="list"></div></div>`;
  const draw = q => {
    const ql = (q || '').toLowerCase();
    const rows = data.filter(p => !ql || [p.full_name, p.health_id, p.phone].some(v => (v || '').toLowerCase().includes(ql)));
    el.querySelector('#list').innerHTML = rows.length ? `<div class="scroll"><table class="stack"><thead><tr>
      <th>Health ID</th><th>Name</th><th>Age / sex</th><th>Phone</th><th>Card</th><th>Status</th></tr></thead><tbody>
      ${rows.map(p => `<tr class="click" data-id="${esc(p.id)}" tabindex="0"><td class="mono">${esc(p.health_id)}</td><td>${esc(p.full_name)}</td>
        <td>${p.dob ? esc(age(p.dob)) + ' y' : '—'}${p.sex ? ' · ' + esc(p.sex) : ''}</td><td>${esc(p.phone || '—')}</td>
        <td>${p.card_uid ? `<span class="mono">${esc(p.card_uid)}</span>` : '<small>Not issued</small>'}</td><td>${badge(p.status)}</td></tr>`).join('')}
    </tbody></table></div>` : empty('No patients match');
    el.querySelectorAll('tr[data-id]').forEach(tr => {
      const open = () => detail(rows.find(p => p.id === tr.dataset.id), canEdit);
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
    });
  };
  el.querySelector('#q').addEventListener('input', e => draw(e.target.value.trim()));
  el.querySelector('#reg').addEventListener('click', () => register(() => list(el, ctx)));
  draw('');
}

function register(done) {
  const body = modal('Register patient', `<form id="rf" novalidate>
    <div class="field"><label for="n">Full name</label><input class="in" id="n" autocomplete="off"></div>
    <div class="grid2">
      <div class="field"><label for="d">Date of birth</label><input class="in" id="d" type="date"></div>
      <div class="field"><label for="s">Sex</label><select class="in" id="s"><option value="">—</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option></select></div>
      <div class="field"><label for="p">Phone</label><input class="in" id="p" type="tel"></div>
      <div class="field"><label for="e">Email (optional)</label><input class="in" id="e" type="email"><span class="hint">Lets the patient sign in and see their prescriptions.</span></div>
    </div>
    <p class="note">The patient gets a Health ID now. The card and fingerprint are added at the counter terminal, which makes the record active.</p>
    <div class="err" id="re" role="alert"></div>
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn p" id="go">Register</button></div>
  </form>`);
  const f = body.querySelector('#rf');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const name = f.querySelector('#n').value.trim(), re = f.querySelector('#re');
    if (name.length < 2) return (re.textContent = 'Enter the patient’s full name.');
    const email = f.querySelector('#e').value.trim();
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return (re.textContent = 'That email address looks wrong.');
    f.querySelector('#go').disabled = true;
    const { data, error } = await sb.rpc('register_patient', {
      p_full_name: name, p_dob: f.querySelector('#d').value || null, p_sex: f.querySelector('#s').value || null,
      p_phone: f.querySelector('#p').value.trim() || null, p_email: email || null,
    });
    f.querySelector('#go').disabled = false;
    if (error) return (re.textContent = errText(error));
    closeModal();
    toast(`${data.full_name} registered as ${data.health_id}`, 'ok');
    done();
  });
}

async function detail(p, canEdit) {
  const body = modal(p.full_name, loading(), { wide: true });
  const [rx, cg] = await Promise.all([
    sb.from('prescriptions').select('id, rx_ref, status, created_at, dispensed_at, profiles ( full_name ), prescription_items ( id )')
      .eq('patient_id', p.id).order('created_at', { ascending: false }),
    sb.from('caregivers').select('*').eq('patient_id', p.id).order('created_at'),
  ]);
  if (rx.error || cg.error) { body.innerHTML = `<p class="err">${esc(errText(rx.error || cg.error))}</p>`; return; }
  const drawBody = () => {
    body.innerHTML = `
      <dl class="kv">
        <dt>Health ID</dt><dd class="mono">${esc(p.health_id)}</dd>
        <dt>Status</dt><dd>${badge(p.status)}</dd>
        <dt>Born</dt><dd>${esc(fdate(p.dob))}${p.dob ? ` (${esc(age(p.dob))} y)` : ''}</dd>
        <dt>Phone</dt><dd>${esc(p.phone || '—')}</dd>
        <dt>Email</dt><dd>${esc(p.email || '—')}${p.user_id ? ' <span class="b ok">Can sign in</span>' : ''}</dd>
        <dt>Card</dt><dd>${p.card_uid ? `<span class="mono">${esc(p.card_uid)}</span> · issued ${esc(fdatetime(p.card_issued_at))}` : 'Not issued yet (done at the terminal)'}</dd>
        <dt>Fingerprint</dt><dd>${p.finger_id ? 'Enrolled (slot ' + esc(p.finger_id) + ')' : 'Not enrolled'}</dd>
      </dl>
      <h3 style="font-size:14px;margin:18px 0 8px">Caregivers allowed to collect</h3>
      ${cg.data.length ? `<div class="scroll"><table><tbody>${cg.data.map(c => `<tr><td><b>${esc(c.full_name)}</b><small>${esc(c.relation || '')}</small></td>
        <td>${esc(c.phone || '')}</td><td>${c.active ? '<span class="b ok">Allowed</span>' : '<span class="b refused">Removed</span>'}</td>
        <td class="num">${canEdit ? `<button class="btn sm" data-cg="${esc(c.id)}">${c.active ? 'Remove' : 'Allow again'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="note">None. A family member can only collect after being added here.</p>'}
      ${canEdit ? `<form class="row" id="cgf" style="margin-top:10px" novalidate>
        <div class="field" style="margin:0;flex:2 1 160px"><label for="cn">Name</label><input class="in" id="cn"></div>
        <div class="field" style="margin:0;flex:1 1 110px"><label for="cr">Relation</label><input class="in" id="cr" placeholder="Son"></div>
        <div class="field" style="margin:0;flex:1 1 130px"><label for="cp">Phone</label><input class="in" id="cp" type="tel"></div>
        <button class="btn">Add caregiver</button></form>` : ''}
      <h3 style="font-size:14px;margin:18px 0 8px">Prescriptions</h3>
      ${rx.data.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Rx</th><th>Doctor</th><th>Written</th><th>Status</th></tr></thead><tbody>
        ${rx.data.map(r => `<tr><td class="rx mono">${esc(r.rx_ref)}</td><td>${esc(r.profiles?.full_name)}</td><td>${esc(fdate(r.created_at))}</td>
        <td>${badge(r.status)}${r.dispensed_at ? `<small>${esc(fdatetime(r.dispensed_at))}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">None yet.</p>'}`;
    body.querySelectorAll('[data-cg]').forEach(b => b.addEventListener('click', async () => {
      const c = cg.data.find(x => x.id === b.dataset.cg);
      const { error } = await sb.from('caregivers').update({ active: !c.active }).eq('id', c.id);
      if (error) return toast(errText(error), 'bad');
      c.active = !c.active; drawBody();
    }));
    body.querySelector('#cgf')?.addEventListener('submit', async e => {
      e.preventDefault();
      const name = body.querySelector('#cn').value.trim();
      if (name.length < 2) return toast('Enter the caregiver’s name', 'bad');
      const { data, error } = await sb.from('caregivers').insert({ patient_id: p.id, full_name: name,
        relation: body.querySelector('#cr').value.trim() || null, phone: body.querySelector('#cp').value.trim() || null }).select().single();
      if (error) return toast(errText(error), 'bad');
      cg.data.push(data); toast(name + ' can now collect for ' + p.full_name, 'ok'); drawBody();
    });
  };
  drawBody();
}
