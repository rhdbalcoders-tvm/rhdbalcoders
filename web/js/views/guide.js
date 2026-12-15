// "How it works": the end-to-end flow, and what each role does, with links to the right pages.
import { esc } from '../lib.js';

const FLOW = [
  { who: 'Admin', icon: 'ti-user-cog', title: 'Set up the people',
    text: 'Create logins for the doctor and the pharmacist, then give each one their role. Pharmacists also need a pharmacy.',
    link: ['users', 'Users & roles'], roles: ['admin'] },
  { who: 'Pharmacy desk', icon: 'ti-user-plus', title: 'Register the patient',
    text: 'Enter the patient’s name, date of birth and phone. They get a Health ID straight away (for example HID-26-100001). The card and fingerprint are added later at the counter terminal.',
    link: ['patients', 'Patients'], roles: ['admin', 'pharmacist', 'doctor'] },
  { who: 'Doctor', icon: 'ti-file-plus', title: 'Write the prescription',
    text: 'Pick the patient, add the medicines with quantity and dosage, and issue it. It gets a unique reference (for example RX-26-10001) and appears in the pharmacy queue.',
    link: ['new-rx', 'New prescription'], roles: ['doctor'] },
  { who: 'Pharmacist', icon: 'ti-shield-check', title: 'Verify and dispense',
    text: 'Look up the patient by Health ID or Rx reference. Tick each pack after checking its name, strength and quantity, choose who is collecting, then press Dispense.',
    link: ['dispense', 'Verify & dispense'], roles: ['admin', 'pharmacist'] },
  { who: 'System', icon: 'ti-lock', title: 'The prescription locks',
    text: 'Once dispensed it can never be used again. Any second attempt, at any counter, is refused with the date it was dispensed, and the attempt is logged.',
    link: ['history', 'Dispensing history'], roles: ['admin', 'pharmacist'] },
];

const RULES = [
  ['ti-alert-triangle', 'Controlled medicines', 'Medicines marked Sch. H1 need a second identity check (photo ID now, fingerprint at the terminal) and are never dispensed offline.'],
  ['ti-users', 'Family members', 'A son, daughter or carer can collect only if the pharmacy has added them as a caregiver on the patient’s record. The dispense records who collected.'],
  ['ti-calendar-x', 'Expiry', 'A prescription is valid for the days the doctor set (30 by default). After that it shows as Expired and can’t be dispensed.'],
  ['ti-ban', 'Cancelling', 'A doctor can cancel a prescription that hasn’t been dispensed yet, for example if the dosage changes.'],
];

const TRY = [
  ['Sign in as the doctor', 'Open New prescription, choose HID-26-100001 · Lakshmi Rao, add Metformin 500 mg, qty 30, and issue it.'],
  ['Sign in as the pharmacist', 'Open Verify & dispense, type HID-26-100001, tick the pack, press Dispense. You get a green “Dispensed” and a token.'],
  ['Try to cheat', 'Type the same RX reference again. It shows “already dispensed” in red with the date: the lock works.'],
  ['Try a controlled medicine', 'As the doctor, prescribe Tramadol 50 mg. As the pharmacist, Dispense stays disabled until you choose “Card + photo ID document checked”.'],
];

export async function guide(el, ctx) {
  const role = ctx.profile.role;
  el.innerHTML = `<div class="head"><div><h1>How it works</h1>
      <p class="sub">From prescription to pharmacy counter, in five steps</p></div></div>

    <div class="flow">${FLOW.map((s, i) => `<div class="fstep${s.roles.includes(role) ? ' mine' : ''}">
      <div class="fnum">${i + 1}</div>
      <div class="fbody"><div class="fwho"><i class="ti ${s.icon}"></i>${esc(s.who)}</div>
        <h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>
        ${s.roles.includes(role) ? `<a class="btn sm p" href="#${s.link[0]}">Open ${esc(s.link[1])}<i class="ti ti-arrow-right"></i></a>` : ''}</div>
    </div>`).join('')}</div>

    <div class="cols" style="margin-top:18px">
      <div class="card"><div class="ct"><h2>Try it in five minutes</h2></div><div class="pad">
        <ol class="try">${TRY.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol>
        <p class="note" style="margin:10px 0 0">The three sample patients are HID-26-100001 Lakshmi Rao (with a caregiver, Ravi), HID-26-100002 Arjun Shetty and HID-26-100003 Meena Kumar.</p>
      </div></div>
      <div class="card"><div class="ct"><h2>Rules the system enforces</h2></div><div class="pad">
        ${RULES.map(([ic, t, d]) => `<div class="rule"><i class="ti ${ic}"></i><div><b>${esc(t)}</b><p>${esc(d)}</p></div></div>`).join('')}
      </div></div>
    </div>`;
}
