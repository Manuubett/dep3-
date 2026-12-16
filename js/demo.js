// In-memory fake of the Supabase client, mirroring the DEP-PMS schema, its RLS rules and RPC functions.
// DEMO ONLY. Data resets on reload. Never used when real Supabase keys are configured.
const LEVELS = ['ward', 'constituency', 'county', 'national'];
const ROLE_LEVEL = { branch_admin: 'branch', ward_admin: 'ward', constituency_admin: 'constituency', county_admin: 'county', national_admin: 'national' };
const INVITE = { national_admin: ['national_admin', 'county_admin'], county_admin: ['constituency_admin'], constituency_admin: ['ward_admin'], ward_admin: ['branch_admin'] };
let n = 0;
const id = (p = 'x') => `${p}-${++n}`;
const ago = (d, h = 0) => new Date(Date.now() - d * 864e5 - h * 36e5).toISOString();
const err = (message, code) => Object.assign(new Error(message), { code });

function seed() {
  const U = [];
  const unit = (key, name, unit_type, parent, code) => { const u = { id: key, name, unit_type, parent_unit_id: parent, unit_code: code, status: 'active', created_at: ago(90) }; U.push(u); return u; };
  unit('nat', 'Devolution Empowerment Party - HQ', 'national', null, 'NAT');
  unit('c-nbi', 'Nairobi', 'county', 'nat', 'CTY-047'); unit('c-ksm', 'Kisumu', 'county', 'nat', 'CTY-042'); unit('c-msa', 'Mombasa', 'county', 'nat', 'CTY-001');
  unit('s-wst', 'Westlands', 'constituency', 'c-nbi', 'CST-274'); unit('s-ksr', 'Kasarani', 'constituency', 'c-nbi', 'CST-280'); unit('s-ksc', 'Kisumu Central', 'constituency', 'c-ksm', 'CST-203');
  unit('w-prk', 'Parklands/Highridge', 'ward', 's-wst', 'WRD-1357'); unit('w-ktr', 'Kitisuru', 'ward', 's-wst', 'WRD-1358'); unit('w-mwk', 'Mwiki', 'ward', 's-ksr', 'WRD-1380'); unit('w-mlm', 'Milimani', 'ward', 's-ksc', 'WRD-1110');
  unit('b-prc', 'Parklands Central', 'branch', 'w-prk', 'BR-0001'); unit('b-agk', 'Aga Khan Walk', 'branch', 'w-prk', 'BR-0002'); unit('b-ktm', 'Kitisuru Market', 'branch', 'w-ktr', 'BR-0003');
  unit('b-mwk', 'Mwiki Stage', 'branch', 'w-mwk', 'BR-0004'); unit('b-mlm', 'Milimani Estate', 'branch', 'w-mlm', 'BR-0005');

  const P = [
    ['u-wan', 'Wanjiru Kamau', 'wanjiru.kamau@example.org', '0712 345 678'], ['u-bri', 'Brian Mutua', 'brian.mutua@example.org', '0723 456 789'],
    ['u-pet', 'Peter Njoroge', 'peter.njoroge@example.org', '0734 567 890'], ['u-gra', 'Grace Achieng', 'grace.achieng@example.org', '0745 678 901'],
    ['u-sam', 'Samuel Kiprop', 'samuel.kiprop@example.org', '0756 789 012'], ['u-kyn', 'Faith Wambui', 'faith.wambui@example.org', '0767 890 123'],
    ['a-br', 'Hassan Abdi', 'branch.admin@example.org', '0700 000 001'], ['a-wd', 'Lucy Wekesa', 'ward.admin@example.org', '0700 000 002'],
    ['a-cs', 'Daniel Odhiambo', 'constituency.admin@example.org', '0700 000 003'], ['a-ct', 'Mercy Chebet', 'county.admin@example.org', '0700 000 004'],
    ['a-nt', 'Dr. Joseph Mwangi', 'national.admin@example.org', '0700 000 005'],
    ['a-sec', 'Esther Muthoni', 'secretary@example.org', '0700 000 006'], ['a-com', 'Kevin Mwenda', 'communication@example.org', '0700 000 007'],
    ['a-hqs', 'Grace Wambui', 'hq.secretary@example.org', '0700 000 008'],
  ].map(([i, full_name, email, phone_number]) => ({ id: i, full_name, email, phone_number, account_status: 'active', created_at: ago(60), updated_at: ago(60) }));

  const A = [['a-br', 'branch_admin', 'w-prk'], ['a-wd', 'ward_admin', 'w-prk'], ['a-cs', 'constituency_admin', 's-wst'], ['a-ct', 'county_admin', 'c-nbi'], ['a-nt', 'national_admin', 'nat'],
    ['a-sec', 'ward_admin', 'w-prk', 'secretary'], ['a-com', 'ward_admin', 'w-prk', 'communication'], ['a-hqs', 'national_admin', 'nat', 'secretary']]
    .map(([user_id, role, organizational_unit_id, access = 'full']) => ({ id: id('asg'), user_id, role, organizational_unit_id, access, assigned_by: 'a-nt', assigned_at: ago(50), revoked_at: null, revoked_by: null, revoke_reason: null }));

  const M = [['m-wan', 'u-wan', 'Wanjiru', null, 'Kamau', 'w-prk'], ['m-bri', 'u-bri', 'Brian', 'Otieno', 'Mutua', 'w-prk'], ['m-pet', 'u-pet', 'Peter', null, 'Njoroge', 'w-prk'],
    ['m-gra', 'u-gra', 'Grace', 'Atieno', 'Achieng', 'w-mlm'], ['m-sam', 'u-sam', 'Samuel', null, 'Kiprop', 'w-ktr'], ['m-kyn', 'u-kyn', 'Faith', null, 'Wambui', 'w-prk']]
    .map(([i, profile_id, first_name, middle_name, last_name, registration_unit_id]) => {
      const p = P.find((x) => x.id === profile_id);
      return { id: i, profile_id, first_name, middle_name, last_name, phone_number: p.phone_number, email: p.email, registration_unit_id, deleted_at: null, created_at: ago(40) };
    }).filter((m) => m.id !== 'm-bri'); // Brian is a brand-new sign-up with no member record yet

  const O = [{ id: 'o-kyn', organization_name: 'Kilimani Youth Network', organization_type: 'Community-based organisation', registration_number: 'CBO/2021/0457', postal_address: 'P.O. Box 1180-00100, Nairobi', physical_address: 'Argwings Kodhek Rd, Nairobi', email: 'info@kilimaniyouth.example.org', phone_number: '0720 111 222', registration_unit_id: 'w-prk', deleted_at: null, created_at: ago(5) }];
  const R = [{ id: 'r-1', organization_id: 'o-kyn', individual_member_id: 'm-kyn', representative_role: 'Chairperson', is_primary: true, authorization_document_id: null, authorization_status: 'pending', created_at: ago(5) }];

  let appNo = 0;
  const app = (i, user, type, subj, unit, status, level, sub, dec) => ({
    id: i, application_number: `APP-2026-${String(++appNo).padStart(6, '0')}`, applicant_user_id: user, membership_type: type,
    individual_member_id: type === 'individual' ? subj : null, organization_id: type === 'organization' ? subj : null, registration_unit_id: unit,
    current_approval_level: level, application_status: status, resubmitted_from_application_id: null, submitted_at: sub, decided_at: dec, created_at: sub || ago(1), updated_at: sub || ago(1),
  });
  const APPS = [
    app('ap-wan', 'u-wan', 'individual', 'm-wan', 'w-prk', 'under_review', 'ward', ago(6), null),
    app('ap-pet', 'u-pet', 'individual', 'm-pet', 'w-prk', 'submitted', 'ward', ago(1, 3), null),
    app('ap-gra', 'u-gra', 'individual', 'm-gra', 'w-mlm', 'approved', null, ago(30), ago(21)),
    app('ap-sam', 'u-sam', 'individual', 'm-sam', 'w-ktr', 'rejected', null, ago(14), ago(10)),
    app('ap-kyn', 'u-kyn', 'organization', 'o-kyn', 'w-prk', 'submitted', 'ward', ago(2), null),
  ];
  const ap = (application_id, approval_level, organizational_unit_id, reviewer_user_id, decision, comments, d) => ({ id: id('apr'), application_id, approval_level, organizational_unit_id, reviewer_user_id, decision, comments, decided_at: decision === 'pending' ? null : d, created_at: d || ago(1) });
  const APPR = [
    ap('ap-wan', 'ward', 'w-prk', null, 'pending', null, ago(5)),
    ap('ap-pet', 'ward', 'w-prk', null, 'pending', null, ago(1, 3)),
    ap('ap-gra', 'ward', 'w-mlm', 'a-wd', 'approved', null, ago(27)), ap('ap-gra', 'constituency', 's-ksc', 'a-cs', 'approved', null, ago(25)),
    ap('ap-gra', 'county', 'c-ksm', 'a-ct', 'approved', null, ago(23)), ap('ap-gra', 'national', 'nat', 'a-nt', 'approved', 'Welcome to the party.', ago(21)),
    ap('ap-sam', 'ward', 'w-ktr', 'a-wd', 'rejected', 'Supporting documents do not match the details given. Please resubmit with a clear copy of your ID.', ago(10)),
    ap('ap-kyn', 'ward', 'w-prk', null, 'pending', null, ago(2)),
  ];
  const MS = [{ id: 'ms-1', membership_number: 'DEP-2026-000001', membership_type: 'individual', individual_member_id: 'm-gra', organization_id: null, application_id: 'ap-gra', membership_status: 'active', status_reason: null, approved_at: ago(21), expiry_date: null, created_at: ago(21), updated_at: ago(21) }];
  const DOCS = [{ id: 'd-1', application_id: 'ap-wan', individual_member_id: null, organization_id: null, document_type: 'National ID (front and back)', storage_bucket: 'dep-documents', storage_path: 'u-wan/ap-wan/id.pdf', original_filename: 'national-id.pdf', mime_type: 'application/pdf', size_bytes: 482113, uploaded_by: 'u-wan', uploaded_at: ago(6), deleted_at: null }];
  const NOTES = [
    ['u-wan', 'application_progress', 'Application progressed', 'Your application APP-2026-000001 is now waiting for ward review.', 'ap-wan', ago(5), null],
    ['u-wan', 'application_submitted', 'Application submitted', 'Your application APP-2026-000001 was submitted for ward review.', 'ap-wan', ago(6), ago(6)],
  ].map(([recipient_user_id, notification_type, title, message, application_id, created_at, read_at]) => ({ id: id('nt'), recipient_user_id, notification_type, title, message, application_id, delivery_status: 'delivered', read_at, created_at }));
  const SET = [['membership_number_prefix', 'DEP', 'Prefix for membership numbers, e.g. DEP-2026-000001'], ['membership_number_padding', 6, 'Zero-padding length of the membership number counter'],
    ['membership_validity_months', 0, 'Months a membership stays valid after approval. 0 = no expiry'], ['admin_invitation_expiry_hours', 168, 'Hours before an admin invitation expires (default 7 days)'],
    ['require_documents_on_submit', false, 'If true, an application needs at least one document to be submitted']].map(([key, value, description]) => ({ key, value, description, updated_by: null, updated_at: ago(60) }));
  const PERM = Object.entries(INVITE).flatMap(([inviter_role, list]) => list.map((invitee_role) => ({ inviter_role, invitee_role })));
  PERM.push({ inviter_role: 'national_admin', invitee_role: 'national_admin' });
  const AUD = [['u-wan', 'submit_application', 'membership_applications', 'ap-wan', { application_number: 'APP-2026-000001' }, ago(6)], ['a-nt', 'decide_application', 'membership_applications', 'ap-gra', { level: 'national', decision: 'approved', resulting_status: 'approved' }, ago(21)]]
    .map(([actor_user_id, action, target_table, target_id, metadata, created_at], i) => ({ id: i + 1, actor_user_id, action, target_table, target_id, metadata, request_context: { ip: '197.232.0.14', user_agent: 'Demo' }, created_at }));
  const people = [['Purity Njiru','0725346292','w-prk','Parklands Primary'],['Sarah Njeru','0725707599','w-prk','Highridge Social Hall'],['Judy Maitha','0758356821','w-prk','Highridge Social Hall'],['Bernice Kariuki','0717152041','w-prk','Parklands Primary'],
    ['Jane Karimi','0724173306','w-ktr','Kitisuru Chief Camp'],['Narasy Kathuri','0710223084','w-ktr','Kitisuru Chief Camp'],['Lawrence Nguku','0790237332','w-ktr','Rianguu Primary'],['Sabastian Kithu','0768454033','w-mwk','St Joseph'],
    ['Noah Richard','0741108843','w-mwk','Kiametho'],['Samuel Nyaga','0757874644','w-mwk','Kaweru'],['Antony Mugambi','0791805699','w-mlm','Seven Forks'],['Wycliffe Magara','0729214733','w-mlm','Kabururi']];
  const CT = people.map(([full_name, ph, ward_id, polling_station], i) => ({ id: 'ct-' + i, full_name, phone: '+254' + ph.slice(1), ward_id, polling_station, consent_status: i === 6 ? 'opted_out' : 'unknown', opted_out_at: null, source: 'import', deleted_at: null, created_at: ago(3), updated_at: ago(3) }));
  const GRP = [['citizens','Citizens'],['members','Members'],['council','Council'],['board','Board'],['women','Women'],['youth','Youth']].map(([key, name]) => ({ key, name, created_by: null, created_at: ago(5) }));
  CT.forEach((c, i) => { c.groups = i % 3 === 0 ? ['women'] : i % 3 === 1 ? ['youth', 'members'] : ['citizens']; });
  return { contact_groups: GRP, contacts: CT, meetings: [], meeting_check_ins: [], staff_records: [], assets: [], event_records: [], sms_campaigns: [], sms_messages: [], profiles: P, system_settings: SET, organizational_units: U, admin_role_assignments: A, admin_invite_permissions: PERM, admin_invitations: [], individual_members: M, organizations: O, organization_representatives: R,
    membership_applications: APPS, documents: DOCS, membership_approvals: APPR, memberships: MS, notifications: NOTES, audit_logs: AUD };
}

