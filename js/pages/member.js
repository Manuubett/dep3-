import { sb, run, rpc } from '../supabase.js';
import { state, isAdmin } from '../state.js';
import { navigate, render } from '../router.js';
import { getNational, loadChildren, unitPicker, unitChain, unitPathLabel } from '../units.js';
import { h, card, field, kv, pageHeader, badge, fmtDate, fmtDateTime, personName, applicantLabel, toast, withBusy, confirmDialog, promptDialog,
  emptyState, fileSize, humanize, select, icon } from '../ui.js';
import { approvalChain, statusLine, typeText, callout, STATUS_TEXT } from '../widgets.js';

const APP_COLS = '*, individual_members(first_name,middle_name,last_name), organizations(organization_name)';
const OPEN = ['draft', 'submitted', 'under_review'];
const ORG_TYPES = ['Community-based organisation', 'Non-governmental organisation', 'Youth group', 'Women group', 'Faith-based organisation', 'Professional association', 'Company', 'Other'];
const DOC_TYPES = ['National ID (front and back)', 'Passport photo', 'Organisation registration certificate', 'Authorization letter', 'Other'];

const badgeFor = (s) => h('span', { class: 'badge b-' + s }, STATUS_TEXT[s] || humanize(s));

/* ---------------------------------------------------------------- overview */
export async function dashboardPage() {
  const uid = state.user.id;
  const first = (state.profile?.full_name || '').split(' ')[0] || 'there';
  const { data: apps } = await run(sb.from('membership_applications').select(APP_COLS).eq('applicant_user_id', uid).order('created_at', { ascending: false }));
  const approvedIds = apps.filter((a) => a.application_status === 'approved').map((a) => a.id);
  const [notes, ms, queue] = await Promise.all([
    run(sb.from('notifications').select('*').eq('recipient_user_id', uid).order('created_at', { ascending: false }).limit(4)),
    approvedIds.length ? run(sb.from('memberships').select('*').in('application_id', approvedIds).in('membership_status', ['active', 'suspended'])) : { data: [] },
    isAdmin() ? run(sb.from('v_my_review_queue').select('application_id', { count: 'exact', head: true })) : { count: 0 },
  ]);
  const open = apps.find((a) => OPEN.includes(a.application_status));
  const last = apps[0];
  const nodes = [pageHeader(`Hello, ${first}`, state.hasMembership ? 'Your membership is active.' : 'Here is where your membership stands.')];

  if (queue.count) nodes.push(h('section', { class: 'card nudge' }, h('div', h('h2', `${queue.count} application${queue.count === 1 ? '' : 's'} waiting for your review`), h('p', { class: 'muted' }, 'These are at your level and need a decision.')),
    h('a', { class: 'btn primary', href: '#/review' }, 'Open review queue')));

  for (const m of ms.data) {
    nodes.push(h('section', { class: 'membership-card' },
      h('div', { class: 'small' }, m.membership_type === 'organization' ? 'Organisation member' : 'Party member'),
      h('div', { class: 'num' }, m.membership_number),
      h('div', { class: 'row-between' }, badgeFor(m.membership_status), h('span', { class: 'small' }, `Member since ${fmtDate(m.approved_at)}${m.expiry_date ? ` · Renew by ${fmtDate(m.expiry_date)}` : ''}`)),
      m.status_reason ? h('p', { class: 'small' }, 'Reason: ' + m.status_reason) : null));
  }

  if (open) {
    const { data: tl } = await run(sb.from('v_application_timeline').select('*').eq('application_id', open.id).order('created_at'));
    nodes.push(card('Your application',
      h('div', { class: 'row-between' }, h('div', h('b', applicantLabel(open)), h('div', { class: 'muted small' }, `${open.application_number} · ${typeText(open.membership_type)}`)), badgeFor(open.application_status)),
      h('div', { class: 'gap' }), approvalChain(open, tl), h('p', { class: 'status-line' }, statusLine(open)),
      h('a', { class: 'btn primary', href: '#/applications/' + open.id }, open.application_status === 'draft' ? 'Continue your application' : 'View application')));
  } else if (!state.hasMembership) {
    if (last?.application_status === 'rejected') {
      const { data: tl } = await run(sb.from('v_application_timeline').select('*').eq('application_id', last.id).eq('decision', 'rejected'));
      nodes.push(callout('bad', h('b', 'Your last application was not approved. '), tl[0]?.comments || '', h('div', { class: 'gap' }),
        h('a', { class: 'btn small', href: '#/applications/' + last.id }, 'See details'), ' ', h('a', { class: 'btn small primary', href: '#/apply' }, 'Apply again')));
    } else nodes.push(applyChoices());
  }

  nodes.push(card('Recent notifications',
    notes.data.length ? h('ul', { class: 'list' }, notes.data.map((n) => h('li', { class: n.read_at ? null : 'unread' }, h('div', { class: 'grow' }, h('div', n.title), h('div', { class: 'muted small' }, n.message)), h('span', { class: 'muted small' }, fmtDate(n.created_at)))))
      : h('p', { class: 'muted' }, 'Nothing yet. We will tell you when your application moves.'),
    notes.data.length ? h('a', { class: 'small', href: '#/notifications' }, 'See all notifications') : null));
  return h('div', nodes);
}

