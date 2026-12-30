// The admin page (/admin). It asks for sign-in right away, then shows only the admin panel.
// Sign-in today: email and password, checked by the server. Production: company sign-in (SSO).
import { api, session, signIn } from './session.js';
import { rowDesc } from './racks.js';
import { uploadedDesc } from './partfit.js';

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
  const [{ createWebAdapter }, { AdminPanel }, { loadThumbs }] = await Promise.all([import('./adapters/web.js'), import('./admin.js'), import('./thumbs.js')]);
  const adapter = createWebAdapter('./'), load = (f) => adapter.loadJSON(`packed/${f}.json`);
  // The catalogue with the admin's edits on top. The catalogue's own names and texts come along in adapter.originals.
  const [catalog, index, units, rules, details, hc, boardFacts, channels, plain, , { names }] = await Promise.all([load('catalog'), load('models.index'), load('units'), load('rules'), load('details'),
    load('hilconnect-configurations'), load('interfaces/compatibility'), load('hilconnect-channels'), import('./adapters/artifact.js').then((m) => m.createArtifactAdapter('./').loadJSON('packed/units.json')), loadThumbs(adapter), api('admin/models')]);
  for (const m of index.models) m.name = names[m.id] ?? m.name;      // the uploaded ones: only admins get their names
  const products = new Map(catalog.products.map((p) => [p.id, p])), entries = new Map(index.models.map((m) => [m.id, m])), descs = new Map();
  await Promise.all(index.models.filter((m) => m.desc).map(async (m) => descs.set(m.id, rowDesc(await adapter.loadJSON('packed/' + m.desc), m))));
  // The facts rackmodel.js asks for, so the panel can say where a product will show up. No 3D library here.
  const lib = {
    products, entries, units, rules, hc, details, boardFacts, channels, pairs: new Map(catalog.pairs),
    ownBoxes: plain.third_party,                                                                   // the catalogue's own plain boxes, before any edit
    models: index.models.filter((m) => !['shelf', 'part'].includes(m.kind) && m.id !== 'blank-panel').sort((a, b) => a.name.localeCompare(b.name)),
    desc: (id) => descs.get(id) ?? null,
    hcConfiguration: (id) => hc.configurations.find((c) => c.id === id) ?? null,
    deviceOf: (model) => { const own = entries.get(model)?.device; if (own) return own; for (const [, p] of adapter.originals.products) if (p.kind === 'hil-device' && p.model === model) return p.name; return null; },
    product(id) {
      const p = products.get(id), e = entries.get(id);
      return p ? { id, name: p.name, kind: p.kind, model: p.model ?? null, device: p.device } : e ? { id, name: e.name, kind: e.kind, model: id } : null;
    },
    /** An uploaded 3D model joins (its row), or leaves (its id). */
    setModel(m) {
      const id = m.id ?? m;
      lib.models = lib.models.filter((x) => x.id !== id);
      entries.delete(id); descs.delete(id);
      if (typeof m === 'string') return;
      entries.set(id, m); descs.set(id, uploadedDesc(m.name, m.info));
      lib.models = [...lib.models, m].sort((a, b) => a.name.localeCompare(b.name));
    },
  };
  new AdminPanel({ lib, adapter, root });
}

if (session.isAdmin) showPanel().catch((e) => root.replaceChildren(h('p', { className: 'tdlg-err', style: 'padding:24px' }, e.message)));
else showLogin();
