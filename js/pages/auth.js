import { sb } from '../supabase.js';
import { DEMO } from '../config.js';
import { loadContext, state, can } from '../state.js';
import { navigate } from '../router.js';
import { h, field, withBusy, toast } from '../ui.js';
import { LEVELS, callout } from '../widgets.js';
import { humanize } from '../ui.js';

export async function afterLogin() {
  await loadContext();
  const back = sessionStorage.getItem('dep_return');
  sessionStorage.removeItem('dep_return');
  navigate(back ? back.slice(1) : '/');
}

function split(...form) {
  return h('div', { class: 'auth-split' },
    h('aside', { class: 'auth-aside' },
      h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, 'DEP'), h('div', { class: 'brand-name' }, 'Devolution Empowerment Party')),
      h('h2', 'Membership is approved by the people closest to you first.'),
      h('p', 'Your application starts at your ward and climbs through four levels, from ward to Party HQ. You can see exactly where it stands at every step.'),
      h('ol', { class: 'chain mini' }, LEVELS.map((l) => h('li', { class: 'link', }, h('span', { class: 'node' }), h('b', humanize(l)))))),
    h('div', { class: 'auth-main' }, ...form));
}

export async function loginPage() {
  const email = h('input', { type: 'email', required: true, autocomplete: 'username', placeholder: 'you@example.org' });
  const pw = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    withBusy(btn, async () => {
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
      if (error) throw new Error(/invalid login/i.test(error.message) ? 'Email or password is incorrect.' : error.message);
      await afterLogin();
    });
  } }, field('Email', email), field('Password', pw), btn);

  const card = h('div', { class: 'auth-card' }, h('h1', 'Sign in'), h('p', { class: 'muted' }, 'Use the email you registered with.'), form,
    h('div', { class: 'auth-links' }, h('a', { href: '#/forgot' }, 'Forgot password?'), h('a', { href: '#/register' }, 'Create an account')));

  const extra = [];
  if (DEMO) {
    const { DEMO_PERSONAS } = await import('../demo.js');
    extra.push(h('div', { class: 'card persona-card' }, h('h3', 'Try the demo as'),
      h('p', { class: 'hint' }, 'No password needed. Nothing is saved after you reload.'),
      h('div', { class: 'personas' }, DEMO_PERSONAS.map((p) => h('button', { class: 'persona', type: 'button', onclick: (ev) => withBusy(ev.currentTarget, async () => {
        await sb.auth.signInWithPassword({ email: p.email, password: 'demo' }); await afterLogin();
      }) }, h('b', p.name), h('small', p.role))))));
  }
  return split(card, ...extra);
}

export function registerPage() {
  const name = h('input', { required: true, autocomplete: 'name' });
  const phone = h('input', { type: 'tel', required: true, autocomplete: 'tel', placeholder: '07xx xxx xxx' });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  const agree = h('input', { type: 'checkbox', required: true });
  const out = h('div');
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Create account');
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    withBusy(btn, async () => {
      const { data, error } = await sb.auth.signUp({ email: email.value.trim(), password: pw.value,
        options: { data: { full_name: name.value.trim(), phone_number: phone.value.trim() }, emailRedirectTo: location.origin + location.pathname } });
      if (error) throw new Error(error.message);
      if (data.session) { toast('Account created.', 'success'); await afterLogin(); return; }
      form.replaceWith(callout('ok', h('b', 'Check your email. '), `We sent a confirmation link to ${email.value.trim()}. Open it, then sign in.`));
    });
  } }, field('Full name', name), field('Phone number', phone), field('Email', email), field('Password', pw, 'At least 8 characters.'),
  h('label', { class: 'check' }, agree, h('span', 'I agree that the party may use my details to process my membership.')), btn);
  return split(h('div', { class: 'auth-card' }, h('h1', 'Create your account'), h('p', { class: 'muted' }, 'You will add your ward and documents when you apply.'), form, out,
    h('div', { class: 'auth-links' }, h('span', 'Already registered?'), h('a', { href: '#/login' }, 'Sign in'))));
}

export function forgotPage() {
  const email = h('input', { type: 'email', required: true, autocomplete: 'username' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Send reset link');
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    withBusy(btn, async () => {
      const { error } = await sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin + location.pathname });
      if (error) throw new Error(error.message);
      form.replaceWith(callout('ok', 'If that email has an account, a reset link is on its way.'));
    });
  } }, field('Email', email), btn);
  return split(h('div', { class: 'auth-card' }, h('h1', 'Reset your password'), h('p', { class: 'muted' }, 'We will email you a link to choose a new one.'), form,
    h('div', { class: 'auth-links' }, h('a', { href: '#/login' }, 'Back to sign in'))));
}

export function resetPasswordPage() {
  const pw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Save new password');
  return h('div', { class: 'auth-card' }, h('h1', 'Choose a new password'),
    h('form', { onsubmit: (e) => { e.preventDefault(); withBusy(btn, async () => {
      const { error } = await sb.auth.updateUser({ password: pw.value });
      if (error) throw new Error(error.message);
      toast('Password updated.', 'success'); navigate('/');
    }); } }, field('New password', pw, 'At least 8 characters.'), btn));
}

const forgetInvite = () => { try { localStorage.removeItem('dep_invite'); } catch { /* storage blocked */ } };
export function acceptInvitePage({ query }) {
  const btn = h('button', { class: 'btn primary', type: 'button' }, 'Accept invitation');
  const later = h('button', { class: 'btn', type: 'button', onclick: () => { forgetInvite(); navigate('/'); } }, 'Not now');
  return h('div', { class: 'auth-card' }, h('h1', 'Administrator invitation'),
    h('p', 'You have been invited to help run the party. Accept to receive your administrator role.'),
    h('p', { class: 'hint' }, `Signed in as ${state.profile?.email || ''}. The invitation only works for the email address it was sent to.`),
    query.token ? h('div', { class: 'actions' }, btn, later) : callout('warn', 'This link is missing its invitation code. Ask the person who invited you to send the link again.'),
    (btn.onclick = () => withBusy(btn, async () => {
      const { rpc } = await import('../supabase.js');
      await rpc('accept_admin_invitation', { p_token: query.token });
      forgetInvite(); await loadContext(); toast('Invitation accepted. Your tools are ready.', 'success'); navigate(can('review') ? '/review' : can('contacts') ? '/contacts' : '/');
    }), null));
}