function applyChoices() {
  return h('div', { class: 'grid two' },
    h('a', { class: 'choice', href: '#/apply/individual' }, h('h3', 'Join as an individual'), h('p', 'For one person. You will need your branch and a copy of your ID.'), h('span', { class: 'btn primary' }, 'Start application')),
    h('a', { class: 'choice', href: '#/apply/organization' }, h('h3', 'Register an organisation'), h('p', 'For groups, associations and companies. A representative applies on its behalf.'), h('span', { class: 'btn' }, 'Start application')));
}

export async function applyChoosePage() {
  if (state.hasMembership) return emptyState('You already hold a membership', 'There is nothing more to apply for.', h('a', { class: 'btn', href: '#/' }, 'Back to overview'));
  const { data } = await run(sb.from('membership_applications').select('id').eq('applicant_user_id', state.user.id).in('application_status', OPEN).limit(1));
  if (data.length) return emptyState('You already have an open application', 'Finish or withdraw it before starting another.', h('a', { class: 'btn primary', href: '#/applications/' + data[0].id }, 'Open application'));
  return h('div', pageHeader('Apply for membership', 'Choose who is joining.'), applyChoices());
}

/* ---------------------------------------------------------------- apply */
export async function applyFormPage({ params }) {
  const kind = params.kind === 'organization' ? 'organization' : 'individual';
  if (state.hasMembership) return navigate('/', { replace: true });
  const nat = await getNational();
  const counties = await loadChildren(nat.id);
  const m = state.member;
  const initialPath = m ? (await unitChain(m.registration_unit_id)).slice(1).map((u) => u.id) : [];
  let unitId = null;
  const picker = unitPicker({ options: counties, targetType: 'branch', initialPath, onChange: (v) => { unitId = v; } });
  await picker.ready;

  const fullName = (state.profile?.full_name || '').split(' ');
  const f = {
    first: h('input', { required: true, value: m?.first_name ?? fullName[0] ?? '', autocomplete: 'given-name' }),
    middle: h('input', { value: m?.middle_name ?? '', autocomplete: 'additional-name' }),
    last: h('input', { required: true, value: m?.last_name ?? fullName.slice(1).join(' '), autocomplete: 'family-name' }),
    phone: h('input', { required: true, type: 'tel', value: m?.phone_number ?? state.profile?.phone_number ?? '', autocomplete: 'tel' }),
    email: h('input', { required: true, type: 'email', value: m?.email ?? state.profile?.email ?? '', autocomplete: 'email' }),
  };
  const personal = [field('First name', f.first), field('Middle name (optional)', f.middle), field('Last name', f.last), field('Phone number', f.phone), field('Email', f.email)];
  const branch = h('fieldset', { class: 'full' }, h('legend', 'Your branch'), h('p', { class: 'hint' }, 'Pick where you live or want to be active. Your application is first reviewed by this branch.'), h('div', { class: 'form-grid' }, picker.el));
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Save and continue');
  const personalArgs = () => ({ p_first_name: f.first.value, p_middle_name: f.middle.value, p_last_name: f.last.value, p_phone_number: f.phone.value, p_email: f.email.value, p_registration_unit_id: unitId });
  const need = () => { if (!unitId) { toast('Choose your branch all the way down to the branch.', 'error'); return false; } return true; };

  let body; let submit;
  if (kind === 'individual') {
    body = [h('fieldset', { class: 'full' }, h('legend', 'About you'), h('div', { class: 'form-grid' }, personal)), branch];
    submit = async () => rpc('start_individual_application', personalArgs());
  } else {
    const o = { name: h('input', { required: true }), type: select(ORG_TYPES, ORG_TYPES[0]), reg: h('input'), postal: h('input'), phys: h('input'), email: h('input', { type: 'email', required: true }), phone: h('input', { type: 'tel', required: true }), role: h('input', { required: true, placeholder: 'e.g. Chairperson' }) };
    body = [h('fieldset', { class: 'full' }, h('legend', 'The organisation'), h('div', { class: 'form-grid' }, field('Organisation name', o.name), field('Type', o.type), field('Registration number (optional)', o.reg),
      field('Organisation email', o.email), field('Organisation phone', o.phone), field('Postal address', o.postal), field('Physical address', o.phys))),
    h('fieldset', { class: 'full' }, h('legend', 'You, as the primary representative'), h('div', { class: 'form-grid' }, personal, field('Your role in the organisation', o.role))), branch];
    submit = async () => {
      await rpc('ensure_member_profile', { p_first_name: f.first.value, p_middle_name: f.middle.value, p_last_name: f.last.value, p_phone_number: f.phone.value, p_email: f.email.value, p_registration_unit_id: unitId });
      return rpc('start_organization_application', { p_organization_name: o.name.value, p_organization_type: o.type.value, p_registration_number: o.reg.value, p_postal_address: o.postal.value,
        p_physical_address: o.phys.value, p_email: o.email.value, p_phone_number: o.phone.value, p_registration_unit_id: unitId, p_representative_role: o.role.value });
    };
  }
  const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); if (!need()) return;
    withBusy(btn, async () => { const id = await submit(); toast('Draft saved. Add your documents, then submit.', 'success'); const { loadContext } = await import('../state.js'); await loadContext(); navigate('/applications/' + id); }); } }, body, h('div', { class: 'actions' }, btn, h('a', { class: 'btn ghost', href: '#/apply' }, 'Cancel')));
  return h('div', pageHeader(kind === 'individual' ? 'Join as an individual' : 'Register an organisation', 'It saves as a draft first. Nothing is sent for review until you submit.'), h('div', { class: 'card' }, form));
}

