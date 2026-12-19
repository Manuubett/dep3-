/* Meetings: a private check-in link and QR code for each meeting, and a public check-in page. */
import { sb, run, rpc } from '../supabase.js';
import { navigate, render } from '../router.js';
import { h, card, field, pageHeader, fmtDate, fmtDateTime, toast, withBusy, confirmDialog, openModal, emptyState, select, tableOf, spinner, badge } from '../ui.js';
import { callout } from '../widgets.js';
import { allWardsInScope, singleScopeRoot, normalizePhone } from './sms.js';

const checkInUrl = (code) => `${location.origin}${location.pathname}#/checkin/${code}`;

/* ---- QR code (small library, loaded only when needed) ---- */
let qrReady;
const loadQR = () => (qrReady ||= new Promise((resolve, reject) => {
  if (window.qrcode) return resolve(window.qrcode);
  const s = document.createElement('script'); s.src = new URL('../vendor/qrcode.js', import.meta.url).href;
  s.onload = () => resolve(window.qrcode); s.onerror = () => { qrReady = null; reject(new Error('Could not load the QR code tool.')); };
  document.head.append(s);
}));
async function qrSvg(text) { const q = (await loadQR())(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ scalable: true, margin: 2 }); }

/* ================================================================== staff: list */
export async function meetingsPage() {
  const { data } = await run(sb.from('v_meetings').select('*').order('meeting_date', { ascending: false }).order('created_at', { ascending: false }).limit(200));
  const add = h('button', { class: 'btn primary', type: 'button', onclick: newMeetingDialog }, 'New meeting');
  return h('div', pageHeader('Meetings', 'Give each meeting a check-in code. People scan it, and everyone who checks in lands in the meeting’s group, ready for a thank-you SMS.', add),
    data.length
      ? card(null, tableOf(['Meeting', 'Ward', 'Date', 'Checked in', 'Check-in'], data.map((m) => ({
        cells: [h('b', m.name), m.ward_name, fmtDate(m.meeting_date), String(m.check_in_count), badge(m.status === 'open' ? 'open' : 'closed')],
        id: m.id })), { onRowClick: (r) => navigate('/meetings/' + r.id) }))
      : emptyState('No meetings yet', 'Create one before the meeting starts, then show its QR code at the door.', add));
}

async function newMeetingDialog() {
  const wards = await allWardsInScope();
  if (!wards.length) { toast('Your role has no ward to hold a meeting in. Ask a ward or higher administrator.', 'error'); return; }
  const name = h('input', { required: true, maxlength: 40, placeholder: 'e.g. Kyeni South rally', autocomplete: 'off' });
  const root = wards.length > 1 ? await singleScopeRoot() : null;   // "All wards" only makes sense when there is more than one ward to mix
  const opts = wards.map((w) => ({ value: w.id, label: w.name }));
  const ward = select(wards.length > 1 ? [{ value: '', label: 'Choose a ward' }, ...(root ? [{ value: 'all', label: 'All wards (people from mixed wards)' }] : []), ...opts] : opts, wards.length > 1 ? '' : wards[0].id, { 'aria-label': 'Ward' });
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const date = h('input', { type: 'date', value: iso, required: true });
  const ok = h('button', { class: 'btn primary', type: 'button' }, 'Create meeting');
  const dlg = openModal({ title: 'New meeting', body: [field('Meeting name', name), field('Ward', ward), field('Date', date), h('p', { class: 'hint' }, 'A contact group with the same name and date is created for it automatically. Choose “All wards” when people from different wards will come; they pick their ward when they check in.')],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    if (!name.value.trim()) throw new Error('Give the meeting a name.');
    if (!ward.value) throw new Error('Choose the ward.');
    const r = await rpc('create_meeting', ward.value === 'all' ? { p_name: name.value, p_ward: null, p_date: date.value, p_scope: root.id } : { p_name: name.value, p_ward: ward.value, p_date: date.value });
    const row = Array.isArray(r) ? r[0] : r; dlg.close(); toast('Meeting created.', 'success'); navigate('/meetings/' + row.out_id);
  });
}

