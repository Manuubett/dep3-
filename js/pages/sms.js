import { sb, run, rpc } from '../supabase.js';
import { state, isNational } from '../state.js';
import { navigate, render } from '../router.js';
import { getNational, loadChildren, childType, typeLabel } from '../units.js';
import { h, card, field, pageHeader, fmtDate, fmtDateTime, toast, withBusy, confirmDialog, openModal, emptyState, select, tableOf, spinner, errorPanel, debounce } from '../ui.js';
import { listView } from './admin.js';
import { callout } from '../widgets.js';

const CONSENT = { unknown: 'Not asked', opted_in: 'Agreed', opted_out: 'Opted out' };
const consentBadge = (s) => h('span', { class: 'badge b-' + s }, CONSENT[s] || s);
const smsBadge = (s) => h('span', { class: 'badge b-' + s }, { queued: 'Queued', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', failed: 'Failed' }[s] || s);
const showPhone = (p) => (/^\+254\d{9}$/.test(p) ? '0' + p.slice(4, 7) + ' ' + p.slice(7, 10) + ' ' + p.slice(10) : p);

/** Same rules as the SQL function normalize_ke_phone(). */
export function normalizePhone(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (/^254[17]\d{8}$/.test(d)) return '+' + d;
  if (/^0[17]\d{8}$/.test(d)) return '+254' + d.slice(1);
  if (/^[17]\d{8}$/.test(d)) return '+254' + d;
  return null;
}

/* ---- the areas this administrator can message ---- */
async function scopeRoots() {
  if (isNational()) return [await getNational()];
  const map = new Map();
  state.roles.forEach((r) => { if (r.organizational_units) map.set(r.organizational_units.id, r.organizational_units); });
  return [...map.values()];
}
async function wardsUnder(unit) {
  if (unit.unit_type === 'ward') return [unit];
  if (!['national', 'county', 'constituency'].includes(unit.unit_type)) return [];
  const out = [];
  for (const k of await loadChildren(unit.id, { activeOnly: false })) out.push(...(await wardsUnder(k)));
  return out;
}
async function allWardsInScope() {
  const seen = new Map();
  for (const r of await scopeRoots()) for (const w of await wardsUnder(r)) seen.set(w.id, w);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ================================================================== contacts */
export async function contactsPage() {
  const wards = await allWardsInScope();
  const nat = isNational();
  if (!wards.length && !nat) return emptyState('Contacts are kept at ward level', 'Your role covers a branch, which is below that. Ask a ward or higher administrator to message these people.');
  const search = h('input', { type: 'search', placeholder: 'Search name or phone', 'aria-label': 'Search' });
  const ward = select([{ value: '', label: 'All wards' }, ...wards.map((w) => ({ value: w.id, label: w.name })), ...(nat ? [{ value: 'none', label: 'No ward set' }] : [])], '', { 'aria-label': 'Ward' });
  const status = select([{ value: '', label: 'Any status' }, { value: 'unknown', label: 'Not asked' }, { value: 'opted_in', label: 'Agreed' }, { value: 'opted_out', label: 'Opted out' }], '', { 'aria-label': 'Consent' });
  const PAGE = 25;
  const toggle = (c) => (e) => { e.stopPropagation(); const out = c.consent_status !== 'opted_out';
    withBusy(e.currentTarget, async () => { await rpc('set_contact_opt_out', { p_contact: c.id, p_opted_out: out }); toast(out ? `${c.full_name} will not receive messages.` : `${c.full_name} can receive messages again.`, 'success'); render(); }); };
  const head = pageHeader('Contacts', 'People you can message. Each belongs to a ward.', [
    h('button', { class: 'btn', type: 'button', onclick: () => importDialog(wards) }, 'Import from Excel'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => addDialog(wards) }, 'Add contact')]);
  return h('div', head, listView({
    controls: [search, ward, status],
    fetchPage: async (page) => {
      let q = sb.from('contacts').select('*, ward:organizational_units!ward_id(name)', { count: 'exact' }).order('full_name').range((page - 1) * PAGE, page * PAGE - 1);
      if (ward.value === 'none') q = q.is('ward_id', null); else if (ward.value) q = q.eq('ward_id', ward.value);
      if (status.value) q = q.eq('consent_status', status.value);
      const t = search.value.trim();
      if (t) { const digits = t.replace(/\D/g, ''); q = digits.length >= 4 && digits.length === t.replace(/[\s+]/g, '').length ? q.ilike('phone', `%${digits.slice(-9)}%`) : q.ilike('full_name', `%${t}%`); }
      const { data, count } = await run(q); return { rows: data, total: count };
    },
    headers: ['Name', 'Phone', 'Ward', 'Polling station', 'Messages', { label: '', right: true }],
    toRow: (c) => ({ cells: [h('b', c.full_name), showPhone(c.phone), c.ward?.name || '—', c.polling_station || '—', consentBadge(c.consent_status),
      h('button', { class: 'btn small', type: 'button', onclick: toggle(c) }, c.consent_status === 'opted_out' ? 'Allow messages' : 'Stop messages')] }),
    empty: ['No contacts yet', 'Add one, or import your Excel list.'],
  }));
}

function addDialog(wards) {
  const name = h('input', { required: true, autocomplete: 'off' }); const phone = h('input', { type: 'tel', required: true, placeholder: '0712 345 678' });
  const w = select([{ value: '', label: isNational() ? 'No ward' : 'Choose a ward' }, ...wards.map((x) => ({ value: x.id, label: x.name }))], '');
  const ps = h('input', { placeholder: 'e.g. Kiini Tea Buying Centre' }); const ok = h('button', { class: 'btn primary', type: 'button' }, 'Add contact');
  const dlg = openModal({ title: 'Add a contact', body: [field('Full name', name), field('Phone number', phone, 'Kenyan mobile, e.g. 0712 345 678'), field('Ward', w), field('Polling station (optional)', ps)],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    if (!name.value.trim()) throw new Error('Enter the person’s name.');
    if (!normalizePhone(phone.value)) throw new Error('Enter a valid Kenyan phone number, such as 0712 345 678.');
    await rpc('add_contact', { p_name: name.value, p_phone: phone.value, p_ward: w.value || null, p_polling_station: ps.value });
    dlg.close(); toast('Contact added.', 'success'); render();
  });
}

/* ---- Excel / CSV import ---- */
function parseCSV(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [hdr, ...rest] = rows.filter((r) => r.some((c) => c.trim()));
  return rest.map((r) => Object.fromEntries(hdr.map((k, i) => [k, r[i] ?? ''])));
}
async function readSheet(file) {
  if (/\.csv$/i.test(file.name)) return parseCSV(await file.text());
  const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
  const wb = XLSX.read(await file.arrayBuffer());
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
}
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const pick = (row, re) => { const k = Object.keys(row).find((x) => re.test(x.trim().toLowerCase())); return k ? String(row[k] ?? '').trim() : ''; };

function matchWard(text, wards) {
  const n = norm(text); if (!n) return null;
  const exact = wards.find((w) => norm(w.name) === n); if (exact) return exact;
  const pre = wards.filter((w) => norm(w.name).startsWith(n) && n.length >= 5);
  return pre.length === 1 ? pre[0] : null;
}

function importDialog(wards) {
  const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv', required: true });
  const fallback = select([{ value: '', label: 'None (the file has a Ward column)' }, ...wards.map((w) => ({ value: w.id, label: w.name }))], '');
  const out = h('div'); const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Import');
  let ready = [];
  const dlg = openModal({ wide: true, title: 'Import contacts', body: [
    h('p', { class: 'hint' }, 'Use a sheet with columns for name, phone and (optionally) ward and polling station. Nothing is saved until you press Import.'),
    field('Excel or CSV file', file), field('Ward for rows that have none', fallback, 'Useful when one file is for a single ward.'), out],
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), go] });
  file.addEventListener('change', analyse); fallback.addEventListener('change', analyse);
  async function analyse() {
    if (!file.files[0]) return;
    out.replaceChildren(spinner()); go.disabled = true;
    try {
      const rows = await readSheet(file.files[0]); const fb = wards.find((w) => w.id === fallback.value) || null;
      const seen = new Set(); const bad = []; const unknown = new Set(); let dupes = 0; ready = [];
      for (const r of rows) {
        const name = pick(r, /^(full\s*)?name/); const phone = normalizePhone(pick(r, /phone|mobile|tel|simu/)); const wardText = pick(r, /^ward/); const ps = pick(r, /polling/);
        if (!name && !phone && !wardText) continue;
        if (!name || !phone) { bad.push(name || '(no name)'); continue; }
        if (seen.has(phone)) { dupes++; continue; } seen.add(phone);
        let w = wardText ? matchWard(wardText, wards) : fb; if (wardText && !w) { unknown.add(wardText); w = fb; }
        ready.push({ name, phone, ward_id: w?.id ?? null, polling_station: ps, _ward: w?.name });
      }
      const noWard = ready.filter((r) => !r.ward_id).length;
      out.replaceChildren(...[
        callout('ok', h('b', `${ready.length} ready to import. `), `${rows.length} rows read.`),
        bad.length ? callout('warn', h('b', `${bad.length} skipped: missing name or invalid phone. `), bad.slice(0, 6).join(', ') + (bad.length > 6 ? '…' : '')) : null,
        unknown.size ? callout('warn', h('b', 'Ward not recognised: '), [...unknown].join(', '), '. Those people are imported without a ward' + (isNational() ? '.' : ' only if you are a national administrator; otherwise they are skipped.')) : null,
        dupes ? callout('warn', `${dupes} repeated phone numbers in the file were ignored.`) : null,
        noWard && !isNational() ? callout('bad', `${noWard} rows have no ward and will be skipped. Pick a ward above, or add a Ward column.`) : null,
        ready.length ? tableOf(['Name', 'Phone', 'Ward', 'Polling station'], ready.slice(0, 5).map((r) => ({ cells: [r.name, showPhone(r.phone), r._ward || '—', r.polling_station || '—'] }))) : null,
        ready.length > 5 ? h('p', { class: 'hint' }, `Showing the first 5 of ${ready.length}.`) : null].filter(Boolean));
      go.disabled = !ready.length;
    } catch (e) { out.replaceChildren(callout('bad', 'Could not read that file. Save it as .xlsx or .csv and try again. ' + e.message)); }
  }
  go.onclick = () => withBusy(go, async () => {
    let ins = 0; let skip = 0;
    for (let i = 0; i < ready.length; i += 500) {
      const res = await rpc('import_contacts', { p_rows: ready.slice(i, i + 500).map(({ name, phone, ward_id, polling_station }) => ({ name, phone, ward_id, polling_station })) });
      const r = Array.isArray(res) ? res[0] : res; ins += r.out_inserted; skip += r.out_skipped;
    }
    dlg.close(); toast(`${ins} contacts added${skip ? `, ${skip} skipped (already saved or not allowed)` : ''}.`, 'success'); render();
  });
}

