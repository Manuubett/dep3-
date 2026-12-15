import { sb, run, rpc } from '../supabase.js';
import { state } from '../state.js';
import { h, card, pageHeader, fmtDateTime, toast, withBusy } from '../ui.js';

/* Every table that holds party data, and the columns that must never leave the database. */
const TABLES = [
  ['organizational_units', 'Party structure'], ['profiles', 'User accounts (names and emails)'], ['admin_role_assignments', 'Administrator roles'],
  ['individual_members', 'Individual members', ['national_id_encrypted', 'national_id_hash']], ['organizations', 'Member organisations'],
  ['membership_applications', 'Membership applications'], ['memberships', 'Memberships'],
  ['contact_groups', 'Contact groups'], ['contacts', 'Contacts'], ['meetings', 'Meetings'], ['meeting_check_ins', 'Meeting attendance'],
  ['sms_campaigns', 'SMS campaigns'], ['sms_messages', 'SMS messages'], ['system_settings', 'Settings'], ['assets', 'Assets'], ['event_records', 'Event records'], ['staff_records', 'Staff records'], ['audit_logs', 'Audit log'],
];
const CHUNK = 1000;

async function fetchAll(table) {
  if (table === 'staff_records') { const d = await rpc('export_staff_records'); return Array.isArray(d) ? d : []; }
  const rows = [];
  for (let from = 0; ; from += CHUNK) {
    const { data } = await run(sb.from(table).select('*').range(from, from + CHUNK - 1));
    rows.push(...data);
    if (data.length < CHUNK) break;
  }
  return rows;
}
function save(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const stamp = () => new Date().toISOString().slice(0, 10);

export function backupPage() {
  const last = h('p', { class: 'muted' }, 'Checking when the last backup was taken…');
  const progress = h('p', { class: 'muted small', 'aria-live': 'polite' });
  const showLast = () => rpc('last_backup_download').then((d) => {
    if (!d) { last.textContent = 'No backup has been downloaded yet.'; last.style.color = 'var(--danger, #b3261e)'; return; }
    const days = Math.floor((Date.now() - new Date(d)) / 864e5);
    last.textContent = `Last backup: ${fmtDateTime(d)} (${days <= 0 ? 'today' : days === 1 ? '1 day ago' : days + ' days ago'}).${days > 7 ? ' This is more than a week old. Take a new one.' : ''}`;
    last.style.color = days > 7 ? 'var(--danger, #b3261e)' : '';
  }).catch(() => { last.textContent = 'Could not check the last backup.'; });
  showLast();

  const go = h('button', { class: 'btn primary', type: 'button' }, 'Download full backup');
  const reg = h('button', { class: 'btn', type: 'button' }, 'Download member register (CSV)');
  let cache = null;
  async function collect() {
    const out = {}; const counts = {};
    for (const [t, label, drop] of TABLES) {
      progress.textContent = `Reading ${label.toLowerCase()}…`;
      const rows = await fetchAll(t);
      out[t] = drop ? rows.map((r) => { const c = { ...r }; drop.forEach((k) => delete c[k]); return c; }) : rows; counts[t] = rows.length;
    }
    progress.textContent = ''; return { out, counts };
  }
  go.onclick = () => withBusy(go, async () => {
    const { out, counts } = await collect();
    const file = { app: 'DEP-PMS', taken_at: new Date().toISOString(), taken_by: state.profile?.email || null, counts, tables: out };
    save(`DEP-backup-${stamp()}.json`, JSON.stringify(file), 'application/json');
    cache = out;
    await rpc('record_backup_download', { p_summary: { counts } });
    toast('Backup downloaded. Store it in two safe places.', 'success');
    showLast();
  });
  reg.onclick = () => withBusy(reg, async () => {
    const t = cache || (await collect()).out;
    const units = new Map(t.organizational_units.map((u) => [u.id, u])); const mem = new Map(t.individual_members.map((m) => [m.id, m]));
    const name = (id) => units.get(id)?.name || '';
    const rows = t.memberships.map((m) => {
      const p = mem.get(m.individual_member_id); const u = p ? units.get(p.registration_unit_id) : null;
      const ward = u ? (u.unit_type === 'branch' ? name(u.parent_unit_id) : u.name) : '';
      return [m.membership_number, p ? [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ') : (t.organizations.find((o) => o.id === m.organization_id)?.organization_name || ''), m.membership_type, ward, p?.phone_number || '', m.membership_status, m.approved_at?.slice(0, 10)];
    });
    save(`DEP-member-register-${stamp()}.csv`, [['Member number', 'Name', 'Type', 'Ward', 'Phone', 'Status', 'Approved'], ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    toast('Member register downloaded.', 'success');
  });

  return h('div',
    pageHeader('Backups', 'Take an independent copy of the party’s data. The file contains personal data, so protect it.'),
    card('Download', last, h('div', { class: 'actions' }, go, reg), progress),
    card('Weekly routine', h('ol', { class: 'steps' },
      h('li', 'Every week, and before any system update, click “Download full backup”.'),
      h('li', 'Save the file in two places: an encrypted drive kept by the administrator, and a second encrypted cloud copy.'),
      h('li', 'Keep 12 weekly copies, then one a month for 12 months. Delete older ones.'),
      h('li', 'Never email the file or send it in a chat group.'),
      h('li', 'Every 6 months, restore a copy into a test project and write down that it worked.'))),
    card('What the backup holds', h('p', { class: 'muted' }, TABLES.map((t) => t[1]).join(', ') + '. National ID numbers are left out. The file shows each table with its number of rows, so you can check that nothing is missing.')));
}