/* ================================================================== staff: one meeting */
export async function meetingPage({ params }) {
  const { data: m } = await run(sb.from('v_meetings').select('*').eq('id', params.id).maybeSingle());
  if (!m) return emptyState('Meeting not found', 'It may belong to another area.', h('a', { class: 'btn', href: '#/meetings' }, 'All meetings'));
  const url = checkInUrl(m.code); const open = m.status === 'open';

  const count = h('div', { class: 'big-number' }, String(m.check_in_count)); const countLabel = h('div', { class: 'muted' }, m.check_in_count === 1 ? 'person checked in' : 'people checked in');
  const list = h('div', spinner());
  async function loadAttendees() {
    const { data } = await run(sb.from('meeting_check_ins').select('checked_in_at, entered_by, id_number, contacts(full_name, phone, polling_station)').eq('meeting_id', m.id).order('checked_in_at', { ascending: false }).limit(300));
    const { count: n } = await run(sb.from('meeting_check_ins').select('id', { count: 'exact', head: true }).eq('meeting_id', m.id));
    count.textContent = String(n || 0); countLabel.textContent = n === 1 ? 'person checked in' : 'people checked in';
    list.replaceChildren(data.length ? tableOf(['Name', 'Phone', 'ID number', 'Polling station', 'Time', 'How'], data.map((c) => ({ cells: [h('b', c.contacts?.full_name || '—'), c.contacts?.phone || '', c.id_number || '—', c.contacts?.polling_station || '—', fmtDateTime(c.checked_in_at), c.entered_by ? 'Entered by staff (visitor book)' : 'Scanned the code'] })))
      : h('p', { class: 'muted' }, 'Nobody has checked in yet.'));
  }
  await loadAttendees();
  const timer = setInterval(() => { if (!document.body.contains(count)) { clearInterval(timer); return; } loadAttendees().catch(() => {}); }, 10000);

  const qrBox = h('div', { class: 'qr-box', 'aria-label': 'QR code for check-in' }, spinner());
  qrSvg(url).then((svg) => { qrBox.innerHTML = svg; }).catch((e) => qrBox.replaceChildren(callout('warn', e.message)));
  const link = h('input', { readonly: true, value: url, onfocus: (e) => e.target.select(), 'aria-label': 'Check-in link' });

  // The poster shows the QR code and a short notice, but never the web address.
  const poster = (print) => {
    const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to open the poster, or take a screenshot of the code.', 'error'); return; }
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    w.document.write(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Check in</title>
<style>@page{size:A4;margin:10mm}body{font-family:system-ui,sans-serif;text-align:center;margin:0;padding:18px;color:#111}h1{font-size:38px;margin:0 0 4px}.sub{font-size:20px;margin:0 0 14px;color:#333}.qr{width:min(70vw,60vh,420px);margin:0 auto}.scan{font-size:32px;margin:14px 0 10px}.note{max-width:720px;margin:0 auto;border:2px solid #0b3a2b;border-radius:14px;padding:12px 18px;text-align:left;font-size:18px;line-height:1.4}.note p{margin:0 0 8px}.note p:last-child{margin:0}.sw{color:#333}</style>
<h1>${esc(m.name)}</h1><p class="sub">${esc(m.ward_name)} · ${esc(fmtDate(m.meeting_date))}</p>
<div class="qr">${qrBox.innerHTML}</div><p class="scan"><b>Scan to check in / Changanua ili kujisajili</b></p>
<div class="note"><p><b>We are testing our new party system.</b> If you are willing, scan the code with your phone camera and fill in the short form. Thank you for helping us test it.</p>
<p><b>Airtel line recommended</b> if you have one. If not, a Safaricom line will also work.</p>
<p class="sw"><b>Tunajaribu mfumo wetu mpya wa chama.</b> Ukipenda, changanua msimbo huu kwa kamera ya simu yako na ujaze fomu fupi. Asante kwa kutusaidia kuujaribu.</p>
<p class="sw"><b>Laini ya Airtel inapendekezwa</b> ukiwa nayo. Kama huna, laini ya Safaricom pia inafaa.</p></div>`);
    w.document.close(); if (print) setTimeout(() => w.print(), 500);
  };

  const toggle = h('button', { class: 'btn', type: 'button' }, open ? 'Close check-in' : 'Reopen check-in');
  toggle.onclick = () => withBusy(toggle, async () => {
    if (open && !(await confirmDialog({ title: 'Close check-in?', message: 'The QR code will stop accepting people. You can reopen it later.', confirmText: 'Close check-in' }))) return;
    await rpc('set_meeting_status', { p_meeting: m.id, p_open: !open }); toast(open ? 'Check-in closed.' : 'Check-in reopened.', 'success'); render();
  });
  const thanks = h('button', { class: 'btn primary', type: 'button', onclick: () => navigate(`/sms/new?group=${encodeURIComponent(m.group_key)}&name=${encodeURIComponent('Thank you - ' + m.name)}`) }, 'Send thank-you SMS');
  const manual = h('button', { class: 'btn', type: 'button', disabled: !open, onclick: () => staffCheckInDialog(m, loadAttendees) }, 'Check someone in');
  const bookIn = h('button', { class: 'btn', type: 'button', disabled: !open, onclick: () => visitorBookDialog(m, loadAttendees) }, 'Enter from visitor book');
  const bookPrint = () => printVisitorBook(m);

  return h('div', h('p', { class: 'crumbs' }, h('a', { href: '#/meetings' }, 'Meetings')),
    pageHeader(m.name, `${m.ward_name} · ${fmtDate(m.meeting_date)}`, h('div', { class: 'actions' }, manual, bookIn, toggle, thanks)),
    !open ? callout('warn', 'Check-in is closed. Nobody new can check in with the code.') : null,
    h('div', { class: 'grid-2' },
      card('Check-in code', h('div', { class: 'qr-wrap' }, qrBox), field('Link', link, 'Anyone with this link or code can check in while it is open.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn small', type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(url); e.target.textContent = 'Copied'; } catch { link.select(); } } }, 'Copy link'), h('button', { class: 'btn small', type: 'button', onclick: () => poster(false) }, 'Show on screen'), h('button', { class: 'btn small', type: 'button', onclick: () => poster(true) }, 'Print poster'), h('button', { class: 'btn small', type: 'button', onclick: bookPrint }, 'Print visitor book'))),
      card('Who is here', count, countLabel, h('p', { class: 'hint' }, `Everyone who checks in joins the group “${m.group_name || m.group_key}”. When the meeting ends, use Send thank-you SMS.`))),
    card('Checked in', list));
}

const CONSENT_LINE = 'By writing my name and phone number I agree that the Devolution Empowerment Party may send me SMS messages, including about this meeting. I can ask to stop at any time.';

/* A printable visitor book: people who cannot scan write their details here; the Secretary types them in afterwards. */
function printVisitorBook(m) {
  const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to print the visitor book.', 'error'); return; }
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const allWards = m.ward_name === 'All wards';
  const rows = Array.from({ length: 22 }, (_, i) => `<tr><td>${i + 1}</td><td></td><td></td><td></td><td></td>${allWards ? '<td></td>' : ''}</tr>`).join('');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Visitor book</title><style>body{font-family:system-ui,sans-serif;margin:24px}h1{font-size:24px;margin:0}p{margin:4px 0 12px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #333;padding:0 8px;height:32px;text-align:left;font-size:13px}th{background:#eee;height:auto;padding:6px 8px}td:first-child{width:28px;text-align:center}.c{font-size:12px;border:1px solid #333;padding:8px;margin-bottom:12px}</style><body><h1>${esc(m.name)} · visitor book</h1><p>${allWards ? '' : esc(m.ward_name) + ' · '}${esc(fmtDate(m.meeting_date))}</p><div class="c"><b>Please read:</b> ${esc(CONSENT_LINE)}</div><table><tr><th>#</th><th>Full name</th><th>Phone number</th><th>ID number</th><th>Polling station</th>${allWards ? '<th>Ward</th>' : ''}</tr>${rows}</table></body>`);
  w.document.close(); setTimeout(() => w.print(), 400);
}

/* Type in the pages of the visitor book (several people at once). */
async function visitorBookDialog(m, after) {
  let wards = [];
  if (!m.ward_id) { try { wards = (await rpc('meeting_public_wards', { p_code: m.code })) || []; } catch { /* ward stays optional */ } }
  const rows = []; const body = h('tbody');
  const addRow = () => {
    const name = h('input', { autocomplete: 'off', placeholder: 'Full name', 'aria-label': 'Full name' }); const phone = h('input', { type: 'tel', placeholder: '0712 345 678', 'aria-label': 'Phone number' });
    const ward = wards.length ? select([{ value: '', label: 'Ward' }, ...wards.map((x) => ({ value: x.out_id, label: x.out_name }))], '', { 'aria-label': 'Ward' }) : null;
    const idn = h('input', { inputmode: 'numeric', placeholder: 'ID number', 'aria-label': 'ID number' }); const ps = h('input', { placeholder: 'Polling station', 'aria-label': 'Polling station' });
    const note = h('td', { class: 'muted' }); const tr = h('tr', h('td', name), h('td', phone), h('td', idn), h('td', ps), ...(ward ? [h('td', ward)] : []), note);
    rows.push({ name, phone, idn, ps, ward, note, tr }); body.append(tr);
  };
  for (let i = 0; i < 8; i++) addRow();
  const consent = h('input', { type: 'checkbox' });
  const ok = h('button', { class: 'btn primary', type: 'button' }, 'Check them in');
  const more = h('button', { class: 'btn small', type: 'button', onclick: () => { for (let i = 0; i < 5; i++) addRow(); } }, 'Add 5 more rows');
  const dlg = openModal({ title: 'Enter from visitor book', body: [
    h('p', { class: 'hint' }, 'Type the people who wrote their details in the visitor book. Leave unused rows empty.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', h('tr', h('th', 'Name'), h('th', 'Phone'), h('th', 'ID number'), h('th', 'Polling station'), ...(wards.length ? [h('th', 'Ward')] : []), h('th', ''))), body)), more,
    h('label', { class: 'check' }, consent, h('span', ' Everyone listed signed the visitor book, which carries the line agreeing to receive SMS from DEP.'))],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    const todo = rows.filter((r) => r.name.value.trim() || r.phone.value.trim());
    if (!todo.length) throw new Error('Type at least one person.');
    if (!consent.checked) throw new Error('Tick the box to confirm they signed the visitor book.');
    let done = 0, failed = 0;
    for (const r of todo) {
      try {
        if (!normalizePhone(r.phone.value)) throw new Error('Check the phone number');
        await rpc('meeting_check_in', { p_code: m.code, p_name: r.name.value, p_phone: r.phone.value, p_consent: true, p_by_staff: true, p_ward: r.ward && r.ward.value ? r.ward.value : null, p_id_number: r.idn.value, p_polling_station: r.ps.value });
        r.tr.remove(); rows.splice(rows.indexOf(r), 1); done++;
      } catch (ex) { r.note.textContent = ex.message; r.note.style.color = 'var(--danger, #b3261e)'; failed++; }
    }
    after();
    if (!failed) { toast(`${done} ${done === 1 ? 'person' : 'people'} checked in.`, 'success'); dlg.close(); }
    else { toast(`${done} checked in. ${failed} need fixing: see the notes beside them.`, 'error'); }
  });
}