/* ---------------------------------------------------------------- application detail (members and administrators) */
export async function applicationDetailPage({ params }) {
  const id = params.id;
  const { data: app } = await run(sb.from('membership_applications')
    .select('*, individual_members(id,first_name,middle_name,last_name,phone_number,email), organizations(*)').eq('id', id).maybeSingle());
  if (!app) return emptyState('Application not found', 'It may not exist, or it is outside your scope.', h('a', { class: 'btn', href: '#/' }, 'Back to overview'));
  const [tl, docs, reps, q, chain] = await Promise.all([
    run(sb.from('v_application_timeline').select('*').eq('application_id', id).order('created_at')),
    run(sb.from('documents').select('*').eq('application_id', id).is('deleted_at', null).order('uploaded_at', { ascending: false })),
    app.organization_id ? run(sb.from('organization_representatives').select('*, individual_members(first_name,last_name,email)').eq('organization_id', app.organization_id).order('created_at')) : { data: [] },
    isAdmin() ? run(sb.from('v_my_review_queue').select('application_id').eq('application_id', id).maybeSingle()) : { data: null },
    unitChain(app.registration_unit_id),
  ]);
  const mine = app.applicant_user_id === state.user.id;
  const subject = app.individual_members || app.organizations;
  const back = isAdmin() && !mine ? ['#/review', 'Review queue'] : ['#/', 'Overview'];
  const nodes = [h('div', { class: 'crumbs' }, h('a', { href: back[0] }, back[1]), h('span', '/'), h('span', app.application_number))];
  const actions = [];
  const again = () => render();

  if (mine && app.application_status === 'draft') {
    const b = h('button', { class: 'btn primary', type: 'button', onclick: () => withBusy(b, async () => { await rpc('submit_application', { p_application_id: id }); toast('Submitted for branch review.', 'success'); again(); }) }, 'Submit for review');
    actions.push(b);
  }
  if (mine && OPEN.includes(app.application_status)) {
    const b = h('button', { class: 'btn', type: 'button', onclick: async () => { if (await confirmDialog({ title: 'Withdraw this application?', message: 'You can apply again later, but this application will be closed.', confirmText: 'Withdraw', danger: true }))
      withBusy(b, async () => { await rpc('withdraw_application', { p_application_id: id }); toast('Application withdrawn.', 'success'); const { loadContext } = await import('../state.js'); await loadContext(); again(); }); } }, 'Withdraw');
    actions.push(b);
  }
  nodes.push(pageHeader(applicantLabel(app), `${app.application_number} · ${typeText(app.membership_type)}`, [badgeFor(app.application_status), ...actions]));

  const rejected = tl.data.find((t) => t.decision === 'rejected');
  if (rejected) nodes.push(callout('bad', h('b', `Not approved at the ${rejected.approval_level} level. `), rejected.comments || 'No reason recorded.',
    mine ? [h('div', { class: 'gap' }), h('a', { class: 'btn small primary', href: '#/apply' }, 'Apply again')] : null));

  nodes.push(card('Approval path', approvalChain(app, tl.data), h('p', { class: 'status-line' }, statusLine(app))));

  if (q.data) {
    const note = h('textarea', { placeholder: 'Add a comment. Required if you reject.' });
    const decide = (d) => async (ev) => {
      if (d === 'rejected' && !note.value.trim()) { toast('Write a reason before rejecting.', 'error'); note.focus(); return; }
      if (!(await confirmDialog({ title: d === 'approved' ? 'Approve this application?' : 'Reject this application?', message: d === 'approved' ? `It will move to ${app.current_approval_level === 'national' ? 'final membership' : 'the next level'}.` : 'The applicant will be told it was not approved, with your reason.', confirmText: d === 'approved' ? 'Approve' : 'Reject', danger: d === 'rejected' }))) return;
      withBusy(ev.currentTarget, async () => { const s = await rpc('decide_application', { p_application_id: id, p_decision: d, p_comments: note.value }); toast(s === 'approved' ? 'Approved. Membership created.' : s === 'rejected' ? 'Rejected.' : 'Approved and passed to the next level.', 'success'); navigate('/review'); });
    };
    nodes.push(h('section', { class: 'card decision' }, h('h2', `Your decision at the ${app.current_approval_level} level`), h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Comment'), note),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: decide('approved') }, 'Approve'), h('button', { class: 'btn danger', type: 'button', onclick: decide('rejected') }, 'Reject'))));
  }

  const details = app.individual_members
    ? kv([['Name', personName(app.individual_members)], ['Phone', app.individual_members.phone_number], ['Email', app.individual_members.email]])
    : kv([['Organisation', subject.organization_name], ['Type', subject.organization_type], ['Registration number', subject.registration_number], ['Email', subject.email], ['Phone', subject.phone_number], ['Postal address', subject.postal_address], ['Physical address', subject.physical_address]]);
  nodes.push(h('div', { class: 'grid two' }, card('Applicant', details),
    card('Application', kv([['Branch', unitPathLabel(chain)], ['Started', fmtDate(app.created_at)], ['Submitted', fmtDateTime(app.submitted_at)], ['Decided', fmtDateTime(app.decided_at)]]))));

  nodes.push(documentsCard(app, docs.data, mine));
  if (app.organization_id) nodes.push(repsCard(app, reps.data, mine));

  const decided = tl.data.filter((t) => t.decision !== 'pending');
  if (decided.length) nodes.push(card('Decisions', h('ul', { class: 'list' }, decided.map((t) => h('li', h('div', { class: 'grow' }, h('b', humanize(t.approval_level) + ' · ' + t.unit_name), h('div', { class: 'small' }, t.comments || 'No comment'),
    h('div', { class: 'muted small' }, `${t.reviewer_name || 'Administrator'} · ${fmtDateTime(t.decided_at)}`)), badge(t.decision))))));
  return h('div', nodes);
}

function documentsCard(app, docs, mine) {
  const canUpload = mine && OPEN.includes(app.application_status);
  const open = async (d) => { const { data, error } = await sb.storage.from(d.storage_bucket).createSignedUrl(d.storage_path, 60); if (error) return toast('Could not open that file.', 'error'); window.open(data.signedUrl, '_blank', 'noopener'); };
  const list = docs.length ? h('ul', { class: 'list' }, docs.map((d) => h('li', h('div', { class: 'grow' }, h('div', d.document_type), h('div', { class: 'muted small' }, `${d.original_filename || 'file'} · ${fileSize(d.size_bytes)} · ${fmtDate(d.uploaded_at)}`)),
    h('button', { class: 'btn small', type: 'button', onclick: () => open(d) }, 'View'))))
    : h('p', { class: 'muted' }, canUpload ? 'No documents yet. Add a clear copy of your national ID.' : 'No documents were uploaded.');
  const kids = [list];
  if (canUpload) {
    const type = select(DOC_TYPES, DOC_TYPES[0]); const file = h('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png', required: true });
    const btn = h('button', { class: 'btn', type: 'submit' }, icon('plus', 15), 'Upload');
    kids.push(h('form', { class: 'upload', onsubmit: (e) => { e.preventDefault(); const fl = file.files[0]; if (!fl) return;
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(fl.type)) return toast('Only PDF, JPG or PNG files are accepted.', 'error');
      if (fl.size > 10485760) return toast('That file is over 10 MB. Choose a smaller one.', 'error');
      withBusy(btn, async () => {
        const path = `${state.user.id}/${app.id}/${Date.now()}-${fl.name.replace(/[^\w.\-]+/g, '_')}`;
        const up = await sb.storage.from('dep-documents').upload(path, fl, { contentType: fl.type });
        if (up.error) throw new Error('Upload failed: ' + up.error.message);
        const ins = await sb.from('documents').insert({ application_id: app.id, document_type: type.value, storage_bucket: 'dep-documents', storage_path: path, original_filename: fl.name, mime_type: fl.type, size_bytes: fl.size, uploaded_by: state.user.id });
        if (ins.error) { await sb.storage.from('dep-documents').remove([path]); throw new Error(ins.error.message); }
        toast('Document uploaded.', 'success'); render();
      }); } }, field('Document type', type), field('File (PDF, JPG or PNG, up to 10 MB)', file), btn));
  }
  return card('Documents', ...kids);
}

