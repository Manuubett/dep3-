// Tiny DOM helpers + shared UI pieces. All text goes through textContent / text nodes (no innerHTML).
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', plus: 'M12 5v14M5 12h14',
  bell: 'M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 004 0',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8M4 21a8 8 0 0116 0',
  inbox: 'M3 13l3-8h12l3 8M3 13v6h18v-6M3 13h5a4 4 0 008 0h5',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  users: 'M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7M21 20v-1a4 4 0 00-3-3.9M16 4.1a3.5 3.5 0 010 6.8',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  tree: 'M12 3v6M5 21v-6h14v6M12 9H5v6M12 9h7v6',
  cog: 'M12 15a3 3 0 100-6 3 3 0 000 6M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14 3h-4l-.6 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 000 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 002 1.2L10 21h4l.6-2.6a7 7 0 002-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z',
  scroll: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', book: 'M4 4h12a4 4 0 014 4v12H8a4 4 0 01-4-4zM8 8h8M8 12h8',
  logout: 'M9 21H5V3h4M16 17l5-5-5-5M21 12H9', menu: 'M4 6h16M4 12h16M4 18h16',
};

export function icon(name, size = 18) {
  const s = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', ICONS[name] || '');
  s.append(p);
  return s;
}

function add(el, kid) {
  if (kid === null || kid === undefined || kid === false || kid === true) return;
  if (Array.isArray(kid)) kid.forEach((k) => add(el, k));
  else if (kid instanceof Node) el.append(kid);
  else el.append(String(kid));
}

export function h(tag, attrs, ...kids) {
  if (attrs === undefined) attrs = null;
  if (attrs !== null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  const el = document.createElement(tag);
  let pendingValue;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') pendingValue = v;
    else if (k.length > 2 && k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  kids.forEach((k) => add(el, k));
  if (pendingValue !== undefined) el.value = pendingValue;
  return el;
}

/* ---------- formatting ---------- */
export const humanize = (s) => (s === 'national' ? 'Party HQ' : s ? String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const badge = (status) => h('span', { class: 'badge b-' + status }, humanize(status));
export const personName = (m) => (m ? [m.first_name, m.middle_name, m.last_name].filter(Boolean).join(' ') : '');
export const applicantLabel = (a) => (a.individual_members ? personName(a.individual_members) : a.organizations?.organization_name || '—');
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const fileSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

/* ---------- feedback ---------- */
export function toast(message, kind = 'info') {
  const t = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 7000 : 4500);
}

export async function withBusy(btn, fn) {
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try { return await fn(); }
  catch (e) { console.error(e); toast(e.message || 'Something went wrong', 'error'); }
  finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); } }
}

export function openModal({ title, body, actions = [], wide = false, onClose }) {
  const overlay = h('div', { class: 'modal-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { overlay.remove(); document.removeEventListener('keydown', onKey); if (onClose) onClose(); }
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') },
    h('div', { class: 'modal-head' }, h('h2', title), h('button', { class: 'icon-btn', type: 'button', onclick: close, 'aria-label': 'Close' }, '×')),
    h('div', { class: 'modal-body' }, body),
    actions.length ? h('div', { class: 'modal-actions' }, actions) : null);
  overlay.append(box);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  const first = box.querySelector('input, select, textarea');
  if (first) first.focus();
  return { close, el: box };
}

export function confirmDialog({ title = 'Are you sure?', message, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal({
      title, body: h('p', message), onClose: () => resolve(false),
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', onclick: () => { resolve(true); m.close(); } }, confirmText),
      ],
    });
  });
}

/** Ask for free text. Resolves to the string, or null if cancelled. */
export function promptDialog({ title, label, required = false, confirmText = 'Submit', danger = false, placeholder = '' }) {
  return new Promise((resolve) => {
    const ta = h('textarea', { placeholder, required });
    const err = h('small', { class: 'hint warn' });
    const m = openModal({
      title, onClose: () => resolve(null),
      body: [h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), ta), err],
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', onclick: () => {
          const v = ta.value.trim();
          if (required && !v) { err.textContent = 'This field is required.'; return; }
          resolve(v); m.close();
        } }, confirmText),
      ],
    });
  });
}

/* ---------- building blocks ---------- */
export const spinner = () => h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' });
export const emptyState = (title, text, action) => h('div', { class: 'empty' }, h('h3', title), h('p', text), action || null);
export const errorPanel = (e) => h('div', { class: 'card' }, h('h2', 'Something went wrong'), h('p', e.message || String(e)),
  h('button', { class: 'btn', onclick: () => location.reload() }, 'Reload'));
export const pageHeader = (title, subtitle, actions) =>
  h('div', { class: 'page-head' }, h('div', h('h1', title), subtitle ? h('p', subtitle) : null), actions ? h('div', { class: 'actions' }, actions) : null);
export const card = (title, ...kids) => h('section', { class: 'card' }, title ? h('h2', title) : null, ...kids);
export const field = (label, control, hint) =>
  h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);
export const select = (options, value, attrs = {}) =>
  h('select', { ...attrs, value }, options.map((o) => (typeof o === 'string' ? { value: o, label: humanize(o) } : o))
    .map((o) => h('option', { value: o.value }, o.label)));
export const kv = (pairs) => h('dl', { class: 'kv' }, pairs.filter(Boolean).map(([k, v]) => [h('dt', k), h('dd', v === undefined || v === null || v === '' ? '—' : v)]));
export const tableOf = (headers, rows, { onRowClick } = {}) =>
  h('div', { class: 'table-wrap' }, h('table', { class: 'stack' },
    h('thead', h('tr', headers.map((x) => h('th', { class: x.right ? 'right' : null }, x.label ?? x)))),
    // data-label lets phones show each row as a small card: "Phone: 0712 ..."
    h('tbody', rows.map((r) => h('tr', { class: onRowClick ? 'click' : null, onclick: onRowClick ? () => onRowClick(r) : null },
      r.cells.map((c, i) => h('td', { 'data-label': typeof headers[i] === 'string' ? headers[i] : (headers[i]?.label ?? '') }, c)))))));

export function pager({ page, pageSize, total, onPage }) {
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, total);
  return h('div', { class: 'pager' },
    h('span', { class: 'muted small' }, total ? `${from}–${to} of ${total}` : 'No results'),
    h('button', { class: 'btn small', disabled: page <= 1, onclick: () => onPage(page - 1) }, 'Previous'),
    h('button', { class: 'btn small', disabled: to >= total, onclick: () => onPage(page + 1) }, 'Next'));
}
