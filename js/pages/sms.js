import { sb, run, rpc } from '../supabase.js';
import { state } from '../state.js';
/* national scope for contacts and SMS: any national role. The database decides what each access level may do. */
const isNational = () => state.roles.some((r) => r.role === 'national_admin');
import { navigate, render } from '../router.js';
import { getNational, loadChildren, childType, typeLabel } from '../units.js';
import { h, card, field, promptDialog, pageHeader, fmtDate, fmtDateTime, toast, withBusy, confirmDialog, openModal, emptyState, select, tableOf, spinner, errorPanel, debounce } from '../ui.js';
import { listView } from './admin.js';
import { callout } from '../widgets.js';

const CONSENT = { unknown: 'Not asked', opted_in: 'Agreed', opted_out: 'Opted out' };
const consentBadge = (s) => h('span', { class: 'badge b-' + s }, CONSENT[s] || s);
const smsBadge = (s) => h('span', { class: 'badge b-' + s }, { scheduled: 'Scheduled', queued: 'Queued', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' }[s] || s);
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
/* the one area an "All wards" meeting can cover (null when the person's role covers several separate areas) */
export async function singleScopeRoot() { const r = await scopeRoots(); return r.length === 1 && r[0].unit_type !== 'ward' && r[0].unit_type !== 'branch' ? r[0] : null; }
export async function allWardsInScope() {
  const seen = new Map();
  for (const r of await scopeRoots()) for (const w of await wardsUnder(r)) seen.set(w.id, w);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ---- groups (women, youth, council, a rally...) ---- */
const loadGroups = async () => (await run(sb.from('contact_groups').select('*').order('name'))).data;
function groupChecks(groups, selected = []) {
  const boxes = groups.map((g) => { const cb = h('input', { type: 'checkbox', value: g.key }); cb.checked = selected.includes(g.key); return { g, cb }; });
  return { el: h('div', { class: 'chips' }, boxes.map(({ g, cb }) => h('label', { class: 'chip' }, cb, h('span', g.name)))), get: () => boxes.filter((b) => b.cb.checked).map((b) => b.g.key), onChange: (fn) => boxes.forEach((b) => b.cb.addEventListener('change', fn)) };
}
async function newGroup() {
  const name = await promptDialog({ title: 'New group', label: 'Group name', required: true, confirmText: 'Create group', placeholder: 'e.g. Kyeni South rally' });
  if (!name) return null;
  const key = await rpc('create_contact_group', { p_name: name }); toast(`Group “${name.trim()}” created.`, 'success'); return key;
}

/* ================================================================== contacts */
export async function contactsPage() {
  const wards = await allWardsInScope(); const groups = await loadGroups(); const gmap = Object.fromEntries(groups.map((g) => [g.key, g.name]));
  const nat = isNational();
  if (!wards.length && !nat) return emptyState('Contacts are kept at ward level', 'Your role covers a branch, which is below that. Ask a ward or higher administrator to message these people.');
  const search = h('input', { type: 'search', placeholder: 'Search name or phone', 'aria-label': 'Search' });
  const ward = select([{ value: '', label: 'All wards' }, ...wards.map((w) => ({ value: w.id, label: w.name })), ...(nat ? [{ value: 'none', label: 'No ward set' }] : [])], '', { 'aria-label': 'Ward' });
  const status = select([{ value: '', label: 'Any status' }, { value: 'unknown', label: 'Not asked' }, { value: 'opted_in', label: 'Agreed' }, { value: 'opted_out', label: 'Opted out' }], '', { 'aria-label': 'Consent' });
  const group = select([{ value: '', label: 'All groups' }, ...groups.map((g) => ({ value: g.key, label: g.name }))], '', { 'aria-label': 'Group' });
  const PAGE = 25;
  const toggle = (c) => (e) => { e.stopPropagation(); const out = c.consent_status !== 'opted_out';
    withBusy(e.currentTarget, async () => { await rpc('set_contact_opt_out', { p_contact: c.id, p_opted_out: out }); toast(out ? `${c.full_name} will not receive messages.` : `${c.full_name} can receive messages again.`, 'success'); render(); }); };
  /* tick people (e.g. everyone who came to a meeting) and add them to a group in one go */
  const sel = new Map(); const boxes = new Map(); let shown = [];
  const bar = h('div', { class: 'selbar', role: 'status' });
  const drawBar = () => { const n = sel.size; bar.classList.toggle('on', n > 0);
    bar.replaceChildren(...(n
      ? [h('b', `${n} selected`), h('button', { class: 'btn small primary', type: 'button', onclick: () => bulkDialog(false) }, 'Add to group'), h('button', { class: 'btn small', type: 'button', onclick: () => bulkDialog(true) }, 'Remove from group'),
         h('button', { class: 'btn small', type: 'button', onclick: () => { sel.clear(); boxes.forEach((cb) => { cb.checked = false; }); drawBar(); } }, 'Clear')]
      : [h('span', { class: 'hint' }, 'Search, then tick people to add them to a group, for example everyone at a meeting.')]),
      h('button', { class: 'btn small', type: 'button', onclick: () => { shown.forEach((c) => { sel.set(c.id, c.full_name); const cb = boxes.get(c.id); if (cb) cb.checked = true; }); drawBar(); } }, 'Select this page')); };
  function bulkDialog(remove) {
    const g = select([{ value: '', label: 'Choose a group' }, ...groups.map((x) => ({ value: x.key, label: x.name })), ...(remove ? [] : [{ value: '__new', label: '+ New group…' }])], '', { 'aria-label': 'Group' });
    g.addEventListener('change', async () => { if (g.value !== '__new') return; g.value = ''; const k = await newGroup(); if (!k) return;
      const fresh = (await loadGroups()).find((x) => x.key === k); if (fresh) { groups.push(fresh); gmap[k] = fresh.name; g.insertBefore(h('option', { value: k }, fresh.name), g.lastElementChild); g.value = k; } });
    const ok = h('button', { class: 'btn primary', type: 'button' }, remove ? 'Remove from group' : 'Add to group');
    const dlg = openModal({ title: `${remove ? 'Remove' : 'Add'} ${sel.size} ${sel.size === 1 ? 'person' : 'people'} ${remove ? 'from' : 'to'} a group`, body: [h('p', { class: 'hint' }, remove ? 'They stay in your contacts. Only the group is removed.' : 'Then choose this group when you send an SMS, for example to thank them at the end of the meeting.'), field('Group', g)], actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
    ok.onclick = () => withBusy(ok, async () => {
      if (!g.value) throw new Error('Choose a group.');
      const n = await rpc('add_contacts_to_group', { p_contacts: [...sel.keys()], p_group: g.value, p_remove: remove });
      const total = sel.size; const name = gmap[g.value] || g.value; dlg.close();
      toast(remove ? `${n} removed from “${name}”.` : `${n} added to “${name}”${n < total ? ` (${total - n} were already in it)` : ''}.`, 'success'); render(); });
  }
  drawBar();
  const head = pageHeader('Contacts', 'People you can message. Each belongs to a ward.', [
    h('button', { class: 'btn', type: 'button', onclick: async () => { if (await newGroup()) render(); } }, 'New group'),
    h('button', { class: 'btn', type: 'button', onclick: () => importDialog(wards, groups) }, 'Import from Excel'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => addDialog(wards, groups) }, 'Add contact')]);
  return h('div', head, bar, listView({
    controls: [search, ward, group, status],
    fetchPage: async (page) => {
      let q = sb.from('contacts').select('*, ward:organizational_units!ward_id(name)', { count: 'exact' }).order('full_name').range((page - 1) * PAGE, page * PAGE - 1);
      if (ward.value === 'none') q = q.is('ward_id', null); else if (ward.value) q = q.eq('ward_id', ward.value);
      if (status.value) q = q.eq('consent_status', status.value);
      if (group.value) q = q.overlaps('groups', [group.value]);
      const t = search.value.trim();
      if (t) { const digits = t.replace(/\D/g, ''); q = digits.length >= 4 && digits.length === t.replace(/[\s+]/g, '').length ? q.ilike('phone', `%${digits.slice(-9)}%`) : q.ilike('full_name', `%${t}%`); }
      const { data, count } = await run(q); shown = data; boxes.clear(); return { rows: data, total: count };
    },
    headers: [{ label: 'Pick' }, 'Name', 'Phone', 'Ward', 'Groups', 'Polling station', 'Messages', { label: '', right: true }],
    toRow: (c) => { const cb = h('input', { type: 'checkbox', 'aria-label': `Select ${c.full_name}` }); cb.checked = sel.has(c.id); boxes.set(c.id, cb);
      cb.addEventListener('click', (e) => { e.stopPropagation(); if (cb.checked) sel.set(c.id, c.full_name); else sel.delete(c.id); drawBar(); });
      return { cells: [cb, h('b', c.full_name), showPhone(c.phone), c.ward?.name || '—', h('div', { class: 'chips static' }, (c.groups || []).map((k) => h('span', { class: 'tag' }, gmap[k] || k))), c.polling_station || '—', consentBadge(c.consent_status),
      h('div', { class: 'actions end' }, h('button', { class: 'btn small', type: 'button', onclick: (e) => { e.stopPropagation(); groupsDialog(c, groups); } }, 'Groups'), !c.ward_id ? h('button', { class: 'btn small', type: 'button', onclick: (e) => { e.stopPropagation(); wardDialog(c, wards); } }, 'Set ward') : null,
        h('button', { class: 'btn small', type: 'button', onclick: toggle(c) }, c.consent_status === 'opted_out' ? 'Allow messages' : 'Stop messages'))] }; },
    empty: ['No contacts yet', 'Add one, or import your Excel list.'],
  }));
}

function groupsDialog(c, groups) {
  const gc = groupChecks(groups, c.groups || []); const ok = h('button', { class: 'btn primary', type: 'button' }, 'Save groups');
  const dlg = openModal({ title: `Groups for ${c.full_name}`, body: [h('p', { class: 'hint' }, 'A person can be in several groups.'), gc.el], actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => { await rpc('set_contact_groups', { p_contact: c.id, p_groups: gc.get() }); dlg.close(); toast('Groups saved.', 'success'); render(); });
}

function wardDialog(c, wards) {
  const w = select([{ value: '', label: 'Choose a ward' }, ...wards.map((x) => ({ value: x.id, label: x.name }))], ''); const ok = h('button', { class: 'btn primary', type: 'button' }, 'Save ward');
  const dlg = openModal({ title: `Set ward for ${c.full_name}`, body: [field('Ward', w)], actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => { if (!w.value) throw new Error('Choose a ward.'); await rpc('set_contact_ward', { p_contact: c.id, p_ward: w.value }); dlg.close(); toast('Ward saved.', 'success'); render(); });
}

function addDialog(wards, groups) {
  const gc = groupChecks(groups);
  const name = h('input', { required: true, autocomplete: 'off' }); const phone = h('input', { type: 'tel', required: true, placeholder: '0712 345 678' });
  const w = select([{ value: '', label: isNational() ? 'No ward' : 'Choose a ward' }, ...wards.map((x) => ({ value: x.id, label: x.name }))], '');
  const ps = h('input', { placeholder: 'e.g. Kiini Tea Buying Centre' }); const ok = h('button', { class: 'btn primary', type: 'button' }, 'Add contact');
  const dlg = openModal({ title: 'Add a contact', body: [field('Full name', name), field('Phone number', phone, 'Kenyan mobile, e.g. 0712 345 678'), field('Ward', w), field('Polling station (optional)', ps), field('Groups', gc.el)],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    if (!name.value.trim()) throw new Error('Enter the person’s name.');
    if (!normalizePhone(phone.value)) throw new Error('Enter a valid Kenyan phone number, such as 0712 345 678.');
    await rpc('add_contact', { p_name: name.value, p_phone: phone.value, p_ward: w.value || null, p_polling_station: ps.value, p_groups: gc.get() });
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
export async function readSheet(file) {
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

const csvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
function wardFromFilename(name, wards) {
  const n = norm(name.replace(/\.[^.]+$/, ''));
  const keys = wards.flatMap((w) => [[norm(w.name), w], ...w.name.split('/').filter((p) => norm(p).length >= 5 && p !== w.name).map((p) => [norm(p), w])]);
  const hit = keys.filter(([k]) => n.includes(k)).sort((a, b) => b[0].length - a[0].length);
  return hit.length && (hit.length === 1 || hit[0][1].id === hit[1][1].id || hit[0][0].length > hit[1][0].length) ? hit[0][1] : null;
}

function importDialog(wards, groups) {
  const files = h('input', { type: 'file', multiple: true, accept: '.xlsx,.xls,.csv' });
  const fallback = select([{ value: '', label: 'Not needed' }, ...wards.map((w) => ({ value: w.id, label: w.name }))], '');
  const grp = select([{ value: '', label: 'No group' }, ...groups.map((g) => ({ value: g.key, label: g.name })), { value: '__new', label: '+ New group…' }], '');
  grp.addEventListener('change', async () => { if (grp.value !== '__new') return; const key = await newGroup(); grp.value = ''; if (key) { const o = h('option', { value: key }, key); grp.insertBefore(o, grp.lastElementChild); grp.value = key; } });
  const out = h('div');
  const dlg = openModal({ wide: true, title: 'Import contacts', body: [
    h('p', { class: 'hint' }, 'Choose one or more Excel or CSV files. The system finds the name, phone, ward and polling station columns, fixes phone numbers, and saves everyone. If a file has no ward column, the ward is taken from the file name.'),
    field('Excel or CSV files', files), field('Ward to use when a file does not say', fallback, 'Only needed if the file name does not contain the ward either.'),
    field('Add everyone in these files to a group', grp, 'For an attendance list, pick or create a group such as “Kyeni South rally”. People already saved are added to the group too.'), out],
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); render(); } }, 'Close')] });
  files.addEventListener('change', go);

  async function go() {
    const list = [...files.files]; if (!list.length) return;
    files.disabled = true; fallback.disabled = true; grp.disabled = true; out.replaceChildren(spinner());
    const fb = wards.find((w) => w.id === fallback.value) || null; const problems = []; const report = []; const seen = new Set(); let added = 0;
    for (const f of list) {
      const line = { file: f.name, read: 0, added: 0, tagged: 0, skipped: 0, note: '' };
      let rows;
      try { rows = await readSheet(f); } catch (e) { line.note = 'Could not read this file'; report.push(line); continue; }
      const hint = wardFromFilename(f.name, wards); const ready = [];
      rows.forEach((r, i) => {
        const name = pick(r, /^(full\s*)?name/); const rawPhone = pick(r, /phone|mobile|tel|simu/); const phone = normalizePhone(rawPhone); const wardText = pick(r, /^ward/); const ps = pick(r, /polling/);
        if (!name && !rawPhone && !wardText) return;
        line.read++;
        const bad = (reason) => { line.skipped++; problems.push({ file: f.name, row: i + 2, name, phone: rawPhone, ward: wardText, reason }); };
        if (!name) return bad('Name is missing');
        if (!phone) return bad(rawPhone ? 'Phone number is not valid' : 'Phone number is missing');
        if (seen.has(phone)) return bad('Phone number appears twice in the files');
        let w = wardText ? matchWard(wardText, wards) : (hint || fb);
        if (wardText && !w) { w = hint || fb; problems.push({ file: f.name, row: i + 2, name, phone: rawPhone, ward: wardText, reason: w ? `Ward "${wardText}" not recognised; used ${w.name}` : `Ward "${wardText}" not recognised; saved without a ward` }); }
        if (!w && !isNational()) return bad('No ward found for this person');
        seen.add(phone); ready.push({ name, phone, ward_id: w?.id ?? null, polling_station: ps });
      });
      if (!hint && !fb && rows.length && !rows.some((r) => pick(r, /^ward/))) line.note = 'No ward in the file or file name';
      for (let i = 0; i < ready.length; i += 500) {
        try { const res = await rpc('import_contacts', { p_rows: ready.slice(i, i + 500), p_groups: grp.value ? [grp.value] : [] }); const x = Array.isArray(res) ? res[0] : res; line.added += x.out_inserted; line.skipped += x.out_skipped; line.tagged += x.out_tagged || 0; }
        catch (e) { line.note = e.message; line.skipped += ready.slice(i, i + 500).length; }
      }
      added += line.added; report.push(line);
    }
    const dl = h('button', { class: 'btn', type: 'button', onclick: () => {
      const csv = ['File,Row,Name,Phone,Ward,What to fix', ...problems.map((p) => [p.file, p.row, p.name, p.phone, p.ward, p.reason].map(csvCell).join(','))].join('\n');
      const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'contacts-to-fix.csv' }); a.click();
    } }, `Download the ${problems.length} rows to check`);
    out.replaceChildren(...[
      callout(added ? 'ok' : 'warn', h('b', `${added} contacts added. `), added ? 'They are ready to message.' : 'Nothing new was saved.'),
      tableOf(['File', 'Rows read', 'Added', 'Already saved, added to group', 'Skipped'], report.map((l) => ({ cells: [h('div', l.file, l.note ? h('div', { class: 'small text-bad' }, l.note) : null), l.read, l.added, l.tagged, l.skipped] }))),
      h('p', { class: 'hint' }, 'Skipped means the number was already saved, the phone was not valid, or the person is outside your area.'),
      problems.length ? dl : null].filter(Boolean));
    files.disabled = false; fallback.disabled = false; grp.disabled = false; files.value = '';
  }
}

/* ================================================================== audience picker + send */
async function audiencePicker(onChange) {
  const roots = await scopeRoots(); const el = h('div', { class: 'form-grid' }); let selected = roots[0]; const holders = [];
  function cut(depth) { while (holders.length > depth) holders.pop().remove(); }
  async function level(units, parent, depth) {
    const label = typeLabel(units[0]?.unit_type || childType(parent?.unit_type));
    const sel = select([...(parent ? [{ value: '', label: `All of ${parent.unit_type === 'national' ? 'the party' : parent.name}` }] : []), ...units.map((u) => ({ value: u.id, label: u.name }))], parent ? '' : units[0].id);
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

export async function sendSmsPage({ query = {} } = {}) {
  const wards = await allWardsInScope();
  if (!wards.length && !isNational()) return emptyState('SMS goes to ward-level contacts', 'Your role covers a branch. Ask a ward or higher administrator to send messages.');
  let audience = null; const groups = await loadGroups(); const gc = groupChecks(groups, query.group ? [query.group] : []);
  const name = h('input', { value: query.name || `Message of ${new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'short' })}`, required: true });
  const poll = select([{ value: '', label: 'All polling stations' }], '', { 'aria-label': 'Polling station' });
  const msg = h('textarea', { rows: 5, maxlength: 640, placeholder: 'Write your message. Keep it short and say who it is from.' });
  const counter = h('div', { class: 'sms-meta' }); const reach = h('div', { class: 'reach' }, 'Counting recipients…');
  const send = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Review and send');
  let count = 0;
  const pad = (n) => String(n).padStart(2, '0'); const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const mode = select([{ value: 'now', label: 'Send now' }, { value: 'later', label: 'Send later' }], 'now', { 'aria-label': 'When' });
  const soon = new Date(Date.now() + 3600e3); soon.setMinutes(0, 0, 0);
  const when = h('input', { type: 'datetime-local', min: local(new Date(Date.now() + 120e3)), value: local(soon), hidden: true, 'aria-label': 'Send time' });
  mode.addEventListener('change', () => { when.hidden = mode.value !== 'later'; updateMeta(); });

  const unitIds = () => (audience.unit_type === 'national' ? null : [audience.id]);
  async function refresh() {
    reach.textContent = 'Counting recipients…'; count = 0; send.disabled = true;
    let q = sb.from('contacts').select('id', { count: 'exact', head: true }).neq('consent_status', 'opted_out');
    if (audience.unit_type !== 'national') { const w = await wardsUnder(audience); if (!w.length) { reach.textContent = 'No wards here.'; return; } q = q.in('ward_id', w.map((x) => x.id)); }
    if (poll.value) q = q.eq('polling_station', poll.value);
    if (gc.get().length) q = q.overlaps('groups', gc.get());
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
    send.disabled = !(count > 0 && msg.value.trim()); send.textContent = mode.value === 'later' ? 'Review and schedule' : 'Review and send';
  }
  const picker = await audiencePicker(async (u) => { audience = u; poll.value = ''; await loadStations(); await refresh(); });
  audience = picker.get(); await loadStations(); await refresh();
  poll.addEventListener('change', refresh); msg.addEventListener('input', updateMeta); gc.onChange(refresh);

  send.onclick = () => withBusy(send, async () => {
    const text = msg.value.trim(); if (!text) throw new Error('Write a message first.'); if (!name.value.trim()) throw new Error('Give the message a name so you can find it later.');
    const later = mode.value === 'later'; const at = later ? new Date(when.value) : null;
    if (later && (!when.value || Number.isNaN(+at) || at < new Date(Date.now() + 90e3))) throw new Error('Choose a send time at least 2 minutes from now.');
    const picked = gc.get().map((k) => groups.find((g) => g.key === k)?.name || k);
    const where = (audience.unit_type === 'national' ? 'everyone' : audience.name + (poll.value ? ` · ${poll.value}` : '')) + (picked.length ? `, groups: ${picked.join(', ')}` : '');
    const ok = await confirmDialog({ title: later ? `Schedule for ${count} ${count === 1 ? 'person' : 'people'}?` : `Send to ${count} ${count === 1 ? 'person' : 'people'}?`, message: `Audience: ${where}.\n${later ? `Goes out: ${at.toLocaleString('en-KE', { dateStyle: 'full', timeStyle: 'short' })}.\n` : ''}\n“${text.length > 160 ? text.slice(0, 157) + '…' : text}”\n\n${later ? 'You can cancel it until it is sent.' : 'Sent messages cannot be recalled.'}`, confirmText: later ? 'Schedule message' : `Send ${count} ${count === 1 ? 'message' : 'messages'}` });
    if (!ok) return;
    const res = await rpc('create_sms_campaign', { p_name: name.value, p_message: text, p_unit_ids: unitIds(), p_polling_station: poll.value || null, p_groups: gc.get().length ? gc.get() : null, p_scheduled_for: later ? at.toISOString() : null });
    const row = Array.isArray(res) ? res[0] : res;
    if (later) toast('Scheduled. It will be sent at the time you chose.', 'success');
    else { const { error } = await sb.functions.invoke('send-sms', { body: { campaign_id: row.out_campaign_id } }); if (error) toast('Saved, but sending did not start. Open the campaign and press Retry.', 'error'); else toast('Sending started.', 'success'); }
    navigate('/sms/' + row.out_campaign_id);
  });

  return h('div', pageHeader('Send SMS', 'Choose who gets it, write the message, check the count, then send.'),
    h('div', { class: 'grid sms-layout' },
      card('Who should get it', picker.el, h('div', { class: 'form-grid' }, field('Polling station', poll)), field('Groups', gc.el, 'Tick groups to reach only them, such as Youth or a rally list. Leave empty for everyone in the area.'), reach, h('p', { class: 'hint' }, 'People who stopped messages are never included.')),
      card('Your message', field('Name (only you see this)', name), field('Message', msg), counter, field('When', h('div', { class: 'when' }, mode, when), 'Schedule a thank-you for the end of an event, then cancel it any time before it goes.'), h('div', { class: 'actions' }, send))));
}

/* ================================================================== history + detail */
export async function smsHistoryPage() {
  const { data } = await run(sb.from('sms_campaigns').select('*').order('created_at', { ascending: false }).limit(50));
  const stats = {};
  if (data.length) { const { data: ms } = await run(sb.from('sms_messages').select('campaign_id,status').in('campaign_id', data.map((c) => c.id)).limit(20000)); ms.forEach((m) => { (stats[m.campaign_id] ||= {})[m.status] = (stats[m.campaign_id][m.status] || 0) + 1; }); }
  return h('div', pageHeader('SMS history', 'Every message you sent, with delivery results.', h('a', { class: 'btn primary', href: '#/sms/new' }, 'Send SMS')),
    data.length ? tableOf(['Name', 'Message', 'People', 'Delivered', 'Failed', 'Status', 'When'], data.map((c) => { const s = stats[c.id] || {};
      return { raw: c, cells: [h('b', c.name), h('span', { class: 'clip' }, c.message), c.recipient_count, (s.delivered || 0) + '', s.failed ? h('b', { class: 'text-bad' }, String(s.failed)) : '0', smsBadge(c.status), c.status === 'scheduled' ? fmtDateTime(c.scheduled_for) : fmtDate(c.sent_at || c.created_at)] }; }),
    { onRowClick: (r) => navigate('/sms/' + r.raw.id) }) : card(null, emptyState('No messages sent yet', 'Your first campaign will show up here.', h('a', { class: 'btn primary', href: '#/sms/new' }, 'Send an SMS'))));
}

export async function smsCampaignPage({ params }) {
  const { data: c } = await run(sb.from('sms_campaigns').select('*').eq('id', params.id).maybeSingle());
  if (!c) return emptyState('Campaign not found', 'It may belong to another administrator.', h('a', { class: 'btn', href: '#/sms' }, 'Back to history'));
  const body = h('div'); const statusSlot = h('span', smsBadge(c.status)); let timer;
  async function draw() {
    const [{ data: cur }, { data: ms }] = await Promise.all([run(sb.from('sms_campaigns').select('*').eq('id', c.id).maybeSingle()), run(sb.from('sms_messages').select('*').eq('campaign_id', c.id).order('created_at').limit(2000))]);
    const n = (s) => ms.filter((m) => m.status === s).length; const failed = ms.filter((m) => m.status === 'failed'); const pending = ms.filter((m) => m.status === 'queued').length;
    const sched = cur.status === 'scheduled'; const stopped = sched || cur.status === 'cancelled';
    const cancel = h('button', { class: 'btn danger', type: 'button' }, 'Cancel this message');
    cancel.onclick = async () => { if (await confirmDialog({ title: 'Cancel this scheduled message?', message: 'Nobody will receive it.', confirmText: 'Cancel message', danger: true })) withBusy(cancel, async () => { await rpc('cancel_sms_campaign', { p_campaign: c.id }); toast('Message cancelled.', 'success'); draw(); }); };
    const retry = h('button', { class: 'btn', type: 'button' }, `Send the ${pending + failed.length} unsent`);
    retry.onclick = () => withBusy(retry, async () => { const { error } = await sb.functions.invoke('send-sms', { body: { campaign_id: c.id } }); if (error) throw new Error('Sending did not start. Check the send-sms function.'); toast('Retrying.', 'success'); draw(); });
    statusSlot.replaceChildren(smsBadge(cur.status));
    body.replaceChildren(...[
      h('div', { class: 'stat-row' }, [['Queued', n('queued')], ['Sent', n('sent')], ['Delivered', n('delivered')], ['Failed', n('failed')], ...(n('skipped') ? [['Skipped', n('skipped')]] : [])].map(([k, v]) => h('div', { class: 'stat' }, h('b', String(v)), h('span', k)))),
      sched ? callout('warn', h('b', `Scheduled for ${fmtDateTime(cur.scheduled_for)}. `), 'It goes out automatically at that time.', h('div', { class: 'gap' }), cancel) : null,
      !stopped && pending + failed.length ? h('div', { class: 'actions' }, retry) : null,
      card('Recipients', tableOf(['Phone', 'Status', 'Detail'], ms.slice(0, 200).map((m) => ({ cells: [showPhone(m.phone), smsBadge(m.status), m.error || (m.delivered_at ? 'Delivered ' + fmtDateTime(m.delivered_at) : m.sent_at ? 'Sent ' + fmtDateTime(m.sent_at) : '—')] }))), ms.length > 200 ? h('p', { class: 'hint' }, `Showing 200 of ${ms.length}.`) : null)].filter(Boolean));
    clearInterval(timer);
    if (cur && (['queued', 'sending', 'scheduled'].includes(cur.status) || n('sent'))) timer = setInterval(() => { if (!document.body.contains(body)) clearInterval(timer); else draw(); }, cur.status === 'scheduled' ? 20000 : 6000);
  }
  await draw();
  return h('div', h('div', { class: 'crumbs' }, h('a', { href: '#/sms' }, 'SMS history'), h('span', '/'), h('span', c.name)),
    pageHeader(c.name, `${c.recipient_count} recipients · ${fmtDateTime(c.created_at)}`, statusSlot), card('Message', h('p', { class: 'sms-bubble' }, c.message)), body);
}
