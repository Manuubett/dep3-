import { h, humanize, fmtDate } from './ui.js';

export const LEVELS = ['ward', 'constituency', 'county', 'national'];
export const STATUS_TEXT = {
  draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', rejected: 'Not approved', approved: 'Approved', withdrawn: 'Withdrawn',
};

/** The five-step approval chain. `timeline` rows come from v_application_timeline. */
export function approvalChain(app, timeline) {
  const byLevel = Object.fromEntries(timeline.map((t) => [t.approval_level, t]));
  const levels = byLevel.branch ? ['branch', ...LEVELS] : LEVELS; // older applications may still show a branch step
  return h('ol', { class: 'chain', 'aria-label': 'Approval path' }, levels.map((lvl) => {
    const t = byLevel[lvl];
    const state = t ? t.decision : (app.application_status === 'draft' ? 'idle' : 'waiting');
    const note = !t ? (app.application_status === 'draft' ? 'After you submit' : 'Not reached yet')
      : t.decision === 'pending' ? 'Waiting for review'
      : `${t.decision === 'approved' ? 'Approved' : 'Not approved'} ${fmtDate(t.decided_at)}`;
    return h('li', { class: 'link ' + state },
      h('span', { class: 'node', 'aria-hidden': 'true' }),
      h('b', humanize(lvl)),
      h('span', { class: 'unit' }, t?.unit_name || ''),
      h('small', note));
  }));
}

export function statusLine(app) {
  const s = app.application_status;
  if (s === 'draft') return 'Draft. Add your documents, then submit it for review.';
  if (s === 'submitted' || s === 'under_review') return `Waiting for ${app.current_approval_level === 'national' ? 'Party HQ' : app.current_approval_level} review.`;
  if (s === 'approved') return 'Approved. Your membership is active.';
  if (s === 'rejected') return 'This application was not approved.';
  return 'Withdrawn.';
}

export const typeText = (t) => (t === 'organization' ? 'Organisation' : 'Individual');

export function callout(kind, ...kids) { return h('div', { class: 'callout ' + kind }, ...kids); }