/* ================================================================== audience picker + send */
async function audiencePicker(onChange) {
  const roots = await scopeRoots(); const el = h('div', { class: 'form-grid' }); let selected = roots[0]; const holders = [];
  function cut(depth) { while (holders.length > depth) holders.pop().remove(); }
  async function level(units, parent, depth) {
    const label = typeLabel(units[0]?.unit_type || childType(parent?.unit_type));
    const sel = select([...(parent ? [{ value: '', label: `All of ${parent.name === 'Devolution Empowerment Party - National' ? 'the party' : parent.name}` }] : []), ...units.map((u) => ({ value: u.id, label: u.name }))], parent ? '' : units[0].id);
    const wrap = h('div', field(label, sel)); holders[depth] = wrap; el.append(wrap);
    const choose = async () => {
      cut(depth + 1);
      const u = units.find((x) => x.id === sel.value) || parent; selected = u;
      if (sel.value && ['county', 'constituency'].includes(u.unit_type)) { const kids = await loadChildren(u.id, { activeOnly: false }); if (kids.length) await level(kids, u, depth + 1); }
      onChange(selected);
    };
    sel.addEventListener('change', choose);
    if (!parent) await choose();
  }
  if (roots.length === 1) { selected = roots[0]; const kids = await loadChildren(roots[0].id, { activeOnly: false }); if (kids.length && roots[0].unit_type !== 'ward') await level(kids, roots[0], 0); }
  else await level(roots, null, 0);
  return { el, get: () => selected };
}

