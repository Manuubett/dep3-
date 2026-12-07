import { sb, run, rpc } from '../supabase.js';
import { state, ROLE_LABEL, ROLE_LEVEL, ACCESS_LABEL, ACCESS_HELP, isNational } from '../state.js';
import { navigate, render } from '../router.js';
import { getNational, getUnit, loadChildren, unitChain, unitPicker, typeLabel, childType, clearUnitCache } from '../units.js';
import { h, card, field, pageHeader, badge, fmtDate, fmtDateTime, applicantLabel, toast, withBusy, confirmDialog, promptDialog, openModal,
  emptyState, humanize, select, tableOf, pager, spinner, errorPanel, debounce } from '../ui.js';
import { typeText, STATUS_TEXT, callout } from '../widgets.js';

const PAGE = 25;
const EMBED = 'individual_members(first_name,middle_name,last_name), organizations(organization_name)';
const ago = (d) => { const days = Math.floor((Date.now() - new Date(d)) / 864e5); return days <= 0 ? 'Today' : days === 1 ? '1 day' : days + ' days'; };

/** Filter controls on top, a paged table below. fetchPage(page) -> { rows, total }. */
export function listView({ controls = [], fetchPage, headers, toRow, onRowClick, empty }) {
  const box = h('div'); let page = 1; let seq = 0;
  async function load() {
    const my = ++seq; box.replaceChildren(spinner());
    try {
      const { rows, total } = await fetchPage(page);
      if (my !== seq) return;
      box.replaceChildren(rows.length ? tableOf(headers, rows.map((r) => ({ ...toRow(r), raw: r })), { onRowClick: onRowClick ? (r) => onRowClick(r.raw) : null }) : emptyState(...empty),
        total > PAGE ? pager({ page, pageSize: PAGE, total, onPage: (p) => { page = p; load(); } }) : null);
    } catch (e) { box.replaceChildren(errorPanel(e)); }
  }
  const reset = () => { page = 1; load(); };
  controls.forEach((c) => c.addEventListener(c.tagName === 'INPUT' ? 'input' : 'change', c.tagName === 'INPUT' ? debounce(reset, 350) : reset));
  load();
  return h('div', controls.length ? h('div', { class: 'toolbar' }, controls) : null, box);
}
export const badgeFor = (s) => h('span', { class: 'badge b-' + s }, STATUS_TEXT[s] || humanize(s));
const openApp = (a) => navigate('/applications/' + (a.application_id || a.id));

/* ---------------------------------------------------------------- review queue */
export async function reviewQueuePage() {
  const { data } = await run(sb.from('v_my_review_queue').select('*').order('submitted_at'));
  const mine = state.roles.map((r) => humanize(r.role.replace('_admin', '')) + (r.organizational_units ? ' · ' + r.organizational_units.name : '')).join(', ');
  return h('div', pageHeader('Review queue', `Applications waiting for a decision from you. You review as: ${mine}.`),
    data.length ? tableOf(['Applicant', 'Type', 'Level', 'Waiting', 'Submitted'], data.map((a) => ({ raw: a, cells: [h('b', a.applicant_name), typeText(a.membership_type), humanize(a.current_approval_level), ago(a.submitted_at), fmtDate(a.submitted_at)] })), { onRowClick: (r) => openApp(r.raw) })
      : card(null, emptyState('Your queue is clear', 'New applications at your level will show up here.')));
}