function repsCard(app, reps, mine) {
  const iAmPrimary = reps.some((r) => r.is_primary && r.individual_member_id === state.member?.id && ['pending', 'authorized'].includes(r.authorization_status));
  const review = (r, status) => async (ev) => { withBusy(ev.currentTarget, async () => { await rpc('review_representative', { p_representative_id: r.id, p_status: status }); toast('Representative ' + status + '.', 'success'); render(); }); };
  const kids = [h('ul', { class: 'list' }, reps.map((r) => h('li', h('div', { class: 'grow' }, h('div', personName(r.individual_members) + (r.is_primary ? ' (primary)' : '')), h('div', { class: 'muted small' }, `${r.representative_role} · ${r.individual_members?.email || ''}`)),
    badge(r.authorization_status),
    isAdmin() && !mine && r.authorization_status === 'pending' ? [h('button', { class: 'btn small', onclick: review(r, 'authorized') }, 'Authorise'), h('button', { class: 'btn small', onclick: review(r, 'rejected') }, 'Reject')] : null,
    isAdmin() && !mine && r.authorization_status === 'authorized' ? h('button', { class: 'btn small', onclick: review(r, 'revoked') }, 'Revoke') : null)))];
  if (iAmPrimary && OPEN.includes(app.application_status)) {
    const email = h('input', { type: 'email', required: true, placeholder: 'their@email.org' }); const role = h('input', { required: true, placeholder: 'Role, e.g. Treasurer' }); const btn = h('button', { class: 'btn', type: 'submit' }, 'Add representative');
    kids.push(h('form', { class: 'upload', onsubmit: (e) => { e.preventDefault(); withBusy(btn, async () => { await rpc('add_organization_representative', { p_organization_id: app.organization_id, p_email: email.value.trim(), p_representative_role: role.value }); toast('Representative added.', 'success'); render(); }); } },
      field('Their email', email, 'They must already have a portal account.'), field('Role', role), btn));
  }
  return card('Representatives', ...kids);
}