function staffCheckInDialog(m, after) {
  const name = h('input', { required: true, autocomplete: 'off', placeholder: 'Full name' }); const phone = h('input', { type: 'tel', required: true, placeholder: '0712 345 678' });
  const consent = h('input', { type: 'checkbox' });
  const idn = h('input', { inputmode: 'numeric', autocomplete: 'off', placeholder: 'Optional' }); const ps = h('input', { autocomplete: 'off', placeholder: 'Optional, e.g. Kyeni Primary School' });
  const wardSel = m.ward_id ? null : select([{ value: '', label: 'Not given' }], '', { 'aria-label': 'Ward' });
  if (wardSel) rpc('meeting_public_wards', { p_code: m.code }).then((ws) => (ws || []).forEach((w) => wardSel.append(h('option', { value: w.out_id }, w.out_name)))).catch(() => {});
  const ok = h('button', { class: 'btn primary', type: 'button' }, 'Check in');
  const dlg = openModal({ title: 'Check someone in', body: [field('Full name', name), field('Phone number', phone, 'Kenyan mobile, e.g. 0712 345 678'), field('ID number', idn), field('Polling station', ps), ...(wardSel ? [field('Their ward', wardSel)] : []),
    h('label', { class: 'check' }, consent, h('span', ' They agreed to receive SMS from DEP (ask them before you tick this).'))],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    if (!name.value.trim()) throw new Error('Enter the person’s name.');
    if (!normalizePhone(phone.value)) throw new Error('Enter a valid Kenyan phone number, such as 0712 345 678.');
    if (!consent.checked) throw new Error('Tick the box once they have agreed to receive messages.');
    await rpc('meeting_check_in', { p_code: m.code, p_name: name.value, p_phone: phone.value, p_consent: true, p_by_staff: true, p_ward: wardSel && wardSel.value ? wardSel.value : null, p_id_number: idn.value, p_polling_station: ps.value });
    toast(`${name.value.trim()} checked in.`, 'success'); name.value = ''; phone.value = ''; idn.value = ''; ps.value = ''; consent.checked = false; name.focus(); after();
  });
}

