import { sb } from './supabase.js';

export const state = { session: null, user: null, profile: null, roles: [], member: null, unread: 0, hasMembership: false };

export const ROLE_LABEL = {
  branch_admin: 'Branch Administrator', ward_admin: 'Ward Administrator', constituency_admin: 'Constituency Administrator',
  county_admin: 'County Administrator', national_admin: 'National Administrator',
};
export const ROLE_LEVEL = {
  branch_admin: 'branch', ward_admin: 'ward', constituency_admin: 'constituency', county_admin: 'county', national_admin: 'national',
};
export const ROLES = Object.keys(ROLE_LABEL);

export const isAdmin = () => !!state.user && state.profile?.account_status === 'active' && state.roles.length > 0;
export const isNational = () => isAdmin() && state.roles.some((r) => r.role === 'national_admin');

export async function loadContext() {
  const { data: { session } } = await sb.auth.getSession();
  state.session = session;
  state.user = session?.user ?? null;
  if (!state.user) { Object.assign(state, { profile: null, roles: [], member: null, unread: 0 }); return; }
  const uid = state.user.id;
  const [p, r, m] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
    sb.from('admin_role_assignments')
      .select('id, role, organizational_unit_id, organizational_units(id,name,unit_type)')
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