export const DEMO_PERSONAS = [
  { email: 'wanjiru.kamau@example.org', name: 'Wanjiru Kamau', role: 'Member · application at ward review' },
  { email: 'brian.mutua@example.org', name: 'Brian Mutua', role: 'New applicant · nothing submitted yet' },
  { email: 'ward.admin@example.org', name: 'Lucy Wekesa', role: 'Ward administrator · Parklands/Highridge' },
  { email: 'constituency.admin@example.org', name: 'Daniel Odhiambo', role: 'Constituency administrator · Westlands' },
  { email: 'county.admin@example.org', name: 'Mercy Chebet', role: 'County administrator · Nairobi' },
  { email: 'national.admin@example.org', name: 'Dr. Joseph Mwangi', role: 'Party HQ administrator' },
  { email: 'secretary@example.org', name: 'Esther Muthoni', role: 'Secretary · Parklands/Highridge' },
  { email: 'hq.secretary@example.org', name: 'Grace Wambui', role: 'Party HQ Secretary' },
  { email: 'communication@example.org', name: 'Kevin Mwenda', role: 'Communication team · Parklands/Highridge' },
];

// Relationships used by embedded selects (many-to-one only).
const REL = {
  membership_applications: { individual_members: ['individual_members', 'individual_member_id'], organizations: ['organizations', 'organization_id'] },
  memberships: { individual_members: ['individual_members', 'individual_member_id'], organizations: ['organizations', 'organization_id'] },
  admin_role_assignments: { organizational_units: ['organizational_units', 'organizational_unit_id'] },
  admin_invitations: { organizational_units: ['organizational_units', 'organizational_unit_id'] },
  organization_representatives: { individual_members: ['individual_members', 'individual_member_id'] },
  meeting_check_ins: { contacts: ['contacts', 'contact_id'] },
  event_records: { organizational_units: ['organizational_units', 'unit_id'] },
  assets: { organizational_units: ['organizational_units', 'location_unit_id'] },
};

