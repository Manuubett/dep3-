/* Party records: event records, staff records and the asset register. */
import { sb, run, rpc } from '../supabase.js';
import { render } from '../router.js';
import { h, card, field, pageHeader, fmtDate, toast, withBusy, openModal, emptyState, select, tableOf, badge, humanize } from '../ui.js';
import { allWardsInScope, singleScopeRoot, readSheet } from './sms.js';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const money = (v) => (v == null || v === '' ? '—' : 'KSh ' + Number(v).toLocaleString('en-KE'));

/* One form for all three record types. spec: [key, label, kind, options?, hint?] */
function recordDialog({ title, spec, values = {}, save, done }) {
  const ctl = {};
  const rows = spec.map(([key, label, kind, opts, hint]) => {
    let c;
    if (kind === 'select') c = select(opts, values[key] ?? opts[0]?.value ?? opts[0]);
    else if (kind === 'textarea') c = h('textarea', { rows: 3, maxlength: 2000 });
    else c = h('input', { type: kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text', autocomplete: 'off', ...(kind === 'number' ? { min: 0, step: 'any' } : { maxlength: 160 }) });
    if (kind !== 'select') c.value = values[key] ?? ''; else c.value = values[key] ?? (opts[0]?.value ?? opts[0]);
    ctl[key] = c; return field(label, c, hint);
  });
  const ok = h('button', { class: 'btn primary', type: 'button' }, values.id ? 'Save changes' : 'Save');
  const dlg = openModal({ title, wide: true, body: rows, actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    const data = {}; for (const k of Object.keys(ctl)) data[k] = ctl[k].value;
    await save(values.id || null, data); dlg.close(); toast('Saved.', 'success'); done();
  });
}
async function unitOptions(blankLabel) {
  const { data } = await run(sb.from('organizational_units').select('id,name,unit_type').order('name').limit(500));
  return [{ value: '', label: blankLabel }, ...data.map((u) => ({ value: u.id, label: u.unit_type === 'national' ? 'Party HQ' : u.name }))];
}
const label = (v) => (v === 'agm' ? 'AGM' : humanize(v));
const opt = (list) => list.map((v) => ({ value: v, label: label(v) }));


/* A table with a search box and optional filter dropdowns, filtering on the page as you type. */
function searchList({ headers, items, rowOf, haystack, onRowClick, filters = [], noun }) {
  const q = h('input', { type: 'search', placeholder: `Search ${noun}`, 'aria-label': `Search ${noun}`, autocomplete: 'off', style: 'flex:1 1 220px;min-width:180px' });
  const sels = filters.map((f) => ({ f, el: select([{ value: '', label: f.label }, ...[...new Set(items.map(f.get).filter(Boolean))].sort().map((o) => ({ value: o, label: f.show ? f.show(o) : o }))], '', { 'aria-label': f.label }) }));
  const count = h('p', { class: 'muted small', 'aria-live': 'polite' }); const holder = h('div');
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const rows = items.filter((i) => (!t || haystack(i).toLowerCase().includes(t)) && sels.every((x) => !x.el.value || x.f.get(i) === x.el.value));
    count.textContent = t || sels.some((x) => x.el.value) ? `${rows.length} of ${items.length} ${noun}` : `${items.length} ${noun}`;
    holder.replaceChildren(rows.length ? tableOf(headers, rows.map(rowOf), { onRowClick }) : h('p', { class: 'muted' }, 'Nothing matches. Clear the search or the filters.'));
  };
  q.oninput = draw; sels.forEach((x) => { x.el.onchange = draw; }); draw();
  return card(null, h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px' }, q, ...sels.map((x) => x.el)), count, holder);
}

/* ================================================================== event records */
const EVENT_TYPES = ['meeting', 'rally', 'training', 'outreach', 'mobilisation', 'community', 'agm', 'other'];
export async function eventsPage() {
  const root = await singleScopeRoot(); const wards = await allWardsInScope();
  const { data } = await run(sb.from('event_records').select('*, organizational_units(name, unit_type)').order('event_date', { ascending: false, nullsFirst: false }).limit(300));
  const ids = data.map((e) => e.meeting_id).filter(Boolean); const counts = {};
  if (ids.length) { const { data: ms } = await run(sb.from('v_meetings').select('id,check_in_count').in('id', ids)); ms.forEach((m) => { counts[m.id] = m.check_in_count; }); }
  const { data: meetings } = await run(sb.from('v_meetings').select('id,name,meeting_date').order('meeting_date', { ascending: false }).limit(100));
  const areas = [...(root ? [{ value: root.id, label: root.unit_type === 'national' ? 'Party HQ (all areas)' : root.name + ' (whole area)' }] : []), ...wards.map((w) => ({ value: w.id, label: w.name }))];
  const form = (v = {}) => recordDialog({ title: v.id ? 'Edit event record' : 'Add event record', values: { event_date: today(), status: 'held', event_type: 'meeting', unit_id: areas[0]?.value, ...v },
    spec: [['title', 'Event title', 'text'], ['event_type', 'Type', 'select', opt(EVENT_TYPES)], ['event_date', 'Date', 'date'], ['venue', 'Venue', 'text'],
      ['unit_id', 'Area', 'select', areas.length ? areas : [{ value: '', label: 'No area available' }]],
      ['meeting_id', 'Linked meeting', 'select', [{ value: '', label: 'None' }, ...meetings.map((m) => ({ value: m.id, label: `${m.name} (${fmtDate(m.meeting_date)})` }))], 'Link the meeting whose QR check-in recorded the attendance, if there was one.'],
      ['attendance_count', 'People who attended', 'number', null, 'Leave empty if a meeting is linked. Its check-ins are counted.'],
      ['status', 'Status', 'select', opt(['planned', 'held', 'cancelled'])], ['summary', 'Summary or minutes', 'textarea'], ['actions', 'Actions agreed', 'textarea']],
    save: (id, d) => rpc('save_event_record', { p_id: id, p_data: d }), done: () => render() });
  const add = h('button', { class: 'btn primary', type: 'button', onclick: () => form() }, 'Add event record');
  const imp = h('button', { class: 'btn', type: 'button', onclick: importEventsDialog }, 'Import from Excel');
  return h('div', pageHeader('Event records', 'Meetings, rallies, trainings, community events and the AGM: when and where they were held, who came and what was agreed.', imp, add),
    data.length ? searchList({ noun: 'events', items: data, headers: ['Date', 'Event', 'Type', 'Area', 'Attended', 'Status'], onRowClick: (r) => form(r.raw),
      haystack: (e) => [e.title, e.venue, e.event_type, label(e.event_type), e.organizational_units?.name, e.summary, e.actions, e.event_date].join(' '),
      filters: [{ label: 'All types', get: (e) => e.event_type, show: label }, { label: 'All statuses', get: (e) => e.status, show: humanize }],
      rowOf: (e) => ({ cells: [e.event_date ? fmtDate(e.event_date) : 'Date not recorded', h('b', e.title), label(e.event_type), e.organizational_units?.unit_type === 'national' ? 'Party HQ' : e.organizational_units?.name || '', e.meeting_id && counts[e.meeting_id] != null ? `${counts[e.meeting_id]} (check-in)` : e.attendance_count ?? '—', badge(e.status)], raw: e }) }) : emptyState('No event records yet', 'Add a record after each meeting or activity, or import your events list from Excel or CSV with the columns Event and Ward (Date is optional).', h('div', { class: 'actions' }, imp, add)));
}

/* ================================================================== staff records (restricted) */
export async function staffPage() {
  const list = await rpc('list_staff_records'); const units = await unitOptions('No specific office');
  const form = (v = {}) => recordDialog({ title: v.id ? 'Edit staff record' : 'Add staff record', values: { status: 'active', ...v },
    spec: [['full_name', 'Full name', 'text'], ['job_title', 'Job title', 'text'], ['department', 'Department', 'text'], ['responsibilities', 'Responsibilities', 'textarea'], ['phone', 'Phone', 'text'], ['email', 'Email', 'text'],
      ['work_unit_id', 'Office', 'select', units], ['start_date', 'Start date', 'date'], ['status', 'Status', 'select', opt(['active', 'left'])], ['end_date', 'End date', 'date', null, 'Only when the person has left.'], ['notes', 'Notes', 'textarea', null, 'Do not enter payroll details, ID numbers or passwords.']],
    save: (id, d) => rpc('save_staff_record', { p_id: id, p_data: d }), done: () => render() });
  const add = h('button', { class: 'btn primary', type: 'button', onclick: () => form() }, 'Add staff member');
  return h('div', pageHeader('Staff records', 'Restricted to Party HQ administrators. Opening a record is logged. Keep only names, roles and responsibilities here.', add),
    list.length ? searchList({ noun: 'staff', items: list, headers: ['Name', 'Job title', 'Department', 'Status'],
      haystack: (x) => [x.full_name, x.job_title, x.department].join(' '),
      filters: [{ label: 'All statuses', get: (x) => x.status, show: humanize }, { label: 'All departments', get: (x) => x.department }],
      rowOf: (x) => ({ cells: [h('b', x.full_name), x.job_title, x.department || '—', badge(x.status)], id: x.id }),
      onRowClick: async (r) => { const rows = await rpc('view_staff_record', { p_id: r.id }); const rec = Array.isArray(rows) ? rows[0] : rows; if (rec) form(rec); } })
      : emptyState('No staff records yet', 'Add staff members when you are ready. Each record you open is written to the audit log.', add));
}

/* ================================================================== asset register */
const CATEGORIES = ['computer', 'phone', 'printer', 'furniture', 'media', 'vehicle', 'stock', 'other'];
export async function assetsPage() {
  const { data } = await run(sb.from('assets').select('*, organizational_units(name, unit_type)').order('asset_tag').limit(1000)); const units = await unitOptions('Not set');
  const form = (v = {}) => recordDialog({ title: v.id ? `Edit ${v.asset_tag}` : 'Add asset', values: { category: 'computer', condition: 'good', status: 'in_use', quantity: 1, ...v },
    spec: [['name', 'Item', 'text', null], ['department', 'Department', 'text', null, 'For example Media or Office.'], ['category', 'Category', 'select', opt(CATEGORIES)], ['serial_number', 'Serial number', 'text'], ['quantity', 'Quantity', 'number', null, 'For stock such as T-shirts, enter how many.'],
      ['condition', 'Condition', 'select', opt(['good', 'fair', 'poor', 'damaged'])], ['status', 'Status', 'select', opt(['in_use', 'in_store', 'under_repair', 'disposed', 'lost'])],
      ['holder_name', 'Held by', 'text'], ['location_unit_id', 'Office', 'select', units], ['purchase_date', 'Purchase date', 'date'], ['value_kes', 'Value (KSh)', 'number'], ['notes', 'Notes', 'textarea']],
    save: (id, d) => rpc('save_asset', { p_id: id, p_data: d }), done: () => render() });
  const add = h('button', { class: 'btn primary', type: 'button', onclick: () => form() }, 'Add asset');
  const imp = h('button', { class: 'btn', type: 'button', onclick: importAssetsDialog }, 'Import from Excel');
  const live = data.filter((a) => !['disposed', 'lost'].includes(a.status));
  return h('div', pageHeader('Assets and equipment', 'Computers, printers, phones, stock and other party property, with who holds each item.', imp, add),
    data.length ? [h('p', { class: 'muted' }, `${live.length} items in use or in store` + (live.some((a) => a.value_kes) ? `, worth ${money(live.reduce((s, a) => s + Number(a.value_kes || 0) * (a.quantity || 1), 0))} where a value is recorded.` : '. Add values to see their total worth.')),
      searchList({ noun: 'items', items: data, headers: ['Tag', 'Item', 'Department', 'Category', 'Qty', 'Held by', 'Condition', 'Status'], onRowClick: (r) => form(r.raw),
        haystack: (a) => [a.asset_tag, a.name, a.serial_number, a.department, a.category, a.holder_name, a.notes].join(' '),
        filters: [{ label: 'All departments', get: (a) => a.department }, { label: 'All categories', get: (a) => a.category, show: humanize }, { label: 'All statuses', get: (a) => a.status, show: humanize }],
        rowOf: (a) => ({ cells: [a.asset_tag, h('b', a.name), a.department || '—', humanize(a.category), String(a.quantity), a.holder_name || '—', humanize(a.condition), badge(a.status)], raw: a }) })]
      : emptyState('No assets recorded yet', 'Add items one by one, or import an Excel or CSV list with the columns Item, Quantity, Serial number and Department.', h('div', { class: 'actions' }, imp, add)));
}

/* ---- import an inventory from Excel or CSV ---- */
const GUESS = [['printer', /printer/], ['computer', /laptop|cpu|monitor|keyboard|mouse|desktop|tablet|computer/], ['phone', /phone|\bsim\b|wifi/], ['furniture', /chair|table|desk|sofa|cabinet|seat|credenza|cloth|bench/], ['media', /camera|camcor|camcod|lens|tripod|\bmic|microphone|speaker|gopro|drone|phantom|hdmi|card|filter|encoder|speedlight|flash/]];
const guess = (n) => (GUESS.find(([, re]) => re.test(n.toLowerCase())) || ['other'])[0];
const pick = (row, re) => { const k = Object.keys(row).find((x) => re.test(x.toLowerCase().replace(/[^a-z]/g, ''))); return k ? String(row[k] ?? '').trim() : ''; };
function toAssets(rows) {
  return rows.map((r) => {
    const name = pick(r, /equipment|item|name|description/), raw = pick(r, /quantity|qty/), serial = pick(r, /serial/), department = pick(r, /department|dept/);
    let quantity = 1, notes = '';
    if (/^\d+$/.test(raw)) quantity = Number(raw);
    else if (/^\d/.test(raw)) { quantity = parseInt(raw, 10); notes = 'Quantity written in the list as: ' + raw; }
    else notes = raw ? 'Quantity written in the list as: ' + raw : 'Quantity not recorded in the list';
    return { name, department, category: guess(name), serial_number: serial, quantity, notes, flagged: notes !== '' };
  }).filter((a) => a.name);
}
function importAssetsDialog() {
  const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv' }); const out = h('div'); let items = [];
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Import items');
  const dlg = openModal({ title: 'Import assets from Excel or CSV', wide: true, body: [h('p', { class: 'hint' }, 'Use columns named Item (or Equipment), Quantity, Serial number and Department. Items already in the register with the same name and department are skipped.'), field('File', file), out],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), go] });
  file.onchange = async () => {
    out.replaceChildren(); go.disabled = true;
    try { items = toAssets(await readSheet(file.files[0])); } catch (e) { out.append(h('p', { class: 'error' }, 'Could not read that file. Save it as .xlsx or .csv and try again.')); return; }
    if (!items.length) { out.append(h('p', { class: 'error' }, 'No items found. Check that the first row has a column called Item or Equipment.')); return; }
    const byDep = {}; items.forEach((i) => { byDep[i.department || 'No department'] = (byDep[i.department || 'No department'] || 0) + 1; });
    const flagged = items.filter((i) => i.flagged).length;
    out.append(h('p', {}, h('b', `${items.length} items`), ' found: ' + Object.entries(byDep).map(([k, v]) => `${v} in ${k}`).join(', ') + '.' + (flagged ? ` ${flagged} have a missing or unusual quantity. They are imported with quantity 1 or the number written, and the original text is kept in Notes, so check them.` : '')),
      h('div', { class: 'table-wrap' }, tableOf(['Item', 'Department', 'Category', 'Qty', 'Notes'], items.slice(0, 8).map((i) => ({ cells: [i.name, i.department || '—', humanize(i.category), String(i.quantity), i.notes || '—'] })))),
      items.length > 8 ? h('p', { class: 'muted small' }, `Showing the first 8 of ${items.length}.`) : null);
    go.disabled = false;
  };
  go.onclick = () => withBusy(go, async () => {
    let added = 0, skipped = 0;
    for (let i = 0; i < items.length; i += 500) {
      const res = await rpc('import_assets', { p_rows: items.slice(i, i + 500).map(({ flagged, ...r }) => r) }); const x = Array.isArray(res) ? res[0] : res; added += x.out_inserted; skipped += x.out_skipped;
    }
    dlg.close(); toast(`${added} items added${skipped ? `, ${skipped} skipped because they were already there` : ''}.`, 'success'); render();
  });
}