/* ---------------------------------------------------------------- all applications in scope */
export function applicationsPage() {
  const status = select([{ value: '', label: 'All except drafts' }, ...['submitted', 'under_review', 'approved', 'rejected', 'withdrawn'].map((s) => ({ value: s, label: STATUS_TEXT[s] }))], '', { 'aria-label': 'Status' });
  const q = h('input', { type: 'search', placeholder: 'Search by application number', 'aria-label': 'Search' });
  return h('div', pageHeader('Applications', 'Every application inside the units you administer.'), listView({
    controls: [status, q],
    fetchPage: async (page) => {
      let qb = sb.from('membership_applications').select(`*, ${EMBED}, unit:organizational_units!registration_unit_id(name)`, { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
      qb = status.value ? qb.eq('application_status', status.value) : qb.neq('application_status', 'draft');
      if (q.value.trim()) qb = qb.ilike('application_number', `%${q.value.trim()}%`);
      const { data, count } = await run(qb); return { rows: data, total: count };
    },
    headers: ['Applicant', 'Number', 'Type', 'Ward', 'Status', 'Stage', 'Submitted'],
    toRow: (a) => ({ cells: [h('b', applicantLabel(a)), a.application_number, typeText(a.membership_type), a.unit?.name, badgeFor(a.application_status), a.current_approval_level ? humanize(a.current_approval_level) : '—', fmtDate(a.submitted_at)] }),
    onRowClick: openApp, empty: ['No applications found', 'Try a different filter.'],
  }));
}

/* ---------------------------------------------------------------- memberships */
export function membershipsPage() {
  const status = select([{ value: '', label: 'All statuses' }, ...['active', 'suspended', 'expired', 'terminated'].map((s) => ({ value: s, label: humanize(s) }))], '', { 'aria-label': 'Status' });
  const nat = isNational();
  return h('div', pageHeader('Memberships', nat ? 'Approved members. As a Party HQ administrator you can suspend, reinstate or terminate.' : 'Approved members inside your units.'), listView({
    controls: [status],
    fetchPage: async (page) => {
      let qb = sb.from('memberships').select(`*, ${EMBED}`, { count: 'exact' }).order('approved_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
      if (status.value) qb = qb.eq('membership_status', status.value);
      const { data, count } = await run(qb); return { rows: data, total: count };
    },
    headers: ['Number', 'Member', 'Type', 'Status', 'Approved', nat ? { label: '', right: true } : 'Reason'],
    toRow: (m) => ({ cells: [h('b', m.membership_number), applicantLabel(m), typeText(m.membership_type), badgeFor(m.membership_status), fmtDate(m.approved_at),
      nat ? h('button', { class: 'btn small', type: 'button', onclick: (e) => { e.stopPropagation(); statusDialog(m); } }, 'Change status') : (m.status_reason || '—')] }),
    onRowClick: (m) => navigate('/applications/' + m.application_id), empty: ['No memberships yet', 'Members appear here after Party HQ approval.'],
  }));
}
function statusDialog(m) {
  const sel = select(['active', 'suspended', 'expired', 'terminated'], m.membership_status); const reason = h('textarea', { placeholder: 'Required for suspend and terminate.' }); const ok = h('button', { class: 'btn primary', type: 'button' }, 'Save status');
  const dlg = openModal({ title: `Change status · ${m.membership_number}`, body: [field('New status', sel), field('Reason', reason)], actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => { await rpc('set_membership_status', { p_membership_id: m.id, p_status: sel.value, p_reason: reason.value }); dlg.close(); toast('Membership status updated.', 'success'); render(); });
}

/* ---------------------------------------------------------------- administrators */
export async function adminsPage({ query }) {
  const tab = query.tab === 'invites' ? 'invites' : 'admins';
  const head = pageHeader('Administrators', 'People who review applications and manage units, and the invitations still open.', h('button', { class: 'btn primary', type: 'button', onclick: inviteDialog }, 'Invite administrator'));
  const tabs = h('div', { class: 'tabs' }, h('a', { href: '#/admins', class: tab === 'admins' ? 'active' : null }, 'Current'), h('a', { href: '#/admins?tab=invites', class: tab === 'invites' ? 'active' : null }, 'Invitations'));
  if (tab === 'invites') {
    const { data } = await run(sb.from('admin_invitations').select('id,email,role,access,status,expires_at,created_at,organizational_units(name),inviter:profiles!invited_by(full_name)').order('created_at', { ascending: false }).limit(100));
    const st = (i) => (i.status === 'pending' && new Date(i.expires_at) < new Date() ? 'expired' : i.status);
    return h('div', head, tabs, data.length ? tableOf(['Email', 'Role', 'Can do', 'Unit', 'Invited by', 'Expires', 'Status'], data.map((i) => ({ cells: [i.email, ROLE_LABEL[i.role], ACCESS_LABEL[i.access || 'full'], i.organizational_units?.name, i.inviter?.full_name || '—', fmtDate(i.expires_at), badge(st(i))] })))
      : card(null, emptyState('No invitations', 'Invite someone and they will appear here.')));
  }
  const { data } = await run(sb.from('admin_role_assignments').select('*, organizational_units(id,name,unit_type), profiles!user_id(full_name,email)').is('revoked_at', null).order('assigned_at', { ascending: false }).limit(200));
  const revoke = (a) => async (ev) => {
    const reason = await promptDialog({ title: 'Remove this role?', label: 'Reason (optional)', confirmText: 'Remove role', danger: true }); if (reason === null) return;
    withBusy(ev.currentTarget, async () => { await rpc('revoke_admin_role', { p_assignment_id: a.id, p_reason: reason }); toast('Role removed.', 'success'); render(); });
  };
  return h('div', head, tabs, tableOf(['Person', 'Role', 'Can do', 'Unit', 'Since', { label: '', right: true }], data.map((a) => ({ cells: [h('div', h('b', a.profiles?.full_name || 'Administrator'), h('div', { class: 'muted small' }, a.profiles?.email || '')), ROLE_LABEL[a.role], ACCESS_LABEL[a.access || 'full'], a.organizational_units?.name, fmtDate(a.assigned_at),
    a.user_id === state.user.id ? h('span', { class: 'muted small' }, 'You') : h('button', { class: 'btn small', type: 'button', onclick: revoke(a) }, 'Remove')] }))));
}

async function inviteDialog() {
  const { data: perms } = await run(sb.from('admin_invite_permissions').select('*'));
  const roots = {}; // invitee role -> units I may invite into
  for (const r of state.roles) for (const p of perms.filter((x) => x.inviter_role === r.role)) (roots[p.invitee_role] ||= []).push(r.organizational_units);
  const roles = Object.keys(roots);
  if (!roles.length) return toast('Your role cannot invite other administrators.', 'error');
  const email = h('input', { type: 'email', required: true, placeholder: 'name@example.org' });
  const roleSel = select(roles.map((r) => ({ value: r, label: ROLE_LABEL[r] })), roles[0]);
  const accessSel = select(Object.entries(ACCESS_LABEL).map(([value, label]) => ({ value, label })), 'full');
  const accessHelp = h('p', { class: 'hint' }, ACCESS_HELP.full); accessSel.addEventListener('change', () => { accessHelp.textContent = ACCESS_HELP[accessSel.value]; });
  const slot = h('div', { class: 'stack' }); let unitId = null; let rendered = 0;
  async function drawPicker() {
    const my = ++rendered; unitId = null; const role = roleSel.value;
    const uniq = [...new Map(roots[role].map((u) => [u.id, u])).values()];
    const p = unitPicker({ options: uniq, targetType: ROLE_LEVEL[role], onChange: (v) => { unitId = v; } }); await p.ready; if (my === rendered) slot.replaceChildren(p.el);
  }
  roleSel.addEventListener('change', drawPicker); await drawPicker();
  const send = h('button', { class: 'btn primary', type: 'button' }, 'Send invitation');
  const out = h('div');
  const dlg = openModal({ title: 'Invite an administrator', body: [field('Email', email), field('Level', roleSel), slot, field('What they can do', accessSel), accessHelp, out, h('p', { class: 'hint' }, 'They get a private link by email, or you copy it and send it yourself if email is not set up. It works once, for this email only, and expires in 7 days.')],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close'), send] });
  send.onclick = () => withBusy(send, async () => {
    if (!email.value.trim() || !unitId) { toast('Enter an email and choose the unit.', 'error'); return; }
    const { data, error } = await sb.functions.invoke('create-admin-invitation', { body: { email: email.value.trim(), role: roleSel.value, unit_id: unitId, access: accessSel.value } });
    if (error) { let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch { /* keep generic message */ } throw new Error(msg); }
    const link = data?.demo_link || data?.link;
    if (link) { out.replaceChildren(callout('ok', h('b', 'Invitation created. '), data?.demo_link ? 'Demo mode sends no email. Open this link after signing up with that address:' : `No email was sent. Copy this private link and send it to ${email.value.trim()} yourself, for example on WhatsApp. It works once, only for that email address.`, h('div', { class: 'gap' }), h('input', { readonly: true, value: link, onfocus: (e) => e.target.select() }), h('div', { class: 'gap' }), h('button', { class: 'btn small', type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(link); e.target.textContent = 'Copied'; } catch { /* the field above can be selected by hand */ } } }, 'Copy link'))); send.remove(); render(); }
    else { toast(`Invitation sent to ${email.value.trim()}.`, 'success'); dlg.close(); render(); }
  });
}

/* ---------------------------------------------------------------- party structure */
export async function structurePage({ params }) {
  const nat = await getNational();
  const unit = params.id ? await getUnit(params.id) : nat;
  if (!unit) return emptyState('Unit not found', 'It may have been removed.', h('a', { class: 'btn', href: '#/structure' }, 'Back to the top'));
  const chain = await unitChain(unit.id); const kids = await loadChildren(unit.id, { activeOnly: false }); const ct = childType(unit.unit_type);
  const crumbs = h('div', { class: 'crumbs' }, chain.map((u, i) => [i ? h('span', '/') : null, i === chain.length - 1 ? h('b', u.name) : h('a', { href: '#/structure' + (u.unit_type === 'national' ? '' : '/' + u.id) }, u.unit_type === 'national' ? 'Party' : u.name)]));
  const add = ct ? h('button', { class: 'btn primary', type: 'button', onclick: () => unitDialog(null, ct, unit) }, `Add ${typeLabel(ct).toLowerCase()}`) : null;
  const toggle = (u) => async (e) => { e.stopPropagation(); const to = u.status === 'active' ? 'inactive' : 'active';
    if (to === 'inactive' && !(await confirmDialog({ title: `Deactivate ${u.name}?`, message: 'People can no longer register at this unit. Existing members are not affected.', confirmText: 'Deactivate', danger: true }))) return;
    withBusy(e.currentTarget, async () => { await run(sb.from('organizational_units').update({ status: to }).eq('id', u.id)); clearUnitCache(); toast(`${u.name} ${to === 'active' ? 'activated' : 'deactivated'}.`, 'success'); render(); }); };
  return h('div', crumbs, pageHeader(unit.unit_type === 'national' ? 'Party structure' : unit.name, unit.unit_type === 'national' ? 'Counties, constituencies and wards. Applications are approved up this tree, from ward to Party HQ.' : `${typeLabel(unit.unit_type)} · ${unit.unit_code}`, add),
    ct ? (kids.length ? tableOf(['Name', 'Code', 'Status', { label: '', right: true }], kids.map((u) => ({ raw: u, cells: [h('b', u.name), u.unit_code, badge(u.status),
      h('div', { class: 'actions end' }, h('button', { class: 'btn small', onclick: (e) => { e.stopPropagation(); unitDialog(u, ct, unit); } }, 'Rename'), h('button', { class: 'btn small', onclick: toggle(u) }, u.status === 'active' ? 'Deactivate' : 'Activate'))] })),
      { onRowClick: ct !== 'branch' || true ? (r) => (r.raw.unit_type !== 'branch' ? navigate('/structure/' + r.raw.id) : null) : null })
      : card(null, emptyState(`No ${typeLabel(ct).toLowerCase()} units yet`, `Add the first ${typeLabel(ct).toLowerCase()} under ${unit.name}.`)))
      : card(null, h('p', 'Wards are where members register. Branches are optional and not used for approvals.')));
}
function unitDialog(u, type, parent) {
  const name = h('input', { required: true, value: u?.name || '' }); const code = h('input', { required: true, value: u?.unit_code || '', disabled: !!u, placeholder: 'e.g. BR-0123' });
  const ok = h('button', { class: 'btn primary', type: 'button' }, u ? 'Save name' : `Add ${typeLabel(type).toLowerCase()}`);
  const dlg = openModal({ title: u ? `Rename ${u.name}` : `Add ${typeLabel(type).toLowerCase()} to ${parent.name}`, body: [field('Name', name), field('Unit code', code, u ? 'Codes cannot change.' : 'Must be unique across the party.')], actions: [h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), ok] });
  ok.onclick = () => withBusy(ok, async () => {
    if (!name.value.trim() || !code.value.trim()) throw new Error('Name and code are required.');
    if (u) await run(sb.from('organizational_units').update({ name: name.value.trim() }).eq('id', u.id));
    else await run(sb.from('organizational_units').insert({ name: name.value.trim(), unit_type: type, parent_unit_id: parent.id, unit_code: code.value.trim() }));
    clearUnitCache(); dlg.close(); toast(u ? 'Name saved.' : 'Unit added.', 'success'); render();
  });
}

/* ---------------------------------------------------------------- settings */
export async function settingsPage() {
  const { data } = await run(sb.from('system_settings').select('*').order('key'));
  const LABEL = { membership_number_prefix: 'Membership number prefix', membership_number_padding: 'Membership number length', membership_validity_months: 'Membership validity (months)', admin_invitation_expiry_hours: 'Invitation expiry (hours)', require_documents_on_submit: 'Require documents before submitting' };
  return h('div', pageHeader('Settings', 'Rules that apply across the whole portal. Changes are logged.'), data.map((s) => {
    const t = typeof s.value; let ctl;
    if (t === 'boolean') ctl = select([{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }], String(s.value));
    else ctl = h('input', { type: t === 'number' ? 'number' : 'text', min: t === 'number' ? 0 : null, value: s.value });
    const btn = h('button', { class: 'btn primary', type: 'button' }, 'Save');
    btn.onclick = () => withBusy(btn, async () => {
      const v = t === 'boolean' ? ctl.value === 'true' : t === 'number' ? Number(ctl.value) : ctl.value.trim();
      if (t === 'number' && (ctl.value === '' || Number.isNaN(v) || v < 0)) throw new Error('Enter a number that is zero or more.');
      if (t === 'string' && !v) throw new Error('This cannot be empty.');
      await run(sb.from('system_settings').update({ value: v }).eq('key', s.key)); toast(`${LABEL[s.key] || s.key} saved.`, 'success');
    });
    return h('section', { class: 'card setting' }, h('div', { class: 'grow' }, h('h3', LABEL[s.key] || s.key), h('p', { class: 'muted small' }, s.description), h('div', { class: 'muted small' }, `Last changed ${fmtDate(s.updated_at)}`)), h('div', { class: 'ctl' }, ctl, btn));
  }));
}

/* ---------------------------------------------------------------- audit log */
export function auditPage() {
  const act = h('input', { type: 'search', placeholder: 'Filter by action, e.g. decide', 'aria-label': 'Action' });
  return h('div', pageHeader('Audit log', 'A permanent record of sensitive actions. It cannot be edited or deleted.'), listView({
    controls: [act],
    fetchPage: async (page) => {
      let qb = sb.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
      if (act.value.trim()) qb = qb.ilike('action', `%${act.value.trim()}%`);
      const { data, count } = await run(qb);
      const ids = [...new Set(data.map((r) => r.actor_user_id).filter(Boolean))];
      const names = {}; if (ids.length) { const { data: ps } = await run(sb.from('profiles').select('id,full_name,email').in('id', ids)); ps.forEach((p) => { names[p.id] = p.full_name || p.email; }); }
      return { rows: data.map((r) => ({ ...r, actor: names[r.actor_user_id] || (r.actor_user_id ? 'Unknown user' : 'System') })), total: count };
    },
    headers: ['When', 'Who', 'Action', 'Target'],
    toRow: (r) => ({ cells: [fmtDateTime(r.created_at), r.actor, h('code', r.action), [r.target_table, r.target_id].filter(Boolean).join(' · ') || '—'] }),
    onRowClick: (r) => openModal({ title: humanize(r.action), wide: true, body: [h('p', { class: 'muted small' }, `${r.actor} · ${fmtDateTime(r.created_at)}${r.request_context?.ip ? ' · ' + r.request_context.ip : ''}`), h('pre', { class: 'json' }, JSON.stringify(r.metadata, null, 2))] }),
    empty: ['No log entries', 'Nothing matches that filter.'],
  }));
}
