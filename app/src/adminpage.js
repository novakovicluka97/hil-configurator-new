// The admin page (/admin). It asks for sign-in right away, then shows only the admin panel.
// Sign-in today: email and password, checked by the server. Production: company sign-in (SSO).
import { session, signIn } from './session.js';

const LOGO = 'https://www.typhoon-hil.com/wp-content/uploads/2024/12/typhoon-hil-logo.svg';
const root = document.getElementById('admin');
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e) ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};

function showLogin() {
  const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'username', placeholder: 'name@typhoon-hil.com' });
  const pass = h('input', { type: 'password', name: 'password', required: true, autocomplete: 'current-password' });
  const err = h('p', { className: 'tdlg-err', role: 'alert', hidden: true });
  const btn = h('button', { type: 'submit', className: 'tbtn wide' }, 'Sign in');
  const form = h('form', { className: 'login-form' },
    h('label', { className: 'tf' }, h('span', {}, 'Email'), email),
    h('label', { className: 'tf' }, h('span', {}, 'Password'), pass),
    err, btn,
    h('p', { className: 'login-note' }, 'For Typhoon HIL admins only. Customers never need an account.'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; btn.textContent = 'Signing in…'; err.hidden = true;
    try { await signIn(email.value, pass.value); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Sign in'; pass.select(); }
  });
  root.replaceChildren(h('div', { className: 'login-page' },
    h('div', { className: 'login' },
      h('div', { className: 'login-brand' }, h('img', { src: LOGO, alt: 'Typhoon HIL', width: 64, height: 64 })),
      h('h1', {}, 'Admin sign-in'),
      h('p', { className: 'login-sub' }, 'HIL Configurator: products and quote requests.'),
      form)));
  email.focus();
}

async function showPanel() {
  root.replaceChildren(h('p', { className: 'hint', style: 'padding:24px' }, 'Loading…'));
  const [{ createWebAdapter }, { AdminPanel }] = await Promise.all([import('./adapters/web.js'), import('./admin.js')]);
  const adapter = createWebAdapter('./');
  // The catalogue with the admin's edits on top, and the catalogue's own texts (adapter.originals) for the placeholders.
  const [catalog] = await Promise.all([adapter.loadJSON('packed/catalog.json'), adapter.loadJSON('packed/details.json')]);
  new AdminPanel({ lib: { products: new Map(catalog.products.map((p) => [p.id, p])) }, adapter, root });
}

if (session.isAdmin) showPanel().catch((e) => root.replaceChildren(h('p', { className: 'tdlg-err', style: 'padding:24px' }, e.message)));
else showLogin();