/* ================================================================== public: check-in form */
export async function checkInPage({ params }) {
  let info = null;
  try { const r = await rpc('meeting_public_info', { p_code: params.code }); info = Array.isArray(r) ? r[0] : r; } catch { /* shown below */ }
  const wrap = (...kids) => h('div', { class: 'auth-card checkin' }, ...kids);
  if (!info) return wrap(h('h1', 'Check-in link not found'), h('p', 'This link is not valid. Ask the organiser for the code at the meeting.'));
  if (!info.out_open) return wrap(h('h1', info.out_name), h('p', 'Check-in for this meeting is closed. Thank you for coming.'));

  const name = h('input', { required: true, autocomplete: 'name', maxlength: 80 }); const phone = h('input', { type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', placeholder: '0712 345 678' });
  const consent = h('input', { type: 'checkbox' });
  let wardList = []; if (info.out_ward === 'All wards') { try { wardList = (await rpc('meeting_public_wards', { p_code: params.code })) || []; } catch { /* the ward is optional */ } }
  const wardSel = wardList.length ? select([{ value: '', label: 'Choose your ward' }, ...wardList.map((w) => ({ value: w.out_id, label: w.out_name }))], '', { 'aria-label': 'Your ward' }) : null;
  const idn = h('input', { inputmode: 'numeric', autocomplete: 'off' }); const ps = h('input', { autocomplete: 'off', maxlength: 80 });
  const err = h('div', { role: 'alert' });
  const go = h('button', { class: 'btn primary block', type: 'submit' }, 'Check me in');
  const form = h('form', { novalidate: true },
    field('Your full name', name), field('Your phone number', phone, 'The number you use on SMS, e.g. 0712 345 678'), ...(wardSel ? [field('Your ward', wardSel, 'Optional')] : []), field('Polling station', ps, 'Optional, where you vote'), field('ID number', idn, 'Optional. Used only to confirm who attended.'),
    h('label', { class: 'check' }, consent, h('span', ' I agree that the Devolution Empowerment Party may send me SMS messages, including about this meeting. I can ask to stop at any time.')),
    err, go);
  const card1 = wrap(h('h1', info.out_name), h('p', { class: 'muted' }, `${info.out_ward === 'All wards' ? '' : info.out_ward + ' · '}${fmtDate(info.out_date)}`), h('p', 'Check in so we can say thank you after the meeting.'), form);
  form.addEventListener('submit', (e) => { e.preventDefault(); withBusy(go, async () => {
    err.replaceChildren();
    try {
      if (!name.value.trim()) throw new Error('Enter your name.');
      if (!normalizePhone(phone.value)) throw new Error('Enter a valid Kenyan phone number, such as 0712 345 678.');
      if (!consent.checked) throw new Error('Tick the box to agree to receive messages.');
      await rpc('meeting_check_in', { p_code: params.code, p_name: name.value, p_phone: phone.value, p_consent: true, p_by_staff: false, p_ward: wardSel && wardSel.value ? wardSel.value : null, p_id_number: idn.value, p_polling_station: ps.value });
    } catch (ex) { err.replaceChildren(callout('warn', ex.message)); return; }
    const again = h('button', { class: 'btn', type: 'button', onclick: () => render() }, 'Check in another person');
    card1.replaceChildren(h('h1', 'You are checked in'), h('p', `Thank you, ${name.value.trim().split(/\s+/)[0]}. Welcome to ${info.out_name}.`), again);
  }); });
  return card1;
}