function smsParts(text) {
  const uni = /[^\x00-\x7F]/.test(text); const single = uni ? 70 : 160; const multi = uni ? 67 : 153; const n = text.length;
  return { chars: n, parts: n === 0 ? 0 : n <= single ? 1 : Math.ceil(n / multi), uni };
}

export async function sendSmsPage() {
  const wards = await allWardsInScope();
  if (!wards.length && !isNational()) return emptyState('SMS goes to ward-level contacts', 'Your role covers a branch. Ask a ward or higher administrator to send messages.');
  let audience = null;
  const name = h('input', { value: `Message of ${new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'short' })}`, required: true });
  const poll = select([{ value: '', label: 'All polling stations' }], '', { 'aria-label': 'Polling station' });
  const msg = h('textarea', { rows: 5, maxlength: 640, placeholder: 'Write your message. Keep it short and say who it is from.' });
  const counter = h('div', { class: 'sms-meta' }); const reach = h('div', { class: 'reach' }, 'Counting recipients…');
  const send = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Review and send');
  let count = 0;

  const unitIds = () => (audience.unit_type === 'national' ? null : [audience.id]);
  async function refresh() {
    reach.textContent = 'Counting recipients…'; count = 0; send.disabled = true;
    let q = sb.from('contacts').select('id', { count: 'exact', head: true }).neq('consent_status', 'opted_out');
    if (audience.unit_type !== 'national') { const w = await wardsUnder(audience); if (!w.length) { reach.textContent = 'No wards here.'; return; } q = q.in('ward_id', w.map((x) => x.id)); }
    if (poll.value) q = q.eq('polling_station', poll.value);
    const { count: n } = await run(q); count = n || 0;
    reach.replaceChildren(h('b', String(count)), count === 1 ? ' person will receive this' : ' people will receive this');
    updateMeta();
  }
  async function loadStations() {
    let q = sb.from('contacts').select('polling_station').neq('consent_status', 'opted_out');
    if (audience.unit_type !== 'national') { const w = await wardsUnder(audience); q = q.in('ward_id', w.map((x) => x.id)); }
    const { data } = await run(q.limit(5000));
    const names = [...new Set(data.map((r) => r.polling_station).filter(Boolean))].sort();
    poll.replaceChildren(...[{ value: '', label: 'All polling stations' }, ...names.map((n) => ({ value: n, label: n }))].map((o) => h('option', { value: o.value }, o.label)));
  }
  function updateMeta() {
    const p = smsParts(msg.value);
    counter.replaceChildren(`${p.chars}/640 characters · ${p.parts} SMS per person`, p.uni ? ' · special characters make messages shorter' : '', count && p.parts ? ` · about ${count * p.parts} SMS in total` : '');
    send.disabled = !(count > 0 && msg.value.trim());
  }
  const picker = await audiencePicker(async (u) => { audience = u; poll.value = ''; await loadStations(); await refresh(); });
  audience = picker.get(); await loadStations(); await refresh();
  poll.addEventListener('change', refresh); msg.addEventListener('input', updateMeta);

  send.onclick = () => withBusy(send, async () => {
    const text = msg.value.trim(); if (!text) throw new Error('Write a message first.'); if (!name.value.trim()) throw new Error('Give the message a name so you can find it later.');
    const where = audience.unit_type === 'national' ? 'everyone' : audience.name + (poll.value ? ` · ${poll.value}` : '');
    const ok = await confirmDialog({ title: `Send to ${count} ${count === 1 ? 'person' : 'people'}?`, message: `Audience: ${where}.\n\n“${text.length > 160 ? text.slice(0, 157) + '…' : text}”\n\nSent messages cannot be recalled.`, confirmText: `Send ${count} ${count === 1 ? 'message' : 'messages'}` });
    if (!ok) return;
    const res = await rpc('create_sms_campaign', { p_name: name.value, p_message: text, p_unit_ids: unitIds(), p_polling_station: poll.value || null });
    const row = Array.isArray(res) ? res[0] : res;
    const { error } = await sb.functions.invoke('send-sms', { body: { campaign_id: row.out_campaign_id } });
    if (error) toast('Saved, but sending did not start. Open the campaign and press Retry.', 'error'); else toast('Sending started.', 'success');
    navigate('/sms/' + row.out_campaign_id);
  });

  return h('div', pageHeader('Send SMS', 'Choose who gets it, write the message, check the count, then send.'),
    h('div', { class: 'grid sms-layout' },
      card('Who should get it', picker.el, h('div', { class: 'form-grid' }, field('Polling station', poll)), reach, h('p', { class: 'hint' }, 'People who stopped messages are never included.')),
      card('Your message', field('Name (only you see this)', name), field('Message', msg), counter, h('div', { class: 'actions' }, send))));
}