function splitTop(s) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++; if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function createDemoClient() {
  const db = seed();
  const listeners = new Set();
  let me = sessionStorage.getItem('dep_demo_uid');
  if (me && !db.profiles.some((p) => p.id === me)) me = null;
  const setMe = (v, ev) => { me = v; if (v) sessionStorage.setItem('dep_demo_uid', v); else sessionStorage.removeItem('dep_demo_uid'); listeners.forEach((cb) => cb(ev, sessionOf())); };
  const sessionOf = () => { const p = db.profiles.find((x) => x.id === me); return p ? { user: { id: p.id, email: p.email, user_metadata: {} } } : null; };

  /* ---- scope helpers (mirror the SQL helper functions) ---- */
  const unitById = (i) => db.organizational_units.find((u) => u.id === i);
  const within = (unit, root) => { let c = unit; let g = 0; while (c && g++ < 8) { if (c === root) return true; c = unitById(c)?.parent_unit_id; } return false; };
  const ancestorOfType = (unit, type) => { let c = unit; let g = 0; while (c && g++ < 8) { const u = unitById(c); if (u?.unit_type === type) return u.id; c = u?.parent_unit_id; } return null; };
  const profile = (i) => db.profiles.find((p) => p.id === i);
  const assignmentsOf = (u) => db.admin_role_assignments.filter((a) => a.user_id === u && !a.revoked_at && profile(u)?.account_status === 'active');
  const myAssign = () => (me ? assignmentsOf(me) : []);
  /* access levels (mirror access_allows / has_duty / can_access_unit_for in SQL) */
  const ALLOW = { review: ['full', 'secretary'], contacts: ['full', 'secretary', 'communication'], sms: ['full', 'communication'], records: ['full', 'secretary'], manage_admins: ['full'] };
  const allows = (a, d) => (ALLOW[d] || []).includes(a.access || 'full');
  const duty = (d) => myAssign().filter((a) => allows(a, d));
  const canFor = (unit, d) => duty(d).some((a) => within(unit, a.organizational_unit_id));
  const isNatFor = (d) => duty(d).some((a) => a.role === 'national_admin');
  const isNat = () => isNatFor('manage_admins');
  const isRec = () => isNatFor('records');
  const canAccess = (unit) => myAssign().some((a) => within(unit, a.organizational_unit_id));
  const canReview = (unit) => canFor(unit, 'review');
  const appVisible = (a) => a.applicant_user_id === me || canReview(a.registration_unit_id);
  const memberVisible = (m) => m.profile_id === me || canReview(m.registration_unit_id)
    || db.organization_representatives.some((r) => r.individual_member_id === m.id && orgVisible(db.organizations.find((o) => o.id === r.organization_id)));
  const orgVisible = (o) => !!o && (canReview(o.registration_unit_id) || db.organization_representatives.some((r) => r.organization_id === o.id && db.individual_members.find((m) => m.id === r.individual_member_id)?.profile_id === me && ['pending', 'authorized'].includes(r.authorization_status)));
  const appById = (i) => db.membership_applications.find((a) => a.id === i);
  const visible = {
    profiles: (r) => r.id === me || isNat(), system_settings: () => isNat(), organizational_units: () => !!me,
    admin_role_assignments: (r) => r.user_id === me || isNat() || canAccess(r.organizational_unit_id), admin_invite_permissions: () => myAssign().length > 0,
    admin_invitations: (r) => r.invited_by === me || isNat() || canAccess(r.organizational_unit_id),
    individual_members: memberVisible, organizations: orgVisible,
    organization_representatives: (r) => orgVisible(db.organizations.find((o) => o.id === r.organization_id)) || memberVisible(db.individual_members.find((m) => m.id === r.individual_member_id)),
    membership_applications: appVisible, membership_approvals: (r) => appVisible(appById(r.application_id)), memberships: (r) => appVisible(appById(r.application_id)),
    documents: (r) => r.uploaded_by === me || (r.application_id && appVisible(appById(r.application_id))),
    notifications: (r) => r.recipient_user_id === me, audit_logs: () => isNat(),
    contact_groups: () => duty('contacts').length > 0,
    contacts: (r) => !r.deleted_at && duty('contacts').length > 0 && (r.ward_id ? canFor(r.ward_id, 'contacts') : isNatFor('contacts')),
    meetings: (r) => duty('contacts').length > 0 && canFor(r.scope_unit_id, 'contacts'),
    assets: () => isRec(), staff_records: () => false, event_records: (r) => duty('contacts').length > 0 && canFor(r.unit_id, 'contacts'),
    meeting_check_ins: (r) => { const m = db.meetings.find((x) => x.id === r.meeting_id); return !!m && duty('contacts').length > 0 && canFor(m.scope_unit_id, 'contacts'); },
    sms_campaigns: (r) => (r.created_by === me && duty('sms').length > 0) || isNatFor('sms'), sms_messages: (r) => { const c = db.sms_campaigns.find((x) => x.id === r.campaign_id); return !!c && ((c.created_by === me && duty('sms').length > 0) || isNatFor('sms')); },
  };
  const nameOf = (a) => { const m = db.individual_members.find((x) => x.id === a.individual_member_id); const o = db.organizations.find((x) => x.id === a.organization_id); return m ? `${m.first_name} ${m.last_name}` : o?.organization_name; };

  const views = {
    v_meetings: () => db.meetings.filter(visible.meetings).map((m) => ({ ...m, ward_name: m.ward_id ? unitById(m.ward_id)?.name : 'All wards', group_name: db.contact_groups.find((g) => g.key === m.group_key)?.name,
      check_in_count: db.meeting_check_ins.filter((c) => c.meeting_id === m.id).length })),
    v_application_timeline: () => db.membership_approvals.filter((r) => appVisible(appById(r.application_id))).map((r) => ({
      application_id: r.application_id, approval_level: r.approval_level, organizational_unit_id: r.organizational_unit_id, unit_name: unitById(r.organizational_unit_id)?.name,
      decision: r.decision, comments: r.comments, decided_at: r.decided_at, created_at: r.created_at, reviewer_name: profile(r.reviewer_user_id)?.full_name ?? null })),
    v_my_review_queue: () => db.membership_applications.filter((a) => ['submitted', 'under_review'].includes(a.application_status)).flatMap((a) => {
      const ap = db.membership_approvals.find((r) => r.application_id === a.id && r.approval_level === a.current_approval_level && r.decision === 'pending');
      if (!ap || !myAssign().some((r) => r.organizational_unit_id === ap.organizational_unit_id && r.role === `${a.current_approval_level}_admin` && allows(r, 'review'))) return [];
      return [{ application_id: a.id, application_number: a.application_number, membership_type: a.membership_type, submitted_at: a.submitted_at, current_approval_level: a.current_approval_level,
        organizational_unit_id: ap.organizational_unit_id, registration_unit_id: a.registration_unit_id, applicant_name: nameOf(a) }];
    }),
  };

  /* ---- audit + notifications ---- */
  const audit = (action, target_table, target_id, metadata = {}) => db.audit_logs.push({ id: db.audit_logs.length + 1, actor_user_id: me, action, target_table, target_id, metadata, request_context: { ip: '127.0.0.1', user_agent: 'Demo' }, created_at: new Date().toISOString() });
  const notify = (recipient_user_id, notification_type, title, message, application_id) => { if (recipient_user_id) db.notifications.push({ id: id('nt'), recipient_user_id, notification_type, title, message, application_id, delivery_status: 'delivered', read_at: null, created_at: new Date().toISOString() }); };
  const need = () => { if (!me) throw err('Authentication required', '28000'); };

  /* ---- RPC functions ---- */
  const rpcs = {
    ensure_member_profile(a) {
      need();
      if (!a.p_first_name?.trim() || !a.p_last_name?.trim() || !a.p_phone_number?.trim() || !a.p_email?.trim()) throw err('First name, last name, phone number and email are required');
      const u = unitById(a.p_registration_unit_id);
      if (!['ward', 'branch'].includes(u?.unit_type) || u.status !== 'active') throw err('Registration unit must be an active ward');
      let m = db.individual_members.find((x) => x.profile_id === me && !x.deleted_at);
      const vals = { first_name: a.p_first_name.trim(), middle_name: a.p_middle_name?.trim() || null, last_name: a.p_last_name.trim(), phone_number: a.p_phone_number.trim(), email: a.p_email.trim(), registration_unit_id: a.p_registration_unit_id };
      if (m) {
        if (db.membership_applications.some((x) => x.individual_member_id === m.id && ['submitted', 'under_review'].includes(x.application_status))) throw err('Details cannot be changed while an application is under review');
        if (m.registration_unit_id !== a.p_registration_unit_id && db.memberships.some((x) => x.individual_member_id === m.id && ['active', 'suspended'].includes(x.membership_status))) throw err('Transfers between wards must be requested from an administrator');
        Object.assign(m, vals);
      } else { m = { id: id('m'), profile_id: me, deleted_at: null, created_at: new Date().toISOString(), ...vals }; db.individual_members.push(m); }
      return m.id;
    },
    start_individual_application(a) {
      const mid = rpcs.ensure_member_profile(a);
      if (db.memberships.some((x) => x.individual_member_id === mid && ['active', 'suspended'].includes(x.membership_status))) throw err('You already hold a membership');
      if (db.membership_applications.some((x) => x.individual_member_id === mid && ['draft', 'submitted', 'under_review'].includes(x.application_status))) throw err('You already have an open application');
      const prior = db.membership_applications.filter((x) => x.individual_member_id === mid && x.application_status === 'rejected').pop();
      const row = newApp('individual', mid, null, a.p_registration_unit_id); row.resubmitted_from_application_id = prior?.id ?? null;
      return row.id;
    },
    start_organization_application(a) {
      need();
      if (!db.individual_members.some((x) => x.profile_id === me && !x.deleted_at)) throw err('Complete your personal profile before registering an organization');
      const u = unitById(a.p_registration_unit_id);
      if (!['ward', 'branch'].includes(u?.unit_type) || u.status !== 'active') throw err('Registration unit must be an active ward');
      const o = { id: id('o'), organization_name: a.p_organization_name.trim(), organization_type: a.p_organization_type.trim(), registration_number: a.p_registration_number?.trim() || null, postal_address: a.p_postal_address, physical_address: a.p_physical_address, email: a.p_email.trim(), phone_number: a.p_phone_number.trim(), registration_unit_id: a.p_registration_unit_id, deleted_at: null, created_at: new Date().toISOString() };
      if (o.registration_number && db.organizations.some((x) => x.registration_number?.toLowerCase() === o.registration_number.toLowerCase())) throw err('That record already exists (duplicate value).', '23505');
      db.organizations.push(o);
      db.organization_representatives.push({ id: id('r'), organization_id: o.id, individual_member_id: db.individual_members.find((x) => x.profile_id === me).id, representative_role: a.p_representative_role.trim(), is_primary: true, authorization_document_id: null, authorization_status: 'pending', created_at: o.created_at });
      return newApp('organization', null, o.id, a.p_registration_unit_id).id;
    },
    add_organization_representative(a) {
      need();
      const mine = db.organization_representatives.some((r) => r.organization_id === a.p_organization_id && r.is_primary && ['pending', 'authorized'].includes(r.authorization_status) && db.individual_members.find((m) => m.id === r.individual_member_id)?.profile_id === me);
      if (!mine) throw err('Only the primary representative can add representatives', '42501');
      const m = db.individual_members.find((x) => x.email.toLowerCase() === String(a.p_email).toLowerCase() && x.profile_id && !x.deleted_at);
      if (!m) throw err('No registered member found with that email. They must register first.');
      if (db.organization_representatives.some((r) => r.organization_id === a.p_organization_id && r.individual_member_id === m.id && ['pending', 'authorized'].includes(r.authorization_status))) throw err('That record already exists (duplicate value).', '23505');
      const r = { id: id('r'), organization_id: a.p_organization_id, individual_member_id: m.id, representative_role: a.p_representative_role.trim(), is_primary: false, authorization_document_id: null, authorization_status: 'pending', created_at: new Date().toISOString() };
      db.organization_representatives.push(r); return r.id;
    },
    submit_application(a) {
      need();
      const x = appById(a.p_application_id);
      if (!x || x.applicant_user_id !== me) throw err('Application not found', '42501');
      if (x.application_status !== 'draft') throw err('Only draft applications can be submitted');
      if (x.membership_type === 'organization' && !db.organization_representatives.some((r) => r.organization_id === x.organization_id && ['pending', 'authorized'].includes(r.authorization_status))) throw err('An organization needs at least one representative');
      if (db.system_settings.find((s) => s.key === 'require_documents_on_submit').value === true && !db.documents.some((d) => !d.deleted_at && d.application_id === x.id)) throw err('Please upload the required supporting documents before submitting');
      Object.assign(x, { application_status: 'submitted', current_approval_level: 'ward', submitted_at: new Date().toISOString() });
      db.membership_approvals.push({ id: id('apr'), application_id: x.id, approval_level: 'ward', organizational_unit_id: ancestorOfType(x.registration_unit_id, 'ward'), reviewer_user_id: null, decision: 'pending', comments: null, decided_at: null, created_at: x.submitted_at });
      audit('submit_application', 'membership_applications', x.id, { application_number: x.application_number });
      notify(me, 'application_submitted', 'Application submitted', `Your application ${x.application_number} was submitted for ward review.`, x.id);
    },
    withdraw_application(a) {
      need();
      const x = appById(a.p_application_id);
      if (!x || x.applicant_user_id !== me) throw err('Application not found', '42501');
      if (!['draft', 'submitted', 'under_review'].includes(x.application_status)) throw err('This application can no longer be withdrawn');
      db.membership_approvals = db.membership_approvals.filter((r) => !(r.application_id === x.id && r.decision === 'pending'));
      Object.assign(x, { application_status: 'withdrawn', current_approval_level: null }); audit('withdraw_application', 'membership_applications', x.id);
    },
    decide_application(a) {
      need();
      if (!['approved', 'rejected'].includes(a.p_decision)) throw err('Decision must be approved or rejected');
      const x = appById(a.p_application_id);
      if (!x) throw err('Application not found');
      if (!['submitted', 'under_review'].includes(x.application_status)) throw err(`Application is not awaiting a decision (status: ${x.application_status})`);
      const ap = db.membership_approvals.find((r) => r.application_id === x.id && r.approval_level === x.current_approval_level && r.decision === 'pending');
      if (!ap) throw err('No pending approval for this application');
      if (!myAssign().some((r) => r.role === `${x.current_approval_level}_admin` && r.organizational_unit_id === ap.organizational_unit_id && allows(r, 'review'))) throw err(`You are not authorised to decide at the ${x.current_approval_level} level for this unit`, '42501');
      if (x.applicant_user_id === me) throw err('You cannot review your own application', '42501');
      if (a.p_decision === 'rejected' && !a.p_comments?.trim()) throw err('A reason is required when rejecting an application');
      const now = new Date().toISOString();
      Object.assign(ap, { reviewer_user_id: me, decision: a.p_decision, comments: a.p_comments?.trim() || null, decided_at: now });
      const lvl = x.current_approval_level; let status;
      if (a.p_decision === 'rejected') { Object.assign(x, { application_status: 'rejected', current_approval_level: null, decided_at: now }); status = 'rejected'; notify(x.applicant_user_id, 'application_rejected', 'Application not approved', `Your application ${x.application_number} was not approved at the ${lvl} level.`, x.id); }
      else if (lvl === 'national') {
        Object.assign(x, { application_status: 'approved', current_approval_level: null, decided_at: now }); status = 'approved';
        const months = Number(db.system_settings.find((s) => s.key === 'membership_validity_months').value) || 0; const exp = new Date(); exp.setMonth(exp.getMonth() + months);
        db.memberships.push({ id: id('ms'), membership_number: `DEP-${new Date().getFullYear()}-${String(db.memberships.length + 1).padStart(6, '0')}`, membership_type: x.membership_type, individual_member_id: x.individual_member_id, organization_id: x.organization_id, application_id: x.id, membership_status: 'active', status_reason: null, approved_at: now, expiry_date: months ? exp.toISOString().slice(0, 10) : null, created_at: now, updated_at: now });
        notify(x.applicant_user_id, 'application_approved', 'Membership approved', `Congratulations! Your application ${x.application_number} has been approved.`, x.id);
      } else {
        const next = LEVELS[LEVELS.indexOf(lvl) + 1]; const nu = ancestorOfType(x.registration_unit_id, next);
        if (!nu) throw err(`Organizational hierarchy is incomplete: no ${next} unit above this ward`);
        db.membership_approvals.push({ id: id('apr'), application_id: x.id, approval_level: next, organizational_unit_id: nu, reviewer_user_id: null, decision: 'pending', comments: null, decided_at: null, created_at: now });
        Object.assign(x, { application_status: 'under_review', current_approval_level: next }); status = 'under_review';
        notify(x.applicant_user_id, 'application_progress', 'Application progressed', `Your application ${x.application_number} passed the ${lvl} level and moved to ${next} review.`, x.id);
      }
      audit('decide_application', 'membership_applications', x.id, { level: lvl, decision: a.p_decision, resulting_status: status }); return status;
    },
    review_representative(a) {
      need();
      const r = db.organization_representatives.find((x) => x.id === a.p_representative_id); const o = r && db.organizations.find((x) => x.id === r.organization_id);
      if (!o) throw err('Representative not found');
      if (!canReview(o.registration_unit_id)) throw err('Outside your administrative scope', '42501');
      r.authorization_status = a.p_status; audit('review_representative', 'organization_representatives', r.id, { status: a.p_status });
    },
    set_membership_status(a) {
      if (!isNat()) throw err('Only a National Administrator can change membership status', '42501');
      if (['suspended', 'terminated'].includes(a.p_status) && !a.p_reason?.trim()) throw err('A reason is required');
      const m = db.memberships.find((x) => x.id === a.p_membership_id); if (!m) throw err('Membership not found');
      Object.assign(m, { membership_status: a.p_status, status_reason: a.p_reason?.trim() || null });
    },
    set_account_status(a) {
      if (!isNat()) throw err('Only a National Administrator can change account status', '42501');
      if (a.p_user === me) throw err('You cannot change your own account status');
      profile(a.p_user).account_status = a.p_status;
    },
    accept_admin_invitation(a) {
      need();
      const inv = db.admin_invitations.find((i) => i.token === a.p_token);
      if (!inv || inv.status !== 'pending' || new Date(inv.expires_at) <= new Date() || inv.email.toLowerCase() !== profile(me).email.toLowerCase()) throw err('Invalid or expired invitation');
      const asg = { id: id('asg'), user_id: me, role: inv.role, organizational_unit_id: inv.organizational_unit_id, assigned_by: inv.invited_by, access: inv.access || 'full', assigned_at: new Date().toISOString(), revoked_at: null, revoked_by: null, revoke_reason: null };
      db.admin_role_assignments.push(asg); Object.assign(inv, { status: 'accepted', accepted_at: asg.assigned_at, accepted_by: me }); return asg.id;
    },
    revoke_admin_role(a) {
      need();
      const t = db.admin_role_assignments.find((x) => x.id === a.p_assignment_id && !x.revoked_at); if (!t) throw err('Active role assignment not found');
      if (t.user_id === me) throw err('You cannot revoke your own role');
      const ok = myAssign().some((m) => allows(m, 'manage_admins') && (INVITE[m.role] || []).includes(t.role) && within(t.organizational_unit_id, m.organizational_unit_id));
      if (!ok) throw err('You are not permitted to revoke this role', '42501');
      if (t.role === 'national_admin' && db.admin_role_assignments.filter((x) => x.role === 'national_admin' && !x.revoked_at).length <= 1) throw err('Cannot revoke the last National Administrator');
      Object.assign(t, { revoked_at: new Date().toISOString(), revoked_by: me, revoke_reason: a.p_reason?.trim() || null });
    },
  };
  const phoneOf = (p) => { const d = String(p ?? '').replace(/\D/g, ''); if (/^254[17]\d{8}$/.test(d)) return '+' + d; if (/^0[17]\d{8}$/.test(d)) return '+254' + d.slice(1); if (/^[17]\d{8}$/.test(d)) return '+254' + d; return null; };
  const wardOk = (w, d = 'contacts') => (w ? canFor(w, d) : isNatFor(d));
  Object.assign(rpcs, {
    list_staff_records() { if (!isRec()) throw err('Not allowed', '42501'); return db.staff_records.map((s) => ({ id: s.id, full_name: s.full_name, job_title: s.job_title, department: s.department, status: s.status })); },
    view_staff_record(a) { if (!isRec()) throw err('Not allowed', '42501'); audit('view_staff_record', 'staff_records', a.p_id, {}); return db.staff_records.filter((s) => s.id === a.p_id); },
    export_staff_records() { if (!isNat()) throw err('Not allowed', '42501'); audit('export_staff_records', 'staff_records', null, {}); return db.staff_records.slice(); },
    save_staff_record(a) { if (!isRec()) throw err('Not allowed', '42501'); const d = a.p_data || {}; if ((d.full_name || '').trim().length < 2) throw err('Enter the staff member\'s name'); if ((d.job_title || '').trim().length < 2) throw err('Enter the job title');
      const rec = { full_name: d.full_name.trim(), job_title: d.job_title.trim(), department: d.department || null, responsibilities: d.responsibilities || null, phone: d.phone || null, email: d.email || null, work_unit_id: d.work_unit_id || null, status: d.status || 'active', start_date: d.start_date || null, end_date: d.end_date || null, notes: d.notes || null };
      let r = a.p_id && db.staff_records.find((x) => x.id === a.p_id); if (r) Object.assign(r, rec); else { r = { id: id('st'), ...rec }; db.staff_records.push(r); } audit(a.p_id ? 'update_staff_record' : 'create_staff_record', 'staff_records', r.id, {}); return r.id; },
    import_assets(a) { if (!isRec()) throw err('Not allowed', '42501'); let ins = 0, skip = 0;
      for (const r of a.p_rows || []) { const nm = String(r.name || '').trim(); const dep = (r.department || '').trim() || null;
        if (nm.length < 2 || db.assets.some((x) => x.name.toLowerCase() === nm.toLowerCase() && (x.department || '').toLowerCase() === (dep || '').toLowerCase())) { skip++; continue; }
        db.assets.push({ id: id('as'), asset_tag: 'AST-' + String(db.assets.length + 1).padStart(4, '0'), name: nm, department: dep, category: r.category || 'other', serial_number: r.serial_number || null, quantity: Number(r.quantity) || 1, condition: 'good', status: 'in_use', holder_name: null, location_unit_id: null, purchase_date: null, value_kes: null, notes: r.notes || null }); ins++; }
      audit('import_assets', 'assets', null, { inserted: ins, skipped: skip }); return [{ out_inserted: ins, out_skipped: skip }]; },
    save_asset(a) { if (!isRec()) throw err('Not allowed', '42501'); const d = a.p_data || {}; if ((d.name || '').trim().length < 2) throw err('Enter the item name'); const q = d.quantity === '' || d.quantity == null ? 1 : Number(d.quantity); if (!(q >= 0 && q <= 100000)) throw err('Enter a quantity from 0 to 100000');
      const rec = { name: d.name.trim(), department: d.department || null, category: d.category || 'other', serial_number: d.serial_number || null, quantity: q, condition: d.condition || 'good', status: d.status || 'in_use', holder_name: d.holder_name || null, location_unit_id: d.location_unit_id || null, purchase_date: d.purchase_date || null, value_kes: d.value_kes === '' || d.value_kes == null ? null : Number(d.value_kes), notes: d.notes || null };
      let r = a.p_id && db.assets.find((x) => x.id === a.p_id); if (r) Object.assign(r, rec); else { r = { id: id('as'), asset_tag: 'AST-' + String(db.assets.length + 1).padStart(4, '0'), ...rec }; db.assets.push(r); } audit(a.p_id ? 'update_asset' : 'create_asset', 'assets', r.id, {}); return r.id; },
    import_event_records(a) { if (!duty('contacts').length) throw err('Not allowed', '42501'); let ins = 0, skip = 0; const un = [];
      for (const r of a.p_rows || []) { const t = String(r.title || '').trim(); const w = String(r.ward || '').trim(); if (t.length < 2) { skip++; continue; }
        const u = db.organizational_units.find((x) => x.unit_type === 'ward' && x.name.trim().toLowerCase() === w.toLowerCase() && canFor(x.id, 'contacts'));
        if (!u) { if (!un.includes(w)) un.push(w); skip++; continue; }
        const dt = /^\d{4}-\d{2}-\d{2}$/.test(r.event_date || '') ? r.event_date : null;
        if (db.event_records.some((e) => e.unit_id === u.id && e.title.toLowerCase() === t.toLowerCase() && (e.event_date || null) === dt)) { skip++; continue; }
        db.event_records.push({ id: id('ev'), title: t, event_type: r.event_type || 'other', event_date: dt, venue: null, unit_id: u.id, meeting_id: null, attendance_count: null, status: 'held', summary: null, actions: null }); ins++; }
      audit('import_event_records', 'event_records', null, { inserted: ins, skipped: skip }); return [{ out_inserted: ins, out_skipped: skip, out_unmatched: un }]; },
    save_event_record(a) { if (!duty('contacts').length) throw err('Not allowed', '42501'); const d = a.p_data || {}; if ((d.title || '').trim().length < 2) throw err('Enter the event title'); if (!d.event_date) throw err('Choose the date');
      if (!d.unit_id || !canFor(d.unit_id, 'contacts')) throw err('That area is outside your area', '42501');
      const rec = { title: d.title.trim(), event_type: d.event_type || 'meeting', event_date: d.event_date, venue: d.venue || null, unit_id: d.unit_id, meeting_id: d.meeting_id || null, attendance_count: d.attendance_count === '' || d.attendance_count == null ? null : Number(d.attendance_count), status: d.status || 'held', summary: d.summary || null, actions: d.actions || null };
      let r = a.p_id && db.event_records.find((x) => x.id === a.p_id); if (r) Object.assign(r, rec); else { r = { id: id('ev'), ...rec }; db.event_records.push(r); } audit(a.p_id ? 'update_event_record' : 'create_event_record', 'event_records', r.id, {}); return r.id; },
    record_backup_download(a) { if (!isNat()) throw err('Not allowed', '42501'); audit('backup_download', 'backup', null, a.p_summary || {}); },
    last_backup_download() { if (!isNat()) throw err('Not allowed', '42501'); const r = db.audit_logs.filter((x) => x.action === 'backup_download'); return r.length ? r[r.length - 1].created_at : null; },
    add_contact(a) {
      if (!duty('contacts').length) throw err('Administrators only', '42501');
      const ph = phoneOf(a.p_phone); if (!ph) throw err('Enter a valid Kenyan phone number, e.g. 0712 345 678');
      if (!wardOk(a.p_ward)) throw err('That ward is outside your scope', '42501');
      if (db.contacts.some((c) => c.phone === ph && !c.deleted_at)) throw err('That record already exists (duplicate value).', '23505');
      const c = { id: id('ct'), full_name: a.p_name.trim(), phone: ph, ward_id: a.p_ward || null, polling_station: a.p_polling_station?.trim() || null, consent_status: 'unknown', groups: a.p_groups || [], opted_out_at: null, source: 'manual', deleted_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      db.contacts.push(c); return c.id;
    },
    set_contact_ward(a) { const c = db.contacts.find((x) => x.id === a.p_contact); if (!c || !wardOk(c.ward_id) || !canFor(a.p_ward, 'contacts')) throw err('Outside your administrative scope', '42501'); c.ward_id = a.p_ward; },
    create_contact_group(a) {
      if (!duty('contacts').length) throw err('Administrators only', '42501');
      const key = String(a.p_name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
      if (key.length < 2) throw err('Give the group a name of at least 2 letters');
      if (!db.contact_groups.some((g) => g.key === key)) db.contact_groups.push({ key, name: a.p_name.trim(), created_by: me, created_at: new Date().toISOString() });
      return key;
    },
    set_contact_groups(a) { const c = db.contacts.find((x) => x.id === a.p_contact); if (!c || !wardOk(c.ward_id)) throw err('Outside your administrative scope', '42501'); c.groups = a.p_groups || []; },
    create_meeting(a) {
      if (!duty('contacts').length) throw err('Not allowed', '42501');
      const nm = String(a.p_name || '').trim(); if (nm.length < 2 || nm.length > 40) throw err('Give the meeting a name of 2 to 40 letters');
      if (!a.p_date) throw err('Choose the meeting date');
      let scope = a.p_ward;
      if (a.p_ward) { if (!canFor(a.p_ward, 'contacts')) throw err('That ward is outside your area', '42501'); }
      else { if (!a.p_scope || !canFor(a.p_scope, 'contacts')) throw err('That area is outside your area', '42501'); if (!['constituency', 'county', 'national'].includes(unitById(a.p_scope)?.unit_type)) throw err('Choose a ward'); scope = a.p_scope; }
      const d = new Date(a.p_date + 'T12:00:00'); const label = `${nm} ${String(d.getDate()).padStart(2, '0')} ${d.toLocaleString('en-GB', { month: 'short' })} ${d.getFullYear()}`;
      const group = rpcs.create_contact_group({ p_name: label });
      if (db.meetings.some((m) => m.group_key === group)) throw err('A meeting with this name and date already exists');
      const m = { id: id('mtg'), name: nm, ward_id: a.p_ward || null, scope_unit_id: scope, meeting_date: a.p_date, group_key: group, code: Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10), status: 'open', created_by: me, created_at: new Date().toISOString(), closed_at: null };
      db.meetings.push(m); return [{ out_id: m.id, out_code: m.code, out_group: group }];
    },
    set_meeting_status(a) {
      const m = db.meetings.find((x) => x.id === a.p_meeting); if (!m || !visible.meetings(m)) throw err('Meeting not found', '42501');
      m.status = a.p_open ? 'open' : 'closed'; m.closed_at = a.p_open ? null : new Date().toISOString();
    },
    meeting_public_info(a) { const m = db.meetings.find((x) => x.code === String(a.p_code || '').toLowerCase()); return m ? [{ out_name: m.name, out_date: m.meeting_date, out_ward: m.ward_id ? unitById(m.ward_id)?.name : 'All wards', out_open: m.status === 'open' }] : []; },
    meeting_public_wards(a) {
      const m = db.meetings.find((x) => x.code === String(a.p_code || '').toLowerCase()); if (!m || m.ward_id) return [];
      return db.organizational_units.filter((u) => u.unit_type === 'ward' && u.status !== 'inactive' && within(u.id, m.scope_unit_id)).sort((x, y) => x.name.localeCompare(y.name)).map((u) => ({ out_id: u.id, out_name: u.name }));
    },
    meeting_check_in(a) {
      const m = db.meetings.find((x) => x.code === String(a.p_code || '').toLowerCase()); if (!m) throw err('This check-in link is not valid');
      if (m.status !== 'open') throw err('Check-in for this meeting is closed');
      if (a.p_by_staff && !(duty('contacts').length && canFor(m.scope_unit_id, 'contacts'))) throw err('Not allowed', '42501');
      const nm = String(a.p_name || '').trim(); if (nm.length < 2 || nm.length > 80) throw err('Enter your name');
      const ph = phoneOf(a.p_phone); if (!ph) throw err('Enter a valid Kenyan phone number, for example 0712 345 678');
      if (a.p_consent !== true) throw err('Tick the box to agree to receive messages');
      const idd = String(a.p_id_number || '').replace(/\D/g, ''); if (idd && (idd.length < 6 || idd.length > 9)) throw err('Enter the ID number using digits only (6 to 9 digits), or leave it empty');
      const pst = String(a.p_polling_station || '').trim().slice(0, 80) || null;
      let ward = m.ward_id || null;
      if (!ward && a.p_ward) { const u = unitById(a.p_ward); if (!u || u.unit_type !== 'ward' || !within(u.id, m.scope_unit_id)) throw err('Choose your ward from the list'); ward = u.id; }
      let c = db.contacts.find((x) => x.phone === ph && !x.deleted_at);
      if (!c) { c = { id: id('ct'), full_name: nm, phone: ph, ward_id: ward, polling_station: pst, consent_status: 'opted_in', opted_out_at: null, source: 'meeting check-in', notes: null, created_by: a.p_by_staff ? me : null, deleted_at: null, created_at: new Date().toISOString(), groups: [m.group_key] }; db.contacts.push(c); }
      else { c.groups = [...new Set([...(c.groups || []), m.group_key])]; if (c.consent_status === 'unknown') c.consent_status = 'opted_in'; if (!c.ward_id) c.ward_id = ward; if (!c.polling_station) c.polling_station = pst; }
      if (!db.meeting_check_ins.some((x) => x.meeting_id === m.id && x.contact_id === c.id)) db.meeting_check_ins.push({ id: id('chk'), meeting_id: m.id, contact_id: c.id, entered_by: a.p_by_staff ? me : null, id_number: idd || null, checked_in_at: new Date().toISOString() });
      return { ok: true, meeting: m.name };
    },
    add_contacts_to_group(a) {
      if (!duty('contacts').length) throw err('Administrators only', '42501');
      if (!db.contact_groups.some((g) => g.key === a.p_group)) throw err('That group does not exist');
      let n = 0;
      for (const c of db.contacts) {
        if (!(a.p_contacts || []).includes(c.id) || c.deleted_at || !wardOk(c.ward_id)) continue;
        const has = (c.groups || []).includes(a.p_group);
        if (a.p_remove && has) { c.groups = c.groups.filter((k) => k !== a.p_group); n++; }
        else if (!a.p_remove && !has) { c.groups = [...(c.groups || []), a.p_group]; n++; }
      }
      return n;
    },
    cancel_sms_campaign(a) {
      const c = db.sms_campaigns.find((x) => x.id === a.p_campaign);
      if (!c || !((c.created_by === me && duty('sms').length > 0) || isNatFor('sms'))) throw err('Campaign not found', '42501');
      if (c.status !== 'scheduled') throw err('Only scheduled messages can be cancelled');
      c.status = 'cancelled'; db.sms_messages.filter((m) => m.campaign_id === c.id && m.status === 'queued').forEach((m) => { m.status = 'skipped'; m.error = 'Cancelled'; });
    },
    set_contact_opt_out(a) { const c = db.contacts.find((x) => x.id === a.p_contact); if (!c || !wardOk(c.ward_id)) throw err('Outside your administrative scope', '42501'); c.consent_status = a.p_opted_out ? 'opted_out' : 'opted_in'; },
    import_contacts(a) {
      let ins = 0; let skip = 0; let tag = 0;
      for (const r of a.p_rows) {
        const ph = phoneOf(r.phone);
        const ex = db.contacts.find((c) => c.phone === ph && !c.deleted_at);
        if (!ph || !r.name?.trim() || !wardOk(r.ward_id)) { skip++; continue; }
        if (ex) { if ((a.p_groups || []).length && wardOk(ex.ward_id)) { ex.groups = [...new Set([...(ex.groups || []), ...a.p_groups])]; tag++; } else skip++; continue; }
        db.contacts.push({ id: id('ct'), full_name: r.name.trim(), phone: ph, ward_id: r.ward_id || null, polling_station: r.polling_station || null, groups: a.p_groups || [], consent_status: 'unknown', opted_out_at: null, source: 'import', deleted_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }); ins++;
      }
      return [{ out_inserted: ins, out_skipped: skip, out_tagged: tag }];
    },
    create_sms_campaign(a) {
      if (!duty('sms').length) throw err('Administrators only', '42501');
      if (!a.p_message?.trim()) throw err('Write a message first');
      const t = db.contacts.filter((c) => !c.deleted_at && c.consent_status !== 'opted_out' && (c.ward_id ? canFor(c.ward_id, 'sms') : (isNatFor('sms') && !a.p_unit_ids))
        && (!a.p_unit_ids || (c.ward_id && a.p_unit_ids.some((u) => within(c.ward_id, u)))) && (!a.p_groups?.length || (c.groups || []).some((g) => a.p_groups.includes(g))) && (!a.p_polling_station || c.polling_station?.toLowerCase() === a.p_polling_station.toLowerCase()));
      if (!t.length) throw err('No contacts match that audience');
      if (a.p_scheduled_for && new Date(a.p_scheduled_for) < new Date(Date.now() + 60e3)) throw err('Choose a send time between 1 minute and 90 days from now');
      const camp = { id: id('sms'), name: a.p_name.trim(), message: a.p_message.trim(), audience: { unit_ids: a.p_unit_ids, polling_station: a.p_polling_station, groups: a.p_groups }, status: a.p_scheduled_for ? 'scheduled' : 'queued', scheduled_for: a.p_scheduled_for || null, recipient_count: t.length, created_by: me, created_at: new Date().toISOString(), sent_at: null };
      db.sms_campaigns.push(camp); t.forEach((c) => db.sms_messages.push({ id: id('m'), campaign_id: camp.id, contact_id: c.id, phone: c.phone, status: 'queued', provider_message_id: null, error: null, sent_at: null, delivered_at: null, created_at: camp.created_at }));
      audit('create_sms_campaign', 'sms_campaigns', camp.id, { recipients: t.length }); return [{ out_campaign_id: camp.id, out_recipients: t.length }];
    },
  });
  function newApp(type, mid, oid, unit) {
    const now = new Date().toISOString();
    const row = { id: id('ap'), application_number: `APP-${new Date().getFullYear()}-${String(db.membership_applications.length + 1).padStart(6, '0')}`, applicant_user_id: me, membership_type: type, individual_member_id: mid, organization_id: oid, registration_unit_id: unit, current_approval_level: null, application_status: 'draft', resubmitted_from_application_id: null, submitted_at: null, decided_at: null, created_at: now, updated_at: now };
    db.membership_applications.push(row); return row;
  }

  /* ---- query builder ---- */
  class Q {
    constructor(table) { this.table = table; this.f = []; this.cols = '*'; this.op = 'select'; this.ord = []; this.opts = {}; }
    select(cols = '*', opts = {}) { this.cols = cols; this.opts = opts; return this; }
    insert(v) { this.op = 'insert'; this.v = v; return this; }
    update(v) { this.op = 'update'; this.v = v; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this; }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
    in(c, v) { this.f.push((r) => v.includes(r[c])); return this; }
    ilike(c, p) { const re = new RegExp(String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*'), 'i'); this.f.push((r) => re.test(String(r[c] ?? ''))); return this; }
    overlaps(c, v) { this.f.push((r) => (r[c] || []).some((x) => v.includes(x))); return this; }
    contains(c, v) { this.f.push((r) => v.every((x) => (r[c] || []).includes(x))); return this; }
    gte(c, v) { this.f.push((r) => r[c] >= v); return this; }
    order(c, o = {}) { this.ord.push([c, o.ascending !== false]); return this; }
    limit(k) { this.lim = k; return this; }
    range(a, b) { this.rng = [a, b]; return this; }
    maybeSingle() { this.one = 'maybe'; return this; }
    single() { this.one = 'single'; return this; }
    then(res, rej) { return Promise.resolve().then(() => this.exec()).then(res, rej); }
    exec() {
      try { return this.run(); } catch (e) { return { data: null, error: e, count: null }; }
    }
    run() {
      const t = this.table;
      if (this.op === 'insert') return this.write(t);
      let rows = views[t] ? views[t]() : (db[t] || []).filter((r) => (visible[t] ? visible[t](r) : false));
      rows = rows.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === 'update' || this.op === 'delete') return this.write(t, rows);
      for (const [c, asc] of [...this.ord].reverse()) rows = [...rows].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1));
      const count = this.opts.count ? rows.length : null;
      if (this.opts.head) return { data: null, error: null, count };
      if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1); else if (this.lim) rows = rows.slice(0, this.lim);
      const out = rows.map((r) => this.project(r, this.cols));
      if (this.one) {
        if (out.length > 1 && this.one === 'single') return { data: null, error: err('Multiple rows returned'), count };
        if (!out.length && this.one === 'single') return { data: null, error: err('No rows found'), count };
        return { data: out[0] ?? null, error: null, count };
      }
      return { data: out, error: null, count };
    }
    project(r, cols) {
      const parts = splitTop(cols); const star = parts.includes('*'); const o = star ? { ...r } : {};
      for (const p of parts) {
        const m = /^(?:(\w+):)?(\w+)(?:!(\w+))?\((.*)\)$/s.exec(p);
        if (m) {
          const [, alias, name, hint, inner] = m; let tbl = name; let fk;
          if (hint) fk = hint; else [tbl, fk] = REL[this.table]?.[name] || [name, 'id'];
          const tr = db[tbl]?.find((x) => x.id === r[fk]);
          const sub = tbl === 'profiles' ? (tr && (tr.id === me || isNat()) ? tr : null) : tr;
          o[alias || name] = sub ? this.project(sub, inner) : null;
        } else if (!star && p) o[p] = r[p];
      }
      return o;
    }
    write(t, rows) {
      const now = new Date().toISOString();
      const deny = () => { throw err('permission denied for table ' + t, '42501'); };
      if (this.op === 'insert') {
        if (t === 'documents') { if (this.v.uploaded_by !== me) deny(); const row = { id: id('d'), uploaded_at: now, deleted_at: null, storage_bucket: 'dep-documents', ...this.v }; db.documents.push(row); return { data: null, error: null }; }
        if (t === 'organizational_units') { if (!isNat()) deny(); const p = unitById(this.v.parent_unit_id); const exp = { county: 'national', constituency: 'county', ward: 'constituency', branch: 'ward' }[this.v.unit_type];
          if (p?.unit_type !== exp) throw err(`A ${this.v.unit_type} must belong to a ${exp} (got parent type: ${p?.unit_type ?? 'none'})`);
          if (db.organizational_units.some((u) => u.unit_code === this.v.unit_code)) throw err('That record already exists (duplicate value).', '23505');
          db.organizational_units.push({ id: id('u'), status: 'active', created_at: now, ...this.v }); return { data: null, error: null }; }
        deny();
      }
      const ok = { notifications: ['read_at'], profiles: ['full_name', 'phone_number'], system_settings: ['value'], organizational_units: ['name', 'status'] }[t];
      if (this.op === 'delete' || !ok || Object.keys(this.v).some((k) => !ok.includes(k))) deny();
      if (['system_settings', 'organizational_units'].includes(t) && !isNat()) deny();
      rows.forEach((r) => Object.assign(r, this.v, 'updated_at' in r ? { updated_at: now } : {})); return { data: null, error: null };
    }
  }

  const blobs = new Map();
  return {
    from: (t) => new Q(t),
    rpc: (name, args = {}) => Promise.resolve().then(() => { try { if (!rpcs[name]) throw err('Unknown function ' + name); return { data: rpcs[name](args) ?? null, error: null }; } catch (e) { return { data: null, error: e }; } }),
    auth: {
      getSession: async () => ({ data: { session: sessionOf() } }),
      onAuthStateChange: (cb) => { listeners.add(cb); return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } }; },
      signInWithPassword: async ({ email }) => { const p = db.profiles.find((x) => x.email.toLowerCase() === String(email).toLowerCase()); if (!p) return { data: null, error: err('Invalid login credentials') }; setMe(p.id, 'SIGNED_IN'); return { data: { session: sessionOf() }, error: null }; },
      signUp: async ({ email, options }) => {
        if (db.profiles.some((x) => x.email.toLowerCase() === email.toLowerCase())) return { data: null, error: err('User already registered') };
        db.profiles.push({ id: id('u'), full_name: options?.data?.full_name || '', email, phone_number: options?.data?.phone_number || null, account_status: 'active', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        setMe(db.profiles[db.profiles.length - 1].id, 'SIGNED_IN'); return { data: { session: sessionOf() }, error: null };
      },
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: {}, error: null }),
      signOut: async () => { setMe(null, 'SIGNED_OUT'); return { error: null }; },
    },
    storage: { from: () => ({
      upload: async (path, file) => { blobs.set(path, URL.createObjectURL(file)); return { data: { path }, error: null }; },
      remove: async (paths) => { paths.forEach((p) => blobs.delete(p)); return { data: null, error: null }; },
      createSignedUrl: async (path) => ({ data: { signedUrl: blobs.get(path) || 'data:text/plain,Demo%20file%20-%20not%20stored' }, error: null }),
    }) },
    functions: { invoke: async (name, { body }) => {
      if (name === 'send-sms') {
        const camp = db.sms_campaigns.find((x) => x.id === body.campaign_id); if (!camp || !(visible.sms_campaigns(camp))) return { data: null, error: err('Campaign not found') };
        camp.status = 'sending';
        const todo = db.sms_messages.filter((m) => m.campaign_id === camp.id && ['queued', 'failed'].includes(m.status));
        todo.forEach((m, i) => { m.status = 'sent'; m.sent_at = new Date().toISOString(); m.error = null; m.provider_message_id = 'ATXid_' + m.id;
          setTimeout(() => { if (i % 9 === 8) { m.status = 'failed'; m.error = 'Network not reachable (demo)'; } else { m.status = 'delivered'; m.delivered_at = new Date().toISOString(); } }, 1500 + i * 150); });
        setTimeout(() => { camp.status = 'sent'; camp.sent_at = new Date().toISOString(); }, 900);
        return { data: { ok: true, sent: todo.length }, error: null };
      }
      if (name !== 'create-admin-invitation') return { data: null, error: err('Unknown function') };
      try {
        need();
        if (!['branch_admin', 'ward_admin', 'constituency_admin', 'county_admin', 'national_admin'].includes(body.role)) throw err('Unknown role ' + body.role);
        body.access = body.access || 'full'; if (!['full', 'secretary', 'communication'].includes(body.access)) throw err('Unknown access level ' + body.access);
        const u = unitById(body.unit_id);
        if (u?.unit_type !== ROLE_LEVEL[body.role] || u.status !== 'active') throw err(`Role ${body.role} must be assigned to an active ${ROLE_LEVEL[body.role]} unit`);
        if (!myAssign().some((m) => allows(m, 'manage_admins') && (INVITE[m.role] || []).includes(body.role) && within(body.unit_id, m.organizational_unit_id))) throw err(`You are not permitted to invite a ${body.role} for this unit`, '42501');
        db.admin_invitations.filter((i) => i.email === body.email && i.role === body.role && i.organizational_unit_id === body.unit_id && i.status === 'pending').forEach((i) => { i.status = 'revoked'; });
        const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
        db.admin_invitations.push({ id: id('inv'), email: body.email, invited_by: me, organizational_unit_id: body.unit_id, role: body.role, access: body.access, token, expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), accepted_at: null, accepted_by: null, status: 'pending', created_at: new Date().toISOString() });
        audit('create_admin_invitation', 'admin_invitations', body.email, { role: body.role });
        return { data: { ok: true, demo_link: `${location.origin}${location.pathname}?demo#/accept-invite?token=${token}` }, error: null };
      } catch (e) { return { data: null, error: e }; }
    } },
  };
}
