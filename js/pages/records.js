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

/* ================================================================== event records */
const EVENT_TYPES = ['meeting', 'rally', 'training', 'outreach', 'agm', 'other'];
export async function eventsPage() {
  const root = await singleScopeRoot(); const wards = await allWardsInScope();
  const { data } = await run(sb.from('event_records').select('*, organizational_units(name, unit_type)').order('event_date', { ascending: false }).limit(300));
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
  return h('div', pageHeader('Event records', 'Meetings, rallies, trainings and the AGM: when and where they were held, who came and what was agreed.', add),
    data.length ? card(null, tableOf(['Date', 'Event', 'Type', 'Area', 'Attended', 'Status'], data.map((e) => ({
      cells: [fmtDate(e.event_date), h('b', e.title), label(e.event_type), e.organizational_units?.unit_type === 'national' ? 'Party HQ' : e.organizational_units?.name || '', e.meeting_id && counts[e.meeting_id] != null ? `${counts[e.meeting_id]} (check-in)` : e.attendance_count ?? '—', badge(e.status)], raw: e })),
    { onRowClick: (r) => form(r.raw) })) : emptyState('No event records yet', 'Add a record after each meeting or activity so the party keeps a history.', add));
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
    list.length ? card(null, tableOf(['Name', 'Job title', 'Department', 'Status'], list.map((s) => ({ cells: [h('b', s.full_name), s.job_title, s.department || '—', badge(s.status)], id: s.id })),
      { onRowClick: async (r) => { const rows = await rpc('view_staff_record', { p_id: r.id }); const rec = Array.isArray(rows) ? rows[0] : rows; if (rec) form(rec); } }))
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
      card(null, tableOf(['Tag', 'Item', 'Department', 'Category', 'Qty', 'Held by', 'Condition', 'Status'], data.map((a) => ({
        cells: [a.asset_tag, h('b', a.name), a.department || '—', humanize(a.category), String(a.quantity), a.holder_name || '—', humanize(a.condition), badge(a.status)], raw: a })),
      { onRowClick: (r) => form(r.raw) }))]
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
