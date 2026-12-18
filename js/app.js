import { sb } from './supabase.js';
import { DEMO } from './config.js';
import { state, loadContext, refreshUnread, isAdmin, isNational, can, canRecords, roleName } from './state.js';
import { route, setMount, start, navigate, render } from './router.js';
import { h, icon, openModal } from './ui.js';
import * as auth from './pages/auth.js';
import * as member from './pages/member.js';
import * as admin from './pages/admin.js';
import * as sms from './pages/sms.js';
import * as meet from './pages/meetings.js';
import { backupPage } from './pages/backup.js';
import * as rec from './pages/records.js';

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
    if (can('review') || can('manage_admins')) items.push({ group: 'Administration' });
    if (can('review')) items.push({ href: '/review', icon: 'inbox', label: 'Review queue', count: queueCount }, { href: '/applications', icon: 'list', label: 'Applications' }, { href: '/memberships', icon: 'scroll', label: 'Memberships' });
    if (can('manage_admins')) items.push({ href: '/admins', icon: 'shield', label: 'Administrators' });
    if (can('contacts') || can('sms')) items.push({ group: 'Messaging' });
    if (can('contacts')) items.push({ href: '/contacts', icon: 'book', label: 'Contacts' }, { href: '/meetings', icon: 'calendar', label: 'Meetings' });
    if (can('sms')) items.push({ href: '/sms/new', icon: 'send', label: 'Send SMS' }, { href: '/sms', icon: 'inbox', label: 'SMS history' });
    if (can('contacts')) items.push({ group: 'Records' }, { href: '/events', icon: 'calendar', label: 'Event records' });
    if (canRecords()) items.push({ href: '/staff', icon: 'users', label: 'Staff records' }, { href: '/assets', icon: 'inbox', label: 'Assets' });
    if (isNational()) items.push({ group: 'Party' }, { href: '/structure', icon: 'tree', label: 'Party structure' }, { href: '/settings', icon: 'cog', label: 'Settings' }, { href: '/audit', icon: 'users', label: 'Audit log' }, { href: '/backup', icon: 'inbox', label: 'Backups' });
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


/* ---------- install as an app (PWA) ---------- */
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
window.addEventListener('appinstalled', () => { installEvent = null; document.querySelectorAll('.install-btn').forEach((b) => b.remove()); });
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function installApp() {
  if (installEvent) { installEvent.prompt(); installEvent.userChoice.finally(() => { installEvent = null; }); return; }
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua);
  const android = /android/i.test(ua);
  const edge = /edg\//i.test(ua);
  const steps = ios
    ? ['Open this page in Safari.', 'Tap the Share button (the square with an arrow).', 'Choose "Add to Home Screen", then tap Add.']
    : android
      ? ['Open this page in Chrome.', 'Tap the three dots at the top right.', 'Choose "Install app" (or "Add to Home screen"), then tap Install.']
      : edge
        ? ['Click the three dots at the top right of Edge.', 'Choose Apps, then "Install this site as an app".', 'Click Install. Tick "Pin to taskbar" so it is always one click away.']
        : ['Open this page in Chrome or Edge on your computer.', 'Click the install icon at the right end of the address bar (a small screen with a down arrow). Or open the three dots menu and choose "Cast, save and share", then "Install page as app".', 'Click Install. The DEP app then appears in the Start menu and can be pinned to the taskbar.'];
  openModal({
    title: 'Install the DEP app',
    body: h('div', { class: 'stack' },
      h('p', 'Put the portal on your phone or computer so it opens like any other app, with no searching in the browser.'),
      h('ol', steps.map((t) => h('li', t))),
      h('p', { class: 'hint' }, 'It still asks you to sign in. Nothing about the party is saved on the device except the page itself.')),
    actions: [],
  });
}
const installButton = () => (isInstalled() ? null : h('button', { class: 'btn light small install-btn', type: 'button', onclick: installApp }, 'Install app'));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // when a newer version of the app takes over, reload once so the person sees it straight away
  if (hadWorker) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
}

function buildShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Main' });
  const roleText = state.roles.length ? state.roles.map((r) => `${roleName(r)}${r.organizational_units ? ' · ' + r.organizational_units.name : ''}`).join(', ') : 'Member';
  view = h('main', { id: 'view', tabindex: '-1' });
  shellEl = h('div', { class: 'shell' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, 'DEP'), h('div', { class: 'brand-name' }, 'Membership', h('br'), 'Portal')),
      navEl,
      h('div', { class: 'sidebar-foot' }, h('div', { class: 'who' }, state.profile?.full_name || state.user.email), h('div', { class: 'role' }, roleText),
        h('div', { class: 'foot-actions' }, h('button', { class: 'btn light small', type: 'button', onclick: signOut }, icon('logout', 15), DEMO ? 'Switch user' : 'Sign out'), installButton()))),
    h('div', { class: 'main-col', onclick: (e) => { if (shellEl.classList.contains('open') && !e.target.closest('.icon-btn')) shellEl.classList.remove('open'); } },
      h('div', { class: 'topbar' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Menu', onclick: () => shellEl.classList.toggle('open') }, icon('menu')), h('b', 'DEP Membership Portal')),
      view));
  app.replaceChildren(...[DEMO ? h('div', { class: 'banner' }, 'Demo mode. All data is fake and lives in this browser tab only.') : null, shellEl].filter(Boolean));
}

setMount(() => {
  const want = state.user ? 'shell:' + state.user.id + ':' + state.roles.length : 'bare';
  if (want !== kind) {
    kind = want;
    if (state.user) buildShell();
    else { view = h('main', { id: 'view', class: 'bare' }); navEl = null; app.replaceChildren(...[DEMO ? h('div', { class: 'banner' }, 'Demo mode. All data is fake and lives in this browser tab only.') : null, view].filter(Boolean)); }
  }
  paintNav();
  if (state.user) refreshCounts();
  return view;
});

async function refreshCounts() {
  await refreshUnread();
  if (can('review')) { try { const { count } = await sb.from('v_my_review_queue').select('application_id', { count: 'exact', head: true }); queueCount = count || 0; } catch { queueCount = 0; } } else queueCount = 0;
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

const nat = { access: 'national' }; const rev = { access: 'review' }; const con = { access: 'contacts' }; const txt = { access: 'sms' };
route('/review', admin.reviewQueuePage, rev);
route('/applications', admin.applicationsPage, rev);
route('/memberships', admin.membershipsPage, rev);
route('/admins', admin.adminsPage, { access: 'manage_admins' });
route('/contacts', sms.contactsPage, con);
route('/meetings', meet.meetingsPage, con);
route('/meetings/:id', meet.meetingPage, con);
route('/checkin/:code', meet.checkInPage, pub);
route('/sms/new', sms.sendSmsPage, txt);
route('/sms', sms.smsHistoryPage, txt);
route('/sms/:id', sms.smsCampaignPage, txt);
route('/structure', admin.structurePage, nat);
route('/structure/:id', admin.structurePage, nat);
route('/settings', admin.settingsPage, nat);
route('/audit', admin.auditPage, nat);
route('/backup', backupPage, nat);
route('/events', rec.eventsPage, con);
route('/staff', rec.staffPage, { access: 'records' });
route('/assets', rec.assetsPage, { access: 'records' });

sb.auth.onAuthStateChange((ev) => {
  if (ev === 'PASSWORD_RECOVERY') navigate('/reset-password');
  if (ev === 'SIGNED_OUT' && state.user) loadContext().then(() => navigate('/login'));
});

await loadContext();
await start();
export { render };