/* ================================================================== history + detail */
export async function smsHistoryPage() {
  const { data } = await run(sb.from('sms_campaigns').select('*').order('created_at', { ascending: false }).limit(50));
  const stats = {};
  if (data.length) { const { data: ms } = await run(sb.from('sms_messages').select('campaign_id,status').in('campaign_id', data.map((c) => c.id)).limit(20000)); ms.forEach((m) => { (stats[m.campaign_id] ||= {})[m.status] = (stats[m.campaign_id][m.status] || 0) + 1; }); }
  return h('div', pageHeader('SMS history', 'Every message you sent, with delivery results.', h('a', { class: 'btn primary', href: '#/sms/new' }, 'Send SMS')),
    data.length ? tableOf(['Name', 'Message', 'People', 'Delivered', 'Failed', 'Status', 'Sent'], data.map((c) => { const s = stats[c.id] || {};
      return { raw: c, cells: [h('b', c.name), h('span', { class: 'clip' }, c.message), c.recipient_count, (s.delivered || 0) + '', s.failed ? h('b', { class: 'text-bad' }, String(s.failed)) : '0', smsBadge(c.status), fmtDate(c.sent_at || c.created_at)] }; }),
    { onRowClick: (r) => navigate('/sms/' + r.raw.id) }) : card(null, emptyState('No messages sent yet', 'Your first campaign will show up here.', h('a', { class: 'btn primary', href: '#/sms/new' }, 'Send an SMS'))));
}

