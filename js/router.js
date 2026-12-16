import { state, isAdmin, isNational, can, canRecords } from './state.js';
import { spinner, errorPanel, emptyState, h } from './ui.js';

const routes = [];
let mountFn = null;
let token = 0;

export const setMount = (fn) => { mountFn = fn; };

/** access: 'public' | 'user' | 'admin' | 'national' */
export function route(pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, handler, opts: { access: 'user', ...opts } });
}

export function parseHash() {
  let raw = location.hash.slice(1);
  if (!raw.startsWith('/')) raw = '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

export function navigate(path, { replace = false } = {}) {
  const target = '#' + path;
  if (location.hash === target) { render(); return; }
  if (replace) location.replace(target); else location.hash = target;
}

export async function render() {
  const my = ++token;
  const { path, query } = parseHash();
  let match = null; let params = {};
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) { match = r; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); }); break; }
  }
  if (!match) { mountFn().replaceChildren(emptyState('Page not found', 'That page does not exist.', h('a', { class: 'btn', href: '#/' }, 'Go home'))); return; }

  const { access, redirectIfAuthed } = match.opts;
  // Remember an invitation link until the person has signed in or confirmed their email, even in another tab.
  if (path === '/accept-invite' && query.token) { try { localStorage.setItem('dep_invite', query.token); } catch { /* storage blocked */ } }
  if (access !== 'public' && !state.user) {
    sessionStorage.setItem('dep_return', location.hash);
    return navigate('/login', { replace: true });
  }
  if (state.user && access !== 'public' && path !== '/accept-invite') {
    let inv = null; try { inv = localStorage.getItem('dep_invite'); } catch { /* storage blocked */ }
    if (inv) return navigate('/accept-invite?token=' + encodeURIComponent(inv), { replace: true });
  }
  if (access === 'public' && redirectIfAuthed && state.user) return navigate('/', { replace: true });
  if ((access === 'admin' && !isAdmin()) || (access === 'national' && !isNational())) return navigate('/', { replace: true });
  if (['review', 'contacts', 'sms', 'manage_admins'].includes(access) && !can(access)) return navigate('/', { replace: true });
  if (access === 'records' && !canRecords()) return navigate('/', { replace: true });

  const view = mountFn();
  view.replaceChildren(spinner());
  try {
    const node = await match.handler({ params, query });
    if (my !== token) return;
    if (node) view.replaceChildren(node);
  } catch (e) {
    console.error(e);
    if (my === token) view.replaceChildren(errorPanel(e));
  }
  if (my === token) window.scrollTo(0, 0);
}

export function start() {
  window.addEventListener('hashchange', render);
  return render();
}
