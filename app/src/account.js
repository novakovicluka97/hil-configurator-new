// Account bar (top of the right panel) and the Typhoon HIL sign-in screen.
// Mockup sign-in: email only. Production: "Sign in with Microsoft" for @typhoon-hil.com accounts.
import { session, site, signIn, signOut, ROLES } from './session.js';

const LOGO = 'https://www.typhoon-hil.com/wp-content/uploads/2024/12/typhoon-hil-logo.svg';
// What each demo account gets. A site without prices (site.prices false) does not mention them.
const P = site.prices === true;
const DEMO = [
  ['luka.admin@typhoon-hil.com', 'Admin', P ? 'edit products, prices, see quote requests' : 'edit products, see quote requests'],
  ['luka.internal@typhoon-hil.com', 'Internal', P ? 'customer view plus list prices' : 'staff view'],
  ['luka.external@typhoon-hil.com', 'External', P ? 'customer view, no prices' : 'customer view'],
];

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e) ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};

export class AccountUI {
  constructor({ lib, adapter }) {
    this.lib = lib; this.adapter = adapter;
    this.buildBar();
    this.buildLogin();
    // the website around us (its header's person icon) can open the sign-in screen
    addEventListener('message', (e) => { if (e.data?.type === 'hilcfg:open-login') this.openLogin(); });
  }

  buildBar() {
    const bar = h('div', { className: 'account', id: 'account' });
    const chip = h('span', { className: `role-chip role-${session.role}` }, ROLES[session.role].label);
    if (!session.signedIn) {
      bar.append(chip, h('button', { type: 'button', className: 'linkbtn', onclick: () => this.openLogin() }, 'Typhoon staff? Sign in'));
    } else {
      const who = h('span', { className: 'who', title: session.email }, session.email);
      const out = h('button', { type: 'button', className: 'linkbtn', onclick: () => signOut() }, 'Sign out');
      bar.append(chip, who, out);
      if (session.isAdmin) {
        const adm = h('button', { type: 'button', className: 'btn small primary admin-open' }, 'Admin panel');
        adm.addEventListener('click', async () => {
          const { AdminPanel } = await import('./admin.js');
          (this.admin ??= new AdminPanel({ lib: this.lib(), adapter: this.adapter })).open();
        });
        bar.append(adm);
      }
    }
    document.querySelector('.topbar').prepend(bar);
    const sub = document.querySelector('#rack-panel .sub');
    if (sub) sub.textContent = session.seesPrices
      ? 'Build, cable and price a test rack. List prices, internal.'
      : 'Build and cable your HIL test rack in 3D, then request a quote.';
  }

  buildLogin() {
    const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'username', placeholder: 'name@typhoon-hil.com' });
    const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', placeholder: 'Leave empty in this demo' });
    const err = h('p', { className: 'tdlg-err', role: 'alert', hidden: true });
    const btn = h('button', { type: 'submit', className: 'tbtn wide' }, 'Sign in');
    const form = h('form', { className: 'login-form' },
      h('label', { className: 'tf' }, h('span', {}, 'Email'), email),
      h('label', { className: 'tf' }, h('span', {}, 'Password'), pass),
      err, btn,
      h('div', { className: 'demo' },
        h('div', { className: 'demo-title' }, 'Demo accounts (click to fill in)'),
        ...DEMO.map(([e, role, what]) => h('button', { type: 'button', className: 'demo-acc', onclick: () => { email.value = e; email.focus(); } },
          h('strong', {}, role), h('span', {}, e), h('em', {}, what)))),
      h('p', { className: 'login-note' }, 'In the live version, staff sign in with their Typhoon HIL company account (single sign-on). Customers never need an account.'),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      btn.disabled = true; btn.textContent = 'Signing in…'; err.hidden = true;
      try { await signIn(email.value); }
      catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Sign in'; }
    });
    this.login = h('dialog', { className: 'tdlg login', 'aria-label': 'Sign in to Typhoon HIL' },
      h('button', { type: 'button', className: 'tdlg-x', 'aria-label': 'Close', onclick: () => this.login.close() }, '×'),
      h('div', { className: 'login-brand' }, h('img', { src: LOGO, alt: 'Typhoon HIL', width: 64, height: 64 })),
      h('h2', {}, 'Sign in'),
      h('p', { className: 'login-sub' }, P ? 'Typhoon HIL staff see list prices and internal tools.' : 'Typhoon HIL staff sign in here for internal tools.'),
      form);
    document.body.append(this.login);
    this.email = email;
  }

  openLogin() {
    if (session.signedIn) return;
    this.login.showModal();
    this.email.focus();
  }
}
