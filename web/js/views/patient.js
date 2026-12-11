// Patient views: own Health ID card and own prescriptions.
import { sb, esc, fdate, fdatetime, badge, sched, empty, loading } from '../lib.js';

async function myRecord(ctx) {
  const { data, error } = await sb.from('patients').select('*').eq('user_id', ctx.profile.id).maybeSingle();
  if (error) throw error;
  return data;
}

const notLinked = `<div class="card">${empty('Your login is not linked to a patient record yet. Ask the pharmacy to register you with this email address.', 'ti-link-off')}</div>`;

export async function card(el, ctx) {
  el.innerHTML = loading();
  const p = await myRecord(ctx);
  el.innerHTML = `<div class="head"><div><h1>My health card</h1><p class="sub">Show this, or your card, at the pharmacy counter</p></div></div>
    ${p ? `<div class="hid"><small>Health ID</small><div class="mono">${esc(p.health_id)}</div>
      <div style="margin-top:18px;font-size:18px;font-weight:600">${esc(p.full_name)}</div>
      <small>${p.dob ? 'Born ' + esc(fdate(p.dob)) : ''}</small>
      <div style="margin-top:14px">${p.card_uid ? '<small>Card issued ' + esc(fdate(p.card_issued_at)) + '</small>' : '<small>Card not issued yet: collect it at the pharmacy</small>'}</div></div>` : notLinked}`;
}

export async function prescriptions(el, ctx) {
  el.innerHTML = loading();
  const p = await myRecord(ctx);
  if (!p) { el.innerHTML = `<div class="head"><div><h1>My prescriptions</h1></div></div>${notLinked}`; return; }
  const { data, error } = await sb.from('prescriptions')
    .select('id, rx_ref, status, created_at, valid_until, dispensed_at, diagnosis, profiles ( full_name ), prescription_items ( id, qty, dosage, duration_days, medicines ( name, strength, schedule ) )')
    .eq('patient_id', p.id).order('created_at', { ascending: false });
  if (error) throw error;
  el.innerHTML = `<div class="head"><div><h1>My prescriptions</h1><p class="sub">${esc(p.full_name)} · <span class="mono">${esc(p.health_id)}</span></p></div></div>
    ${data.length ? data.map(r => `<div class="card" style="margin-bottom:14px"><div class="ct">
      <h2><span class="mono">${esc(r.rx_ref)}</span> · ${esc(r.profiles?.full_name)}</h2>${badge(r.status)}</div>
      <div class="pad"><p class="note" style="margin:0 0 10px">Written ${esc(fdate(r.created_at))}${r.status === 'issued' ? ' · valid until ' + esc(fdate(r.valid_until)) : ''}${r.dispensed_at ? ' · collected ' + esc(fdatetime(r.dispensed_at)) : ''}</p>
      ${r.prescription_items.map(i => `<div style="padding:6px 0;border-top:1px solid var(--line)"><b>${esc(i.medicines?.name)} ${esc(i.medicines?.strength)}</b> ${sched(i.medicines?.schedule)}
        <div class="note">${esc(i.dosage || '')}${i.duration_days ? ' · ' + esc(i.duration_days) + ' days' : ''} · qty ${esc(i.qty)}</div></div>`).join('')}
      </div></div>`).join('') : `<div class="card">${empty('No prescriptions yet')}</div>`}`;
}
