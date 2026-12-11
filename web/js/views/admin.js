// Admin: users, roles and pharmacy assignment.
import { sb, esc, fdate, toast, errText, empty, loading, modal, closeModal, ROLE_LABEL } from '../lib.js';

export async function users(el, ctx) {
  el.innerHTML = loading();
  const [us, ph] = await Promise.all([
    sb.from('profiles').select('*').order('created_at', { ascending: false }),
    sb.from('pharmacies').select('id, name').order('name'),
  ]);
  if (us.error) throw us.error;
  if (ph.error) throw ph.error;
  const phName = id => ph.data.find(p => p.id === id)?.name || '—';

  el.innerHTML = `<div class="head"><div><h1>Users & roles</h1><p class="sub">Who can do what. New people get the Patient role until you change it.</p></div></div>
    <div class="card pad" style="margin-bottom:16px"><b>Adding a person</b>
      <p class="note" style="margin:4px 0 0">In Supabase, open Authentication → Users → Add user → Create new user, enter their email and a password, and tick
      “Auto Confirm User”. They appear here after that. Then set their role below and share the password with them.</p></div>
    <div class="card">${us.data.length ? `<div class="scroll"><table class="stack"><thead><tr>
      <th>Name</th><th>Email</th><th>Role</th><th>Pharmacy</th><th>Licence no.</th><th>Since</th><th></th></tr></thead><tbody>
      ${us.data.map(u => `<tr><td>${esc(u.full_name || '(not set yet)')}</td><td>${esc(u.email)}</td>
        <td><span class="b ${u.role === 'patient' ? 'info' : 'ok'}">${esc(ROLE_LABEL[u.role])}</span></td>
        <td>${esc(phName(u.pharmacy_id))}</td><td>${esc(u.registration_no || '—')}</td><td>${esc(fdate(u.created_at))}</td>
        <td class="num"><button class="btn sm" data-id="${esc(u.id)}"${u.id === ctx.profile.id ? ' title="You can edit your own name, not your role"' : ''}>Edit</button></td></tr>`).join('')}
    </tbody></table></div>` : empty('No users yet')}</div>`;

  el.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => {
    const u = us.data.find(x => x.id === b.dataset.id);
    const self = u.id === ctx.profile.id;
    const body = modal('Edit ' + (u.full_name || u.email), `<form id="uf" novalidate>
      <div class="field"><label for="un">Full name</label><input class="in" id="un" value="${esc(u.full_name)}"></div>
      <div class="grid2">
        <div class="field"><label for="ur">Role</label><select class="in" id="ur"${self ? ' disabled' : ''}>
          ${Object.keys(ROLE_LABEL).map(r => `<option value="${r}"${u.role === r ? ' selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>
          ${self ? '<span class="hint">Another admin must change your role.</span>' : ''}</div>
        <div class="field"><label for="up">Pharmacy</label><select class="in" id="up">
          <option value="">—</option>${ph.data.map(p => `<option value="${esc(p.id)}"${u.pharmacy_id === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
          <span class="hint">Pharmacists must have one to dispense.</span></div>
        <div class="field"><label for="ul">Licence / registration no.</label><input class="in" id="ul" value="${esc(u.registration_no || '')}"></div>
        <div class="field"><label for="uph">Phone</label><input class="in" id="uph" type="tel" value="${esc(u.phone || '')}"></div>
      </div>
      <div class="err" id="ue" role="alert"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn p">Save</button></div>
    </form>`);
    body.querySelector('#uf').addEventListener('submit', async e => {
      e.preventDefault();
      const patch = {
        full_name: body.querySelector('#un').value.trim(),
        pharmacy_id: body.querySelector('#up').value || null,
        registration_no: body.querySelector('#ul').value.trim() || null,
        phone: body.querySelector('#uph').value.trim() || null,
      };
      if (!self) patch.role = body.querySelector('#ur').value;
      const { error } = await sb.from('profiles').update(patch).eq('id', u.id);
      if (error) return (body.querySelector('#ue').textContent = errText(error));
      closeModal(); toast('Saved', 'ok'); users(el, ctx);
    });
  }));
}