/* ---------------------------------------------------------------- notifications */
export async function notificationsPage() {
  const { data } = await run(sb.from('notifications').select('*').eq('recipient_user_id', state.user.id).order('created_at', { ascending: false }).limit(100));
  const unread = data.filter((n) => !n.read_at).length;
  const markAll = h('button', { class: 'btn', type: 'button', disabled: !unread, onclick: () => withBusy(markAll, async () => { await run(sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('recipient_user_id', state.user.id).is('read_at', null)); render(); }) }, 'Mark all as read');
  const body = data.length ? h('ul', { class: 'list' }, data.map((n) => h('li', { class: n.read_at ? null : 'unread', onclick: async () => { if (!n.read_at) await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id); if (n.application_id) navigate('/applications/' + n.application_id); else render(); }, style: 'cursor:pointer' },
    n.read_at ? null : h('span', { class: 'dot', title: 'Unread' }), h('div', { class: 'grow' }, h('div', n.title), h('div', { class: 'muted small' }, n.message)), h('span', { class: 'muted small' }, fmtDateTime(n.created_at)))))
    : emptyState('No notifications', 'We will tell you here when something changes on your application.');
  return h('div', pageHeader('Notifications', unread ? `${unread} unread` : 'You are all caught up.', markAll), h('section', { class: 'card' }, body));
}
