import { sb } from './supabase.js';

export const state = { session: null, user: null, profile: null, roles: [], member: null, unread: 0, hasMembership: false };

export const ROLE_LABEL = {
  branch_admin: 'Branch Administrator', ward_admin: 'Ward Administrator', constituency_admin: 'Constituency Administrator',
  county_admin: 'County Administrator', national_admin: 'Party HQ Administrator',
};
export const ROLE_LEVEL = {
  branch_admin: 'branch', ward_admin: 'ward', constituency_admin: 'constituency', county_admin: 'county', national_admin: 'national',
};
export const ROLES = Object.keys(ROLE_LABEL);

/* Access level: WHAT a person may do in their area (the role says WHERE). Mirrors access_allows() in SQL 008. */
export const ACCESS_LABEL = { full: 'Full administrator', secretary: 'Secretary', communication: 'Communication team' };
export const ACCESS_HELP = {
  full: 'Everything their area allows: applications, contacts, SMS and administrators.',
  secretary: 'Reviews applications and keeps contacts and groups tidy. At Party HQ, also keeps staff records and assets. Cannot send SMS or manage administrators.',
  communication: 'Manages contacts and groups, and sends or schedules SMS. Cannot see applications or manage administrators.',
};
const ALLOW = { review: ['full', 'secretary'], contacts: ['full', 'secretary', 'communication'], sms: ['full', 'communication'], records: ['full', 'secretary'], manage_admins: ['full'] };
export const accessOf = (r) => r.access || 'full';
/** Can the signed-in administrator do this? duty: review | contacts | sms | manage_admins */
export const can = (duty) => !!state.user && state.profile?.account_status === 'active' && state.roles.some((r) => (ALLOW[duty] || []).includes(accessOf(r)));
/** Party HQ staff records and assets: Full or Secretary access at Party HQ. Mirrors is_national_for('records') in SQL 017. */
export const canRecords = () => isAdmin() && state.roles.some((r) => r.role === 'national_admin' && ALLOW.records.includes(accessOf(r)));
export const roleName = (r) => ROLE_LABEL[r.role] + (accessOf(r) === 'full' ? '' : ` (${ACCESS_LABEL[accessOf(r)]})`);

export const isAdmin = () => !!state.user && state.profile?.account_status === 'active' && state.roles.length > 0;
export const isNational = () => isAdmin() && state.roles.some((r) => r.role === 'national_admin' && accessOf(r) === 'full');

export async function loadContext() {
  const { data: { session } } = await sb.auth.getSession();
  state.session = session;
  state.user = session?.user ?? null;
  if (!state.user) { Object.assign(state, { profile: null, roles: [], member: null, unread: 0 }); return; }
  const uid = state.user.id;
  const [p, r, m] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
    sb.from('admin_role_assignments')
      .select('id, role, access, organizational_unit_id, organizational_units(id,name,unit_type)')
      .eq('user_id', uid).is('revoked_at', null),
    sb.from('individual_members')
      .select('id,first_name,middle_name,last_name,phone_number,email,registration_unit_id')
      .eq('profile_id', uid).is('deleted_at', null).maybeSingle(),
  ]);
  state.profile = p.data;
  state.roles = r.data || [];
  state.member = m.data;
  state.hasMembership = false;
  if (m.data) {
    const live = await sb.from('memberships').select('id').eq('individual_member_id', m.data.id).in('membership_status', ['active', 'suspended']).limit(1);
    state.hasMembership = !!(live.data && live.data.length);
  }
  await refreshUnread();
}

export async function refreshUnread() {
  if (!state.user) { state.unread = 0; return 0; }
  const { count } = await sb.from('notifications').select('id', { count: 'exact', head: true })
    .eq('recipient_user_id', state.user.id).is('read_at', null);
  state.unread = count || 0;
  return state.unread;
}