export async function smsCampaignPage({ params }) {
  const { data: c } = await run(sb.from('sms_campaigns').select('*').eq('id', params.id).maybeSingle());
  if (!c) return emptyState('Campaign not found', 'It may belong to another administrator.', h('a', { class: 'btn', href: '#/sms' }, 'Back to history'));
  const body = h('div'); const statusSlot = h('span', smsBadge(c.status)); let timer;
  async function draw() {
    const [{ data: cur }, { data: ms }] = await Promise.all([run(sb.from('sms_campaigns').select('*').eq('id', c.id).maybeSingle()), run(sb.from('sms_messages').select('*').eq('campaign_id', c.id).order('created_at').limit(2000))]);
    const n = (s) => ms.filter((m) => m.status === s).length; const failed = ms.filter((m) => m.status === 'failed'); const pending = ms.filter((m) => m.status === 'queued').length;
    const retry = h('button', { class: 'btn', type: 'button' }, `Send the ${pending + failed.length} unsent`);
    retry.onclick = () => withBusy(retry, async () => { const { error } = await sb.functions.invoke('send-sms', { body: { campaign_id: c.id } }); if (error) throw new Error('Sending did not start. Check the send-sms function.'); toast('Retrying.', 'success'); draw(); });
    statusSlot.replaceChildren(smsBadge(cur.status));
    body.replaceChildren(...[
      h('div', { class: 'stat-row' }, [['Queued', n('queued')], ['Sent', n('sent')], ['Delivered', n('delivered')], ['Failed', n('failed')]].map(([k, v]) => h('div', { class: 'stat' }, h('b', String(v)), h('span', k)))),
      pending + failed.length ? h('div', { class: 'actions' }, retry) : null,
      card('Recipients', tableOf(['Phone', 'Status', 'Detail'], ms.slice(0, 200).map((m) => ({ cells: [showPhone(m.phone), smsBadge(m.status), m.error || (m.delivered_at ? 'Delivered ' + fmtDateTime(m.delivered_at) : m.sent_at ? 'Sent ' + fmtDateTime(m.sent_at) : '—')] }))), ms.length > 200 ? h('p', { class: 'hint' }, `Showing 200 of ${ms.length}.`) : null)].filter(Boolean));
    clearInterval(timer);
    if (cur && (cur.status === 'queued' || cur.status === 'sending' || n('sent'))) timer = setInterval(() => { if (!document.body.contains(body)) clearInterval(timer); else draw(); }, 6000);
  }
  await draw();
  return h('div', h('div', { class: 'crumbs' }, h('a', { href: '#/sms' }, 'SMS history'), h('span', '/'), h('span', c.name)),
    pageHeader(c.name, `${c.recipient_count} recipients · ${fmtDateTime(c.created_at)}`, statusSlot), card('Message', h('p', { class: 'sms-bubble' }, c.message)), body);
}
