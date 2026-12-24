// Admin panel: the whole admin page (/admin) after sign-in. The server checks the admin's pass on every call.
//   Products and prices: rename a product, change its description, hide it, edit list and academic prices.
//   Add a product: a new product, drawn as a plain rack box or with the 3D model of a HIL compatible.
//   Team and roles: who may sign in here. Add a person, give a new password, remove a person.
//   Quote requests: what customers sent with "Request a Quote".
// Saved edits apply to every visitor on their next page load.
import { api, site, session, signOut, keepToken } from './session.js';

const PRICES = site.prices === true;   // a site without prices shows no price fields and saves none
const CUR = ['EUR', 'USD', 'CHF'];
const BOX_COLOURS = ['graphite', 'steel', 'white'], BOX_MAX_UNITS = 12, PASSWORD_MIN = 12;   // the server checks the same limits
const KINDS = { 'hil-device': 'HIL devices', 'hil-connect': 'HIL Connect cards', 'hil-compatible': 'HIL compatibles', 'third-party': 'Third-party', accessory: 'Accessories', other: 'Other' };
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e) ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};
const when = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export class AdminPanel {
  /** lib: { products: Map of catalogue rows }. root: the element the page is drawn into. */
  constructor({ lib, adapter, root }) {
    this.lib = lib; this.adapter = adapter;
    this.tab = 'products';
    this.body = h('div', { className: 'adm-body' });
    this.status = h('span', { className: 'adm-status', role: 'status' });
    const tab = (id, label) => h('button', { type: 'button', className: 'adm-tab', onclick: () => this.show(id) }, label);
    this.tabs = { products: tab('products', PRICES ? 'Products and prices' : 'Products'), add: tab('add', 'Add a product'), team: tab('team', 'Team and roles'),
      quotes: tab('quotes', 'Quote requests') };
    root.replaceChildren(h('div', { className: 'adm' },
      h('header', { className: 'adm-head' },
        h('h1', {}, 'HIL Configurator admin'),
        h('nav', { className: 'adm-tabs' }, ...Object.values(this.tabs)),
        this.status,
        h('span', { className: 'adm-who', title: session.email }, session.email),
        h('button', { type: 'button', className: 'btn', onclick: () => signOut() }, 'Sign out')),
      this.body));
    this.show(this.tab);
  }

  show(tab) {
    this.tab = tab;
    for (const [id, b] of Object.entries(this.tabs)) b.setAttribute('aria-pressed', String(id === tab));
    // Every visit to a tab draws into a fresh box. A tab that is still loading when the admin moves on
    // keeps drawing into its old box, which is no longer on the page, so it cannot overwrite the new tab.
    const box = h('div', { className: 'adm-body' });
    this.body.replaceWith(box);
    this.body = box;
    Promise.resolve(this[tab]()).catch((e) => box.replaceChildren(h('p', { className: 'tdlg-err' }, e.message)));
  }

  // ---------- products and prices ----------

  async products() {
    const body = this.body;   // this visit's own box: see show()
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading products…'));
    const data = await api('admin/products');
    const over = new Map(data.products.map(r => [r.id, r]));
    const price = new Map(data.prices.map(r => [r.product_id, r]));
    const pub = await this.adapter.loadJSON('packed/pricing-public.json');
    const academicIds = new Set(Object.keys(pub.academic.items));
    const O = this.adapter.originals;
    const rows = [...this.lib.products.entries()].map(([id, p]) => ({ id, kind: KINDS[p.kind] ? p.kind : 'other', name: O.names.get(id) ?? p.name }));
    for (const id of price.keys()) if (!this.lib.products.has(id)) rows.push({ id, kind: 'other', name: id });
    rows.sort((a, b) => Object.keys(KINDS).indexOf(a.kind) - Object.keys(KINDS).indexOf(b.kind) || a.name.localeCompare(b.name));

    const search = h('input', { type: 'search', placeholder: 'Search by name or id', 'aria-label': 'Search products', value: this.find ?? '' });
    this.find = null;   // set by "Add a product", so the new product is the one on screen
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
    body.replaceChildren(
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
    const added = !!o?.look;   // a product an admin added: it has a part number field and can be deleted
    const sku = added ? h('input', { value: o.sku ?? '', maxLength: 60, 'aria-label': `Part number of ${r.name}` }) : null;
    const del = added ? h('button', { type: 'button', className: 'btn small adm-danger' }, 'Delete') : null;
    const moneyInputs = (vals, label) => Object.fromEntries(CUR.map(c => [c, h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal',
      value: vals?.[c] ?? '', placeholder: 'on request', 'aria-label': `${label} ${c} for ${r.name}` })]));
    const list = moneyInputs(p?.list, 'List price');
    const acad = hasAcademic || p?.academic ? moneyInputs(p?.academic, 'Academic price') : null;
    const save = h('button', { type: 'button', className: 'btn small primary', disabled: true }, 'Save');
    const msg = h('span', { className: 'hint adm-msg' }, p?.updated_by?.includes('@') || o ? `Last edit: ${o?.updated_by ?? p.updated_by}, ${when(o?.updated_at ?? p.updated_at)}` : '');
    const card = h('div', { className: 'adm-row' + (o?.visible === false ? ' is-hidden' : '') },
      h('div', { className: 'adm-id' }, h('strong', {}, r.name), h('code', {}, r.id), h('span', { className: 'adm-kind' }, KINDS[r.kind]),
        added ? h('span', { className: 'adm-tag' }, o.look.box ? `added · plain box, ${o.look.box.units}U` : 'added · copy of a HIL compatible') : null),
      h('div', { className: 'adm-fields' },
        h('label', { className: 'tf' }, h('span', {}, 'Name shown'), name),
        added ? h('label', { className: 'tf' }, h('span', {}, 'Part number'), sku) : null,
        h('label', { className: 'tf' }, h('span', {}, 'Description'), desc)),
      PRICES ? h('div', { className: 'adm-prices' },
        h('div', { className: 'adm-money' }, h('span', {}, 'List'), ...CUR.map(c => h('label', {}, h('em', {}, c), list[c]))),
        acad ? h('div', { className: 'adm-money' }, h('span', {}, 'Academic'), ...CUR.map(c => h('label', {}, h('em', {}, c), acad[c]))) : null) : null,
      h('div', { className: 'adm-act' }, h('label', { className: 'adm-check' }, vis, h('span', {}, 'Visible')), save, del, msg));
    const dirty = () => { save.disabled = false; msg.textContent = 'Not saved'; };
    if (added) {
      sku.addEventListener('input', dirty);
      del.addEventListener('click', async () => {
        if (del.textContent === 'Delete') { del.textContent = 'Really delete?'; return; }
        del.disabled = true; msg.textContent = 'Deleting…';
        try {
          await api('admin/products', { method: 'POST', body: { action: 'delete', id: r.id } });
          this.lib.products.delete(r.id);
          this.adapter.reloadOverrides();
          this.status.textContent = `${r.name} was deleted.`;
          card.remove();
        } catch (e) { msg.textContent = e.message; del.disabled = false; del.textContent = 'Delete'; }
      });
    }
    for (const e of [name, desc, ...Object.values(list), ...(acad ? Object.values(acad) : [])]) e.addEventListener('input', dirty);
    vis.addEventListener('change', () => { dirty(); card.classList.toggle('is-hidden', !vis.checked); });
    const vals = (m) => Object.fromEntries(CUR.map(c => [c, m[c].value]));
    save.addEventListener('click', async () => {
      save.disabled = true; msg.textContent = 'Saving…';
      try {
        const res = await api('admin/products', { method: 'POST', body: { id: r.id, name: name.value, description: desc.value, visible: vis.checked, ...(added ? { sku: sku.value } : {}),
          ...(PRICES ? { list: vals(list), academic: acad ? vals(acad) : null } : {}) } });
        msg.textContent = `Saved by ${res.updated_by}, ${when(res.updated_at)}`;
        this.status.textContent = 'Changes saved. Visitors see them on their next page load.';
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    return card;
  }

  // ---------- add a product ----------

  /**
   * A new product for the configurator. It is drawn with what the app already has: a plain rack box of a
   * given height, or the 3D model of a HIL compatible. A brand-new 3D model is still packed by the developer.
   */
  add() {
    const field = (label, input) => h('label', { className: 'tf' }, h('span', {}, label), input);
    const sec = (title, ...kids) => h('section', { className: 'adm-sec' }, h('h3', {}, title), ...kids);
    const msg = h('p', { className: 'adm-msg', role: 'status' });
    const name = h('input', { placeholder: 'e.g. Rack Mount UPS 1500 VA', maxLength: 200, required: true });
    const sku = h('input', { placeholder: 'optional', maxLength: 60 });
    const desc = h('textarea', { rows: 3, maxLength: 4000, placeholder: 'What it is and what it is for, as customers will read it.' });
    const units = h('select', {}, ...Array.from({ length: BOX_MAX_UNITS }, (_, i) => h('option', { value: String(i + 1) }, `${i + 1}U`)));
    const colour = h('select', {}, ...BOX_COLOURS.map(c => h('option', { value: c }, c[0].toUpperCase() + c.slice(1))));
    const bases = [...this.lib.products.entries()].filter(([, p]) => p.kind === 'hil-compatible' && p.model && !p.added);
    const base = h('select', {}, ...bases.map(([id, p]) => h('option', { value: id }, p.name)));
    const asBox = h('input', { type: 'radio', name: 'look', checked: true });
    const asCopy = h('input', { type: 'radio', name: 'look', disabled: !bases.length });
    const visible = h('input', { type: 'checkbox', checked: true });
    const boxFields = h('div', { className: 'adm-grid' }, field('Height', units), field('Colour', colour));
    const copyFields = h('div', { className: 'adm-grid', hidden: true }, field('Same 3D model and connections as', base));
    const pick = () => { boxFields.hidden = !asBox.checked; copyFields.hidden = asBox.checked; };
    asBox.addEventListener('change', pick); asCopy.addEventListener('change', pick);
    const save = h('button', { type: 'button', className: 'btn primary' }, 'Save product');
    save.addEventListener('click', async () => {
      if (!name.value.trim()) { msg.textContent = 'Give the product a name.'; name.focus(); return; }
      save.disabled = true; msg.textContent = 'Saving…';
      try {
        const look = asBox.checked ? { box: { units: Number(units.value), colour: colour.value } } : { base: base.value };
        const res = await api('admin/products', { method: 'POST', body: { action: 'add', name: name.value, sku: sku.value, description: desc.value, visible: visible.checked, look } });
        const from = look.base ? this.lib.products.get(look.base) : null;
        this.lib.products.set(res.id, { id: res.id, name: res.look.name, kind: from ? from.kind : 'third-party', ...(from ? { model: from.model } : {}), added: true });
        this.adapter.originals.names.set(res.id, res.look.name);
        this.adapter.reloadOverrides();
        this.status.textContent = `${res.look.name} was added. Visitors see it on their next page load.`;
        this.find = res.look.name;
        this.show('products');
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    this.body.replaceChildren(
      h('div', { className: 'adm-form' },
        sec('1. Product',
          h('div', { className: 'adm-grid' }, field('Name', name), field('Part number', sku)),
          field('Description', desc)),
        sec('2. How it looks in the rack',
          h('label', { className: 'adm-check' }, asBox, h('span', {}, 'A plain rack box. It goes into the Third-party group.')),
          boxFields,
          h('label', { className: 'adm-check' }, asCopy, h('span', {}, 'A copy of a HIL compatible. It uses that 3D model and connects to HIL devices the same way.')),
          copyFields,
          h('p', { className: 'hint' }, 'A product with its own new 3D model still needs the developer: the model file has to be packed into the app.')),
        h('label', { className: 'adm-check' }, visible, h('span', {}, 'Visible to customers after saving')),
        h('div', { className: 'adm-form-act' }, save, msg)));
    name.focus();
  }

  // ---------- team ----------

  /** The people who may sign in here. Today each has a password; company sign-in (SSO) replaces the passwords later. */
  async team() {
    const body = this.body;   // this visit's own box: see show()
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading the team…'));
    const { me, people } = await api('admin/team');
    const tbody = h('tbody');
    const msg = h('span', { className: 'adm-msg', role: 'status' });
    const call = async (body, done) => {
      msg.textContent = 'Saving…';
      try { done(await api('admin/team', { method: 'POST', body })); } catch (e) { msg.textContent = e.message; }
    };
    const newPassword = () => h('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: `Password, ${PASSWORD_MIN} characters or more`, 'aria-label': 'Password' });
    const draw = () => tbody.replaceChildren(...people.map(p => {
      const acts = h('div', { className: 'adm-acts' });
      if (p.source === 'panel') {
        const pass = newPassword(), set = h('button', { type: 'button', className: 'btn small' }, 'New password');
        pass.hidden = true;
        set.addEventListener('click', () => {
          if (pass.hidden) { pass.hidden = false; set.textContent = 'Save password'; pass.focus(); return; }
          if (pass.value.length < PASSWORD_MIN) { msg.textContent = `The password needs ${PASSWORD_MIN} characters or more.`; return; }
          call({ action: 'password', email: p.email, password: pass.value }, (res) => {
            if (res.token) keepToken(res.token);
            msg.textContent = p.email === me ? 'Your password was changed.' : `New password saved for ${p.email}. They have to sign in again.`;
            draw();
          });
        });
        acts.append(pass, set);
        if (p.email !== me) {
          const del = h('button', { type: 'button', className: 'btn small adm-danger' }, 'Remove');
          del.addEventListener('click', () => {
            if (del.textContent === 'Remove') { del.textContent = 'Really remove?'; return; }
            call({ action: 'remove', email: p.email }, () => { people.splice(people.indexOf(p), 1); msg.textContent = `${p.email} can no longer sign in.`; draw(); });
          });
          acts.append(del);
        }
      }
      return h('tr', {},
        h('td', {}, p.email, p.email === me ? h('span', { className: 'adm-tag' }, 'you') : null),
        h('td', {}, 'Admin'),
        h('td', { className: 'hint', 'data-l': 'Added by' }, p.source === 'setup' ? 'set up with the site' : `${p.added_by ?? '–'}, ${when(p.added_at)}`),
        h('td', { className: 'hint', 'data-l': 'Last sign-in' }, p.source === 'setup' ? '–' : when(p.last_seen) || 'never'),
        h('td', {}, acts));
    }));
    draw();
    const email = h('input', { type: 'email', placeholder: 'name.surname@typhoon-hil.com', 'aria-label': 'Email of the person to add' });
    const pass = newPassword();
    const add = h('button', { type: 'button', className: 'btn primary' }, 'Add admin');
    add.addEventListener('click', () => {
      const v = email.value.trim().toLowerCase();
      if (!/^[^@\s]+@typhoon-hil\.com$/.test(v)) { msg.textContent = 'Use a company address ending in @typhoon-hil.com.'; return; }
      if (pass.value.length < PASSWORD_MIN) { msg.textContent = `The password needs ${PASSWORD_MIN} characters or more.`; return; }
      call({ action: 'add', email: v, password: pass.value }, (res) => {
        people.push(res.person); email.value = ''; pass.value = ''; draw();
        msg.textContent = `${v} can now sign in. Give them the password yourself: the app sends no email.`;
      });
    });
    body.replaceChildren(
      h('p', { className: 'hint' }, 'Everyone on this list can sign in here and change products, quote requests and this list. When company sign-in arrives, the passwords go away and the list stays.'),
      h('div', { className: 'adm-tools' }, email, pass, add, msg),
      h('table', { className: 'parts adm-team' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', {}, 'Role'), h('th', {}, 'Added by'), h('th', {}, 'Last sign-in'), h('th', {}, ''))),
        tbody),
      h('div', { className: 'adm-roles' },
        h('div', {}, h('strong', {}, 'Customer'), h('span', {}, 'Everyone on the configurator page. No sign-in. 3D configurator, parts list, Request a Quote.')),
        h('div', {}, h('strong', {}, 'Admin'), h('span', {}, 'The people named above. This panel: products, team and quote requests.')),
        h('div', { className: 'is-later' }, h('strong', {}, 'Staff'), h('span', {}, 'Not in this version. Comes later, together with prices.'))));
  }

  // ---------- quote requests ----------

  async quotes() {
    const body = this.body;   // this visit's own box: see show()
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading quote requests…'));
    const rows = await api('admin/quotes');
    if (!rows.length) { body.replaceChildren(h('p', { className: 'hint' }, 'No quote requests yet. Send one with "Request a Quote" on the configurator page.')); return; }
    const items = (q) => (q.parts ?? []).reduce((n, g) => n + g.lines.filter(l => !l.included).reduce((a, l) => a + l.qty, 0), 0);
    body.replaceChildren(
      h('p', { className: 'hint' }, 'In production these also go to HubSpot, next to the leads Marketing already works with.'),
      h('div', { className: 'adm-quotes' }, ...rows.map(q => h('details', { className: 'adm-quote' },
        h('summary', {},
          h('strong', {}, q.name), h('span', {}, q.company ?? ''), h('a', { href: `mailto:${q.email}` }, q.email),
          h('span', { className: 'hint' }, `${items(q)} items · ${q.pricing} · ${when(q.created_at)}`)),
        q.message ? h('p', { className: 'adm-qmsg' }, q.message) : null,
        h('p', { className: 'hint' }, `Market vertical: ${q.vertical ?? '–'} · Job function: ${q.job_function ?? '–'} · Country: ${q.country ?? '–'}`),
        h('table', { className: 'parts' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Part no.'), h('th', {}, 'Name'), h('th', {}, 'Qty'))),
          h('tbody', {}, ...(q.parts ?? []).flatMap(g => [
            h('tr', { className: 'group' }, Object.assign(h('td', {}, g.group), { colSpan: 3 })),
            ...g.lines.map(l => h('tr', {}, h('td', { className: 'pn' }, l.part ?? '–'), h('td', {}, l.name + (l.included ? ' (included)' : '')), h('td', { className: 'num' }, String(l.qty)))),
          ])))))));
  }
}
