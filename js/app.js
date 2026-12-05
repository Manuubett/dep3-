import { sb } from './supabase.js';
import { DEMO } from './config.js';
import { state, loadContext, refreshUnread, isAdmin, isNational, ROLE_LABEL } from './state.js';
import { route, setMount, start, navigate, render } from './router.js';
import { h, icon } from './ui.js';
import * as auth from './pages/auth.js';
import * as member from './pages/member.js';
import * as admin from './pages/admin.js';
import * as sms from './pages/sms.js';

const app = document.getElementById('app');
let kind = null; let view = null; let navEl = null; let shellEl = null;
let queueCount = 0;

async function signOut() {
  await sb.auth.signOut();
  await loadContext();
  navigate('/login');
}

function navLinks() {
  const items = [{ group: 'My membership' }, { href: '/', icon: 'home', label: 'Overview' }, { href: '/apply', icon: 'plus', label: 'Apply for membership', hide: !!state.hasMembership },
    { href: '/notifications', icon: 'bell', label: 'Notifications', count: state.unread }];
  if (isAdmin()) {
    items.push({ group: 'Administration' }, { href: '/review', icon: 'inbox', label: 'Review queue', count: queueCount },
      { href: '/applications', icon: 'list', label: 'Applications' }, { href: '/memberships', icon: 'scroll', label: 'Memberships' }, { href: '/admins', icon: 'shield', label: 'Administrators' },
      { group: 'Messaging' }, { href: '/contacts', icon: 'book', label: 'Contacts' }, { href: '/sms/new', icon: 'send', label: 'Send SMS' }, { href: '/sms', icon: 'inbox', label: 'SMS history' });
    if (isNational()) items.push({ group: 'Party' }, { href: '/structure', icon: 'tree', label: 'Party structure' }, { href: '/settings', icon: 'cog', label: 'Settings' }, { href: '/audit', icon: 'users', label: 'Audit log' });
  }
  return items.filter((i) => !i.hide);
}

function paintNav() {
  if (!navEl) return;
  const here = location.hash.slice(1).split('?')[0] || '/';
  const hrefs = navLinks().filter((i) => i.href).map((i) => i.href).filter((x) => (x === '/' ? here === '/' : here === x || here.startsWith(x + '/')));
  const best = hrefs.sort((a, b) => b.length - a.length)[0];
  const active = (href) => href === best;
  navEl.replaceChildren(...navLinks().map((i) => (i.group ? h('div', { class: 'nav-group' }, i.group)
    : h('a', { href: '#' + i.href, class: active(i.href) ? 'active' : null, 'aria-current': active(i.href) ? 'page' : null, onclick: () => shellEl.classList.remove('open') },
      icon(i.icon), h('span', i.label), i.count ? h('span', { class: 'count', 'aria-label': i.count + ' waiting' }, i.count) : null))));
}

function buildShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Main' });
  const roleText = state.roles.length ? state.roles.map((r) => `${ROLE_LABEL[r.role]}${r.organizational_units ? ' · ' + r.organizational_units.name : ''}`).join(', ') : 'Member';
  view = h('main', { id: 'view', tabindex: '-1' });
  shellEl = h('div', { class: 'shell' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, 'DEP'), h('div', { class: 'brand-name' }, 'Membership', h('br'), 'Portal')),
      navEl,
      h('div', { class: 'sidebar-foot' }, h('div', { class: 'who' }, state.profile?.full_name || state.user.email), h('div', { class: 'role' }, roleText),
        h('button', { class: 'btn light small', type: 'button', onclick: signOut }, icon('logout', 15), DEMO ? 'Switch user' : 'Sign out'))),
    h('div', { class: 'main-col' },
      h('div', { class: 'topbar' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Menu', onclick: () => shellEl.classList.toggle('open') }, icon('menu')), h('b', 'DEP Membership Portal')),
      view));
  app.replaceChildren(DEMO ? h('div', { class: 'banner' }, 'Demo mode. All data is fake and lives in this browser tab only.') : null, shellEl);
}

setMount(() => {
  const want = state.user ? 'shell:' + state.user.id + ':' + state.roles.length : 'bare';
  if (want !== kind) {
    kind = want;
    if (state.user) buildShell();
    else { view = h('main', { id: 'view', class: 'bare' }); navEl = null; app.replaceChildren(DEMO ? h('div', { class: 'banner' }, 'Demo mode. All data is fake and lives in this browser tab only.') : null, view); }
  }
  paintNav();
  if (state.user) refreshCounts();
  return view;
});

async function refreshCounts() {
  await refreshUnread();
  if (isAdmin()) { try { const { count } = await sb.from('v_my_review_queue').select('application_id', { count: 'exact', head: true }); queueCount = count || 0; } catch { queueCount = 0; } } else queueCount = 0;
  paintNav();
}

const pub = { access: 'public' };
route('/login', auth.loginPage, { ...pub, redirectIfAuthed: true });
route('/register', auth.registerPage, { ...pub, redirectIfAuthed: true });
route('/forgot', auth.forgotPage, pub);
route('/reset-password', auth.resetPasswordPage);
route('/accept-invite', auth.acceptInvitePage);

route('/', member.dashboardPage);
route('/apply', member.applyChoosePage);
route('/apply/:kind', member.applyFormPage);
route('/applications/:id', member.applicationDetailPage);
route('/notifications', member.notificationsPage);

const adm = { access: 'admin' }; const nat = { access: 'national' };
route('/review', admin.reviewQueuePage, adm);
route('/applications', admin.applicationsPage, adm);
route('/memberships', admin.membershipsPage, adm);
route('/admins', admin.adminsPage, adm);
route('/contacts', sms.contactsPage, adm);
route('/sms/new', sms.sendSmsPage, adm);
route('/sms', sms.smsHistoryPage, adm);
route('/sms/:id', sms.smsCampaignPage, adm);
route('/structure', admin.structurePage, nat);
route('/structure/:id', admin.structurePage, nat);
route('/settings', admin.settingsPage, nat);
route('/audit', admin.auditPage, nat);

sb.auth.onAuthStateChange((ev) => {
  if (ev === 'PASSWORD_RECOVERY') navigate('/reset-password');
  if (ev === 'SIGNED_OUT' && state.user) loadContext().then(() => navigate('/login'));
});

await loadContext();
await start();
export { render };
