import { $, call, el, form, input } from './lib.js';

const box = $('box');
const query = new URLSearchParams(location.search);
const link = { token_hash: query.get('token_hash') ?? '', code: query.get('code') ?? '' };
const hasLink = Boolean(link.token_hash || link.code);

const email = () => input('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email', maxlength: 254 });
const newPassword = (label = 'Password') => [
  input(label, { name: 'password', type: 'password', required: true, minlength: 10, maxlength: 72, autocomplete: 'new-password' }),
  el('p', { class: 'hint' }, 'At least 10 characters.'),
];
const submit = (label) => el('button', { class: 'primary' }, label);
const enter = () => location.assign('/app');

function show(title, ...content) {
  document.title = `${title} · Peshi`;
  box.replaceChildren(el('h1', {}, title), ...content.filter(Boolean));
}
const aside = (text, href, label) => el('p', { class: 'aside' }, text, ' ', el('a', { href }, label));

const sent = (address, what) => show('Check your email',
  el('p', {}, `We sent a link to ${address}. ${what}`),
  el('p', { class: 'muted' }, 'Nothing there after a few minutes? Look in spam. If you already have an account, sign in instead.'),
  aside('', '/signin', 'Back to sign in'));

const badLink = (title, text, href, label) => show(title, el('p', {}, text), el('a', { class: 'button primary', href }, label));

const pages = {
  '/signin': () => show('Sign in',
    form({}, [
      email(),
      input('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
      submit('Sign in'),
    ], async (body) => { await call('POST', '/auth/signin', body); enter(); }),
    aside('', '/forgot', 'Forgot your password?'),
    aside('New to Peshi?', '/signup', 'Create an account')),

  '/signup': async () => {
    const { needsCode } = await call('GET', '/auth/options');
    show('Create your account',
      form({}, [
        input('Your name', { name: 'name', required: true, maxlength: 120, autocomplete: 'name' }),
        email(),
        newPassword(),
        needsCode ? input('Invite code', { name: 'code', required: true, maxlength: 100, autocomplete: 'off' }) : null,
        submit('Create account'),
      ], async (body) => { await call('POST', '/auth/signup', body); sent(body.email, 'Open it to confirm your address.'); }),
      aside('Already have an account?', '/signin', 'Sign in'));
  },

  '/forgot': () => show('Choose a new password',
    el('p', {}, 'We will email you a link to set a new one.'),
    form({}, [email(), submit('Send the link')], async (body) => {
      await call('POST', '/auth/forgot', body);
      sent(body.email, 'Open it to choose a new password.');
    }),
    aside('', '/signin', 'Back to sign in')),

  '/confirm': () => {
    if (!hasLink) {
      badLink('This link did not work', 'It may have expired, or your email may already be confirmed. Try signing in.', '/signin', 'Sign in');
      return;
    }
    // A button, so that mail scanners opening the link do not use it up.
    show('Confirm your email', form({}, [submit('Confirm and continue')], async () => {
      try {
        await call('POST', '/auth/confirm', link);
        enter();
      } catch (err) {
        badLink('Sign in to continue', `${err.message} If your email is already confirmed, just sign in.`, '/signin', 'Sign in');
      }
    }));
  },

  '/reset': () => {
    if (!hasLink) {
      badLink('This link did not work', 'It may have expired or been used already.', '/forgot', 'Get a new link');
      return;
    }
    show('Choose a new password', form({}, [newPassword('New password'), submit('Save and sign in')], async (body) => {
      await call('POST', '/auth/reset', { ...link, ...body });
      enter();
    }));
  },
};

try {
  await pages[location.pathname]();
} catch (err) {
  show('Something went wrong', el('p', {}, err.message));
}
// The link's secret should not stay in the address bar or history.
if (location.search) history.replaceState(null, '', location.pathname);