/* ---- import an events list from Excel or CSV ---- */
const EVENT_GUESS = [['community', /burial|funeral|wedding|thanksgiving|church|candle|memorial|birthday|goat/], ['mobilisation', /mobili[sz]ation|recruit/], ['rally', /rally|campaign/], ['training', /training|practice|workshop|seminar/], ['outreach', /tree planting|cleaning|marathon|clean[- ]?up|donation|visit|hosting|madaraka|day\b/], ['meeting', /meeting|baraza|forum|caucus/]];
const guessEvent = (n) => (EVENT_GUESS.find(([, re]) => re.test(n.toLowerCase())) || ['other'])[0];
function isoDate(v) {
  const t = String(v ?? '').trim(); if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(t); return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toEvents(rows) {
  return rows.map((r) => { const title = pick(r, /^event|title|activity|name|description/).replace(/\s+/g, ' ').trim(); return { title, ward: pick(r, /ward/).trim(), event_type: guessEvent(title), event_date: isoDate(pick(r, /date/)) }; }).filter((e) => e.title);
}
function importEventsDialog() {
  const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv' }); const out = h('div'); let items = [];
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Import events');
  const dlg = openModal({ title: 'Import events from Excel or CSV', wide: true, body: [h('p', { class: 'hint' }, 'Use columns named Event and Ward. Date is optional. The ward must match a ward name in the system. Events already recorded with the same name, ward and date are skipped.'), field('File', file), out],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), go] });
  file.onchange = async () => {
    out.replaceChildren(); go.disabled = true;
    try { items = toEvents(await readSheet(file.files[0])); } catch (e) { out.append(h('p', { class: 'error' }, 'Could not read that file. Save it as .xlsx or .csv and try again.')); return; }
    if (!items.length) { out.append(h('p', { class: 'error' }, 'No events found. Check that the first row has a column called Event.')); return; }
    const by = (k) => items.reduce((o, i) => { const v = i[k] || '(none)'; o[v] = (o[v] || 0) + 1; return o; }, {});
    const undated = items.filter((i) => !i.event_date).length;
    out.append(h('p', {}, h('b', `${items.length} events`), ' found. By ward: ' + Object.entries(by('ward')).map(([k, v]) => `${k} ${v}`).join(', ') + '.'),
      undated ? h('p', { class: 'muted' }, `${undated} have no date. They are saved as “Date not recorded” so you can add the dates later.`) : null,
      h('p', { class: 'muted' }, 'Event types are guessed from the name, for example Burial becomes Community and Rally becomes Rally. You can change any of them afterwards.'),
      h('div', { class: 'table-wrap' }, tableOf(['Event', 'Ward', 'Type', 'Date'], items.slice(0, 8).map((i) => ({ cells: [i.title, i.ward || '—', label(i.event_type), i.event_date || 'Not recorded'] })))),
      items.length > 8 ? h('p', { class: 'muted small' }, `Showing the first 8 of ${items.length}.`) : null);
    go.disabled = false;
  };
  go.onclick = () => withBusy(go, async () => {
    let added = 0, skipped = 0; const missing = new Set();
    for (let i = 0; i < items.length; i += 500) {
      const res = await rpc('import_event_records', { p_rows: items.slice(i, i + 500) }); const x = Array.isArray(res) ? res[0] : res; added += x.out_inserted; skipped += x.out_skipped; (x.out_unmatched || []).forEach((w) => missing.add(w));
    }
    dlg.close();
    toast(`${added} events added${skipped ? `, ${skipped} skipped` : ''}.${missing.size ? ' Ward not found or outside your area: ' + [...missing].join(', ') + '.' : ''}`, missing.size ? 'error' : 'success'); render();
  });
}
