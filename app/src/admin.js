// Admin panel (admin role only; the server checks the role on every call).
//   Products and prices: rename a product, change its description, hide it, edit list and academic prices.
//   Add a product, Team and roles: preview screens of the full build (shown, not saved yet).
//   Quote requests: what customers sent with "Request a Quote".
// Saved edits apply to everyone on their next page load; closing the panel reloads this page.
import { api, site } from './session.js';

const PRICES = site.prices === true;   // a site without prices shows no price fields and saves none
const CUR = ['EUR', 'USD', 'CHF'];
const KINDS = { 'hil-device': 'HIL devices', 'hil-connect': 'HIL Connect cards', 'hil-compatible': 'HIL compatibles', 'third-party': 'Third-party', accessory: 'Accessories', other: 'Other' };
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e) ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};
const when = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export class AdminPanel {
  constructor({ lib, adapter }) {
    this.lib = lib; this.adapter = adapter;
    this.changed = false;
    this.tab = 'products';
    this.body = h('div', { className: 'adm-body' });
    this.status = h('span', { className: 'adm-status', role: 'status' });
    const tab = (id, label) => h('button', { type: 'button', className: 'adm-tab', onclick: () => this.show(id) }, label);
    this.tabs = { products: tab('products', PRICES ? 'Products and prices' : 'Products'), add: tab('add', 'Add a product'), team: tab('team', 'Team and roles'),
      quotes: tab('quotes', 'Quote requests') };
    this.dlg = h('dialog', { className: 'adm', 'aria-label': 'Admin panel' },
      h('div', { className: 'adm-head' },
        h('h2', {}, 'Admin panel'),
        h('nav', { className: 'adm-tabs' }, ...Object.values(this.tabs)),
        this.status,
        h('button', { type: 'button', className: 'btn', onclick: () => this.dlg.close() }, 'Close')),
      this.body);
    this.dlg.addEventListener('close', () => { if (this.changed) location.reload(); });
    document.body.append(this.dlg);
  }

  open() { this.dlg.showModal(); this.show(this.tab); }

  show(tab) {
    this.tab = tab;
    for (const [id, b] of Object.entries(this.tabs)) b.setAttribute('aria-pressed', String(id === tab));
    Promise.resolve(this[tab]()).catch((e) => this.body.replaceChildren(h('p', { className: 'tdlg-err' }, e.message)));
  }

  // ---------- products and prices ----------

  async products() {
    this.body.replaceChildren(h('p', { className: 'hint' }, 'Loading products…'));
    const data = await api('admin/products');
    const over = new Map(data.products.map(r => [r.id, r]));
    const price = new Map(data.prices.map(r => [r.product_id, r]));
    const pub = await this.adapter.loadJSON('packed/pricing-public.json');
    const academicIds = new Set(Object.keys(pub.academic.items));
    const O = this.adapter.originals;
    const rows = [...this.lib.products.entries()].map(([id, p]) => ({ id, kind: KINDS[p.kind] ? p.kind : 'other', name: O.names.get(id) ?? p.name }));
    for (const id of price.keys()) if (!this.lib.products.has(id)) rows.push({ id, kind: 'other', name: id });
    rows.sort((a, b) => Object.keys(KINDS).indexOf(a.kind) - Object.keys(KINDS).indexOf(b.kind) || a.name.localeCompare(b.name));

    const search = h('input', { type: 'search', placeholder: 'Search by name or id', 'aria-label': 'Search products' });
    const kind = h('select', { 'aria-label': 'Product group' }, h('option', { value: '' }, 'All groups'),
      ...Object.entries(KINDS).map(([k, v]) => h('option', { value: k }, v)));
    const onlyEdited = h('input', { type: 'checkbox' });
    const list = h('div', { className: 'adm-list' });
    const count = h('span', { className: 'hint' });
    const render = () => {
      const q = search.value.trim().toLowerCase();
      const shown = rows.filter(r => (!kind.value || r.kind === kind.value) && (!q || r.name.toLowerCase().includes(q) || r.id.includes(q))
        && (!onlyEdited.checked || over.has(r.id) || (price.get(r.id)?.updated_by ?? '').includes('@')));
      count.textContent = `${shown.length} of ${rows.length} products`;
      list.replaceChildren(...shown.map(r => this.row(r, over.get(r.id), price.get(r.id), academicIds.has(r.id))));
    };
    search.addEventListener('input', render);
    kind.addEventListener('change', render);
    onlyEdited.addEventListener('change', render);
    this.body.replaceChildren(
      h('div', { className: 'adm-tools' }, search, kind, h('label', { className: 'adm-check' }, onlyEdited, h('span', {}, 'Only edited')), count),
      h('p', { className: 'hint' }, PRICES ? 'Empty name or description keeps the catalogue text. An empty price means "on request". Saved changes go live for everyone on their next page load.'
        : 'Empty name or description keeps the catalogue text. Saved changes go live for everyone on their next page load.'),
      list);
    render();
  }

  row(r, o, p, hasAcademic) {
    const O = this.adapter.originals;
    const name = h('input', { value: o?.name ?? '', placeholder: r.name, maxLength: 200, 'aria-label': `Name of ${r.name}` });
    const desc = h('textarea', { value: o?.description ?? '', placeholder: O.descriptions.get(r.id) || 'No description in the catalogue', rows: 2, maxLength: 4000, 'aria-label': `Description of ${r.name}` });
    const vis = h('input', { type: 'checkbox', checked: o ? o.visible !== false : true });
    const moneyInputs = (vals, label) => Object.fromEntries(CUR.map(c => [c, h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal',
      value: vals?.[c] ?? '', placeholder: 'on request', 'aria-label': `${label} ${c} for ${r.name}` })]));
    const list = moneyInputs(p?.list, 'List price');
    const acad = hasAcademic || p?.academic ? moneyInputs(p?.academic, 'Academic price') : null;
    const save = h('button', { type: 'button', className: 'btn small primary', disabled: true }, 'Save');
    const msg = h('span', { className: 'hint adm-msg' }, p?.updated_by?.includes('@') || o ? `Last edit: ${o?.updated_by ?? p.updated_by}, ${when(o?.updated_at ?? p.updated_at)}` : '');
    const card = h('div', { className: 'adm-row' + (o?.visible === false ? ' is-hidden' : '') },
      h('div', { className: 'adm-id' }, h('strong', {}, r.name), h('code', {}, r.id), h('span', { className: 'adm-kind' }, KINDS[r.kind])),
      h('div', { className: 'adm-fields' },
        h('label', { className: 'tf' }, h('span', {}, 'Name shown'), name),
        h('label', { className: 'tf' }, h('span', {}, 'Description'), desc)),
      PRICES ? h('div', { className: 'adm-prices' },
        h('div', { className: 'adm-money' }, h('span', {}, 'List'), ...CUR.map(c => h('label', {}, h('em', {}, c), list[c]))),
        acad ? h('div', { className: 'adm-money' }, h('span', {}, 'Academic'), ...CUR.map(c => h('label', {}, h('em', {}, c), acad[c]))) : null) : null,
      h('div', { className: 'adm-act' }, h('label', { className: 'adm-check' }, vis, h('span', {}, 'Visible')), save, msg));
    const dirty = () => { save.disabled = false; msg.textContent = 'Not saved'; };
    for (const e of [name, desc, ...Object.values(list), ...(acad ? Object.values(acad) : [])]) e.addEventListener('input', dirty);
    vis.addEventListener('change', () => { dirty(); card.classList.toggle('is-hidden', !vis.checked); });
    const vals = (m) => Object.fromEntries(CUR.map(c => [c, m[c].value]));
    save.addEventListener('click', async () => {
      save.disabled = true; msg.textContent = 'Saving…';
      try {
        const res = await api('admin/products', { method: 'POST', body: { id: r.id, name: name.value, description: desc.value, visible: vis.checked,
          ...(PRICES ? { list: vals(list), academic: acad ? vals(acad) : null } : {}) } });
        msg.textContent = `Saved by ${res.updated_by}, ${when(res.updated_at)}`;
        this.changed = true;
        this.status.textContent = 'Changes saved. This page reloads when you close the panel.';
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    return card;
  }

  // ---------- preview screens: what the full build adds (nothing here is saved yet) ----------

  preview(text) {
    return h('p', { className: 'adm-preview' }, h('b', {}, 'Preview of the full build. '), text);
  }

  /** Add a new product: its data, 3D model, description file, specs, prices and what it works with. */
  add() {
    const field = (label, input) => h('label', { className: 'tf' }, h('span', {}, label), input);
    const msg = h('p', { className: 'adm-msg', role: 'status' });
    const drop = (title, accept, hint) => {
      const input = h('input', { type: 'file', accept, className: 'adm-file-input' });
      const name = h('span', { className: 'adm-file-name' }, hint);
      input.addEventListener('change', () => {
        const f = input.files[0];
        name.textContent = f ? `${f.name} · ${(f.size / 1024).toFixed(0)} KB` : hint;
      });
      return h('label', { className: 'adm-drop' }, h('strong', {}, title), name, input);
    };
    const specs = h('div', { className: 'adm-specs' });
    const specRow = (k = '') => specs.append(h('div', { className: 'adm-spec' },
      h('input', { value: k, placeholder: 'Spec, e.g. Analog outputs', 'aria-label': 'Spec name' }),
      h('input', { placeholder: 'Value, e.g. 16 channels, ±10 V', 'aria-label': 'Spec value' })));
    for (const k of ['Analog inputs', 'Analog outputs', 'Digital I/O']) specRow(k);
    const money = (label) => h('div', { className: 'adm-money' }, h('span', {}, label),
      ...CUR.map(c => h('label', {}, h('em', {}, c), h('input', { type: 'number', min: 0, step: 'any', placeholder: 'on request', 'aria-label': `${label} ${c}` }))));
    const devices = [...this.lib.products.entries()].filter(([, p]) => p.kind === 'hil-device');
    const sec = (title, ...kids) => h('section', { className: 'adm-sec' }, h('h3', {}, title), ...kids);
    const TYPES = ['HIL device', 'HIL Connect card', 'Interface board', 'Controller', 'HIL compatible', 'Third-party rack unit', 'Cable or accessory'];
    this.body.replaceChildren(
      this.preview('Admins add a new product here: data, 3D model and price in one place. In the full build, Save puts it in the configurator for everyone. The hardware team keeps making the same model files as today.'),
      h('div', { className: 'adm-form' },
        sec('1. Product',
          h('div', { className: 'adm-grid' },
            field('Product type', h('select', {}, ...TYPES.map(t => h('option', {}, t)))),
            field('Name', h('input', { placeholder: 'e.g. HIL Connect card, 24V AO' })),
            field('Part number', h('input', { placeholder: 'e.g. HC-AO24' })),
            field('Shown in group', h('select', {}, ...Object.values(KINDS).map(t => h('option', {}, t))))),
          field('Description', h('textarea', { rows: 3, placeholder: 'What it is and what it is for, as customers will read it.' }))),
        sec('2. 3D model and size',
          h('div', { className: 'adm-drops' },
            drop('3D model', '.glb', 'Drop a .glb file, exported from FreeCAD'),
            drop('Description file', '.json', 'Ports, anchors and seats (.json)'),
            drop('Front picture', 'image/*', 'Optional .png for the info panel')),
          h('div', { className: 'adm-grid' },
            field('Height (rack units)', h('input', { type: 'number', min: 0, placeholder: 'e.g. 2' })),
            field('Width (mm)', h('input', { type: 'number', min: 0 })),
            field('Depth (mm)', h('input', { type: 'number', min: 0 })),
            field('Weight (kg)', h('input', { type: 'number', min: 0, step: 'any' })))),
        sec('3. Specs shown in the info panel', specs,
          h('button', { type: 'button', className: 'btn small adm-left', onclick: () => specRow() }, '+ Add a spec')),
        sec('4. Prices', money('List'), money('Academic'),
          h('p', { className: 'hint' }, 'Empty means "on request". Customers never see these numbers.')),
        sec('5. Works with',
          h('div', { className: 'adm-checks' }, ...devices.map(([, p]) => h('label', { className: 'adm-check' }, h('input', { type: 'checkbox' }), h('span', {}, p.name)))),
          h('label', { className: 'adm-check' }, h('input', { type: 'checkbox', checked: true }), h('span', {}, 'Visible to customers after saving'))),
        h('div', { className: 'adm-form-act' },
          h('button', { type: 'button', className: 'btn', onclick: () => { msg.textContent = 'Preview: the full build shows the new model here in 3D, placed and checked against the rack rules.'; } }, 'Preview in 3D'),
          h('button', { type: 'button', className: 'btn primary', onclick: () => { msg.textContent = 'Preview: nothing was saved. In the full build, the product goes live for everyone on their next page load.'; } }, 'Save product'),
          msg)));
  }

  /** Who may do what. Company accounts are internal automatically; admins are named here. */
  team() {
    const ROLE = { admin: 'Admin', internal: 'Internal' };
    const people = [
      { email: 'luka.admin@typhoon-hil.com', role: 'admin', by: 'set up at launch', seen: 'today' },
      { email: 'luka.internal@typhoon-hil.com', role: 'internal', by: 'company account', seen: 'today' },
    ];
    const tbody = h('tbody');
    const msg = h('span', { className: 'adm-msg', role: 'status' });
    const draw = () => tbody.replaceChildren(...people.map(p => {
      const sel = h('select', { 'aria-label': `Role of ${p.email}` }, ...Object.entries(ROLE).map(([k, v]) => h('option', { value: k, selected: k === p.role }, v)));
      sel.addEventListener('change', () => { p.role = sel.value; msg.textContent = `Preview: ${p.email} would now be ${ROLE[p.role]}. Not saved.`; });
      return h('tr', {}, h('td', {}, p.email), h('td', {}, sel), h('td', { className: 'hint' }, p.by), h('td', { className: 'hint' }, p.seen));
    }));
    draw();
    const email = h('input', { type: 'email', placeholder: 'name.surname@typhoon-hil.com', 'aria-label': 'Email of the person to add' });
    const role = h('select', { 'aria-label': 'Role' }, h('option', { value: 'admin' }, 'Admin'), h('option', { value: 'internal' }, 'Internal'));
    const add = h('button', { type: 'button', className: 'btn primary' }, 'Add person');
    add.addEventListener('click', () => {
      const v = email.value.trim().toLowerCase();
      if (!/^[^@\s]+@typhoon-hil\.com$/.test(v)) { msg.textContent = 'Use a company address ending in @typhoon-hil.com.'; return; }
      if (people.some(p => p.email === v)) { msg.textContent = `${v} is already on the list.`; return; }
      people.push({ email: v, role: role.value, by: 'you, just now', seen: 'never' });
      email.value = ''; draw();
      msg.textContent = `Preview: ${v} added as ${ROLE[role.value]}. Not saved.`;
    });
    this.body.replaceChildren(
      this.preview('In the full build, staff sign in with their company account. Everyone with an @typhoon-hil.com account is Internal automatically. Admins are named here.'),
      h('div', { className: 'adm-tools' }, email, role, add, msg),
      h('table', { className: 'parts adm-team' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', {}, 'Role'), h('th', {}, 'Added by'), h('th', {}, 'Last sign-in'))),
        tbody),
      h('div', { className: 'adm-roles' },
        h('div', {}, h('strong', {}, 'Customer'), h('span', {}, 'Everyone not signed in. 3D configurator, parts list, Request a Quote. No prices.')),
        h('div', {}, h('strong', {}, 'Internal'), h('span', {}, 'Any @typhoon-hil.com account. Adds list prices, totals, Excel and CSV export.')),
        h('div', {}, h('strong', {}, 'Admin'), h('span', {}, 'Named people. Adds this panel: products, prices, team and quote requests.'))));
  }

  // ---------- quote requests ----------

  async quotes() {
    this.body.replaceChildren(h('p', { className: 'hint' }, 'Loading quote requests…'));
    const rows = await api('admin/quotes');
    if (!rows.length) { this.body.replaceChildren(h('p', { className: 'hint' }, 'No quote requests yet. Send one with "Request a Quote" in the customer view.')); return; }
    const items = (q) => (q.parts ?? []).reduce((n, g) => n + g.lines.filter(l => !l.included).reduce((a, l) => a + l.qty, 0), 0);
    this.body.replaceChildren(
      h('p', { className: 'hint' }, 'In production these also go to HubSpot, next to the leads Marketing already works with.'),
      h('div', { className: 'adm-quotes' }, ...rows.map(q => h('details', { className: 'adm-quote' },
        h('summary', {},
          h('strong', {}, q.name), h('span', {}, q.company ?? ''), h('a', { href: `mailto:${q.email}` }, q.email),
          h('span', { className: 'hint' }, `${items(q)} items · ${q.pricing} · ${when(q.created_at)}`)),
        q.message ? h('p', { className: 'adm-qmsg' }, q.message) : null,
        h('p', { className: 'hint' }, `Application area: ${q.vertical ?? '–'} · Country: ${q.country ?? '–'} · Sent as: ${q.viewer_role} · Currency: ${q.currency ?? '–'}`),
        h('table', { className: 'parts' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Part no.'), h('th', {}, 'Name'), h('th', {}, 'Qty'))),
          h('tbody', {}, ...(q.parts ?? []).flatMap(g => [
            h('tr', { className: 'group' }, Object.assign(h('td', {}, g.group), { colSpan: 3 })),
            ...g.lines.map(l => h('tr', {}, h('td', { className: 'pn' }, l.part ?? '–'), h('td', {}, l.name + (l.included ? ' (included)' : '')), h('td', { className: 'num' }, String(l.qty)))),
          ])))))));
  }
}
