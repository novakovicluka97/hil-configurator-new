// Admin panel: the whole admin page (/admin) after sign-in. The server checks the admin's pass on every call.
//   Products: change a product's name, part number, type, 3D model and internal notes, what it works with (adminrules.js), or hide it.
//   Add a product: a new product, with any 3D model the app has, or drawn as a plain rack box.
//   Team and roles: who may sign in here. Add a person, give a new password, remove a person.
//   Quote requests: what customers sent with "Request a Quote", and whether their email went out.
// Saved edits apply to every visitor on their next page load.
import { api, session, signOut, keepToken } from './session.js';
import { thumbUrl } from './thumbs.js';
import { readModel, boxText } from './adapters/web.js';
import { SHELF, fitsARack, onShelf } from './rackmodel.js';
import { RuleFields } from './adminrules.js';
import { CHASSIS, pairKey, parallelOk } from './fits.js';
import { cardsOf } from './layout.js';
import { hcCode, codeLine } from './hccode.js';

const BOX_COLOURS = ['graphite', 'steel', 'white'], BOX_MAX_UNITS = 12, PASSWORD_MIN = 12;   // the server checks the same limits
// what happened to the email that goes to the visitor after a quote request (quote.php, column email_state)
const MAILED = { sent: 'email sent', failed: 'email failed', limit: 'no email: daily limit', skipped: 'no email: test address', off: 'no email: not set up' };
// The types a product can have (the server knows the same list). models: which 3D models it can take, by the model's own kind; none given: all.
const KINDS = {
  'hil-device': { name: 'HIL devices', one: 'HIL device' },
  'hil-connect': { name: 'HIL Connect and cards', one: 'HIL Connect or card' },
  'hil-compatible': { name: 'HIL Compatible® devices', one: 'HIL Compatible® device' },
  'hil-interface-board': { name: 'Interface boards', one: 'Interface board (desk)', models: ['hil-interface-board'] },
  controller: { name: 'Controllers', one: 'Controller (desk)', models: ['controller'] },
  rack: { name: 'Racks', one: 'Rack', models: ['rack'] },
  accessory: { name: 'Accessories', one: 'Accessory' },
  'third-party': { name: 'Extras', one: 'Extra' },
};
const MODEL_GROUPS = { rack: 'Racks', 'hil-device': 'HIL devices', 'hil-connect': 'HIL Connect', card: 'HIL Connect cards', 'hil-compatible': 'HIL Compatible® devices',
  'hil-interface-board': 'Interface boards', controller: 'Controllers', accessory: 'Accessories', 'third-party': 'Extras' };
const CHASSIS_PRODUCT = 'hil-connect-chassis';
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k in e) ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
};
/** The short name under a product's title: always made from the title. The id that saved setups and rules use stays hidden and never changes. */
const slug = (name) => name.toLowerCase().replaceAll('+', ' plus ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const NOTES = 'Notes (not visible externally)';
const CANNOT_PICK = 'visitors cannot pick it';
const when = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export class AdminPanel {
  /** lib: the catalogue and its rules, as rackmodel.js reads them, without any 3D (made in adminpage.js). root: the element the page is drawn into. */
  constructor({ lib, adapter, root }) {
    this.lib = lib; this.adapter = adapter;
    this.tab = 'products';
    this.body = h('div', { className: 'adm-body' });
    this.status = h('span', { className: 'adm-status', role: 'status' });
    const tab = (id, label) => h('button', { type: 'button', className: 'adm-tab', onclick: () => this.show(id) }, label);
    this.tabs = { products: tab('products', 'Products'), add: tab('add', 'Add a product'), team: tab('team', 'Team and roles'),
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
    this.open3d = null;
    this.ruleFields = new Map();       // the rule fields of the cards on this page: product id -> RuleFields
    for (const [id, b] of Object.entries(this.tabs)) b.setAttribute('aria-pressed', String(id === tab));
    // Every visit to a tab draws into a fresh box. A tab that is still loading when the admin moves on
    // keeps drawing into its old box, which is no longer on the page, so it cannot overwrite the new tab.
    const box = h('div', { className: 'adm-body' });
    this.body.replaceWith(box);
    this.body = box;
    Promise.resolve(this[tab]()).catch((e) => box.replaceChildren(h('p', { className: 'tdlg-err' }, e.message)));
  }

  // ---------- products ----------

  async products() {
    const body = this.body;   // this visit's own box: see show()
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading products…'));
    const data = await api('admin/products');
    const over = new Map(data.products.map(r => [r.id, r]));
    this.notes = data.notes ?? {};     // the catalogue's own notes. Only the admin route gives them out.
    const order = Object.keys(KINDS);
    const rows = [...this.lib.products.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));

    const search = h('input', { type: 'search', placeholder: 'Search by name', 'aria-label': 'Search products', value: this.find ?? '' });
    this.find = null;   // set by "Add a product", so the new product is the one on screen
    const kind = h('select', { 'aria-label': 'Product type' }, h('option', { value: '' }, 'All types'),
      ...Object.entries(KINDS).map(([k, v]) => h('option', { value: k }, v.name)));
    const onlyEdited = h('input', { type: 'checkbox' });
    const list = h('div', { className: 'adm-list' });
    const count = h('span', { className: 'hint' });
    // Each product's card is made once, when it is first shown, and kept: a search does not throw away what was typed.
    const cards = new Map();
    const card = (p) => { if (!cards.has(p.id)) cards.set(p.id, this.row(p, over)); return cards.get(p.id); };
    const render = () => {
      const q = search.value.trim().toLowerCase();
      const shown = rows.filter(p => this.lib.products.has(p.id) && (!kind.value || p.kind === kind.value) && (!q || p.name.toLowerCase().includes(q) || slug(p.name).includes(q))
        && (!onlyEdited.checked || over.has(p.id)));
      count.textContent = `${shown.length} of ${rows.length} products`;
      list.replaceChildren(...shown.map(card));
    };
    search.addEventListener('input', render);
    kind.addEventListener('change', render);
    onlyEdited.addEventListener('change', render);
    body.replaceChildren(
      h('div', { className: 'adm-tools' }, search, kind, h('label', { className: 'adm-check' }, onlyEdited, h('span', {}, 'Only edited')), count),
      h('p', { className: 'hint' }, 'Click into any text and change it. Saved changes go live for everyone on their next page load.'),
      list);
    render();
  }

  /** One product with everything an admin can change. `over`: the saved edits by product id. */
  row(p, over) {
    const O = this.adapter.originals, first = O.products.get(p.id), text = O.details.get(p.id) ?? { sku: '' };
    const added = !first, o = over.get(p.id);
    // What the catalogue itself says. A product an admin added has no such text to go back to.
    const own = added ? null : { name: first.name, sku: text.sku, kind: first.kind, model: p.system ? CHASSIS : first.model ?? this.ownBox(p.id), description: this.notes[p.id] ?? '' };
    const now = { name: p.name, sku: o?.sku ?? own?.sku ?? '', kind: p.kind, model: this.modelValue(p), description: o?.description ?? own?.description ?? '' };

    const name = h('input', { value: now.name, maxLength: 200 });
    const sku = h('input', { value: now.sku, maxLength: 60, placeholder: 'none' });
    const desc = h('textarea', { value: now.description, rows: 3, maxLength: 4000, placeholder: 'No notes yet' });
    const look = this.lookFields(p, now.kind, now.model);
    const rules = new RuleFields(this.lib, h, (k, m) => this.rowAs(p, k, m), p.specs);
    this.ruleFields.set(p.id, rules);
    rules.show(now.kind, now.model);
    const vis = this.visibleBox(!p.hidden);
    const title = h('strong', {}, p.name), short = h('code', {}, slug(p.name)), where = h('span', { className: 'adm-tag' }), pic = h('div', { className: 'adm-pic' });
    const see = h('button', { type: 'button', className: 'btn small' }, 'View in 3D');
    const save = h('button', { type: 'button', className: 'btn small primary', disabled: true }, 'Save');
    const back = own ? h('button', { type: 'button', className: 'btn small' }, 'Back to original') : null;
    const del = added ? h('button', { type: 'button', className: 'btn small adm-danger' }, 'Delete') : null;
    const msg = h('span', { className: 'hint adm-msg', role: 'status' }, o ? `Last edit: ${o.updated_by}, ${when(o.updated_at)}` : '');
    const field = (label, input) => h('label', { className: 'tf' }, h('span', {}, label), input);

    const card = h('div', { className: 'adm-row', 'data-product': p.id },
      h('div', { className: 'adm-look' }, pic, see),
      h('div', { className: 'adm-fields' },
        h('div', { className: 'adm-id' }, title, where, added ? h('span', { className: 'adm-tag' }, 'added by an admin') : null, short),
        h('div', { className: 'adm-pair' }, field('Name', name), field('Part number', sku), field('Type', look.kind), field('3D model', look.model), look.box),
        look.note,
        rules.el,
        field(NOTES, desc)),
      h('div', { className: 'adm-act' }, h('label', { className: 'adm-check' }, vis.el, h('span', {}, 'Visible')), save, back, del, msg));

    const draw = () => {
      const m = look.value();
      this.picture(pic, m);
      see.hidden = m === 'none';
      where.textContent = this.placeOf(p.id, look.kind.value, m);
      vis.follow(where.textContent);
      card.classList.toggle('is-hidden', !vis.el.checked);
      if (this.open3d?.card === card) this.show3D(card, pic, m, name.value, rules.size());
    };
    const differs = () => own && (name.value.trim() !== own.name || sku.value.trim() !== own.sku || look.kind.value !== own.kind || look.value() !== own.model
      || desc.value.trim() !== own.description.trim() || rules.differs());
    const touch = () => { save.disabled = false; msg.textContent = 'Not saved'; if (back) back.hidden = !differs(); };
    if (back) back.hidden = !differs();
    for (const e of [name, sku, desc]) e.addEventListener('input', touch);
    name.addEventListener('input', () => { short.textContent = slug(name.value); });
    vis.el.addEventListener('change', () => { touch(); card.classList.toggle('is-hidden', !vis.el.checked); });
    look.onchange = () => { rules.show(look.kind.value, look.value()); touch(); draw(); };
    rules.onchange = (what) => { touch(); if (what === 'size' && this.open3d?.card === card) draw(); };
    see.addEventListener('click', () => (this.open3d?.card === card ? this.close3D() : this.show3D(card, pic, look.value(), name.value, rules.size(), see, draw)));
    back?.addEventListener('click', () => {
      name.value = own.name; sku.value = own.sku; desc.value = own.description; look.set(own.kind, own.model); rules.show(own.kind, own.model, true);
      short.textContent = slug(own.name);
      touch(); draw();
      msg.textContent = 'The original is back. Press Save to keep it.';
    });
    draw();

    del?.addEventListener('click', async () => {
      if (del.textContent === 'Delete') { del.textContent = 'Really delete?'; return; }
      del.disabled = true; msg.textContent = 'Deleting…';
      try {
        await api('admin/products', { method: 'POST', body: { action: 'delete', id: p.id } });
        this.lib.products.delete(p.id);
        for (const k of [...this.lib.pairs.keys()]) if (k.split('|').includes(p.id)) this.lib.pairs.delete(k);
        this.adapter.reloadOverrides();
        this.status.textContent = `${p.name} was deleted.`;
        card.remove();
      } catch (e) { msg.textContent = e.message; del.disabled = false; del.textContent = 'Delete'; }
    });
    save.addEventListener('click', async () => {
      if (!name.value.trim() && !own) { msg.textContent = 'Give the product a name.'; name.focus(); return; }
      save.disabled = true; msg.textContent = 'Saving…';
      // An emptied text goes back to the catalogue's. What equals the catalogue is sent empty, so a later catalogue change still comes through.
      if (own) { name.value ||= own.name; sku.value ||= own.sku; desc.value ||= own.description; }
      const m = look.value(), k = look.kind.value, keep = (v, same) => (own && v === same ? '' : v);
      try {
        const body = { id: p.id, name: keep(name.value.trim(), own?.name), sku: keep(sku.value.trim(), own?.sku), description: keep(desc.value.trim(), own?.description.trim()),
          kind: keep(k, own?.kind), model: keep(m, own?.model), visible: vis.wanted, specs: rules.value(), pairs: rules.pairs() };
        const res = await api('admin/products', { method: 'POST', body });
        over.set(p.id, { ...o, ...body, sku: body.sku || null, description: body.description || null, updated_at: res.updated_at, updated_by: res.updated_by });
        const { like, device } = this.rowAs(p, k, m);
        Object.assign(p, { name: name.value.trim(), kind: k, hidden: !vis.wanted, model: undefined, box: undefined, noModel: m === 'none', like, device, specs: body.specs }, p.system ? {} : readModel(m));
        rules.specs = body.specs;
        this.keepPairs(p.id, body.pairs);
        title.textContent = p.name; short.textContent = slug(p.name);
        this.adapter.reloadOverrides();
        msg.textContent = `Saved by ${res.updated_by}, ${when(res.updated_at)}`;
        this.status.textContent = 'Changes saved. Visitors see them on their next page load.';
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    return card;
  }

  /** The product as it would be with this type and 3D model: what the rules look at. p: its row, or null for a new product. */
  rowAs(p, kind, m) {
    const model = p?.system ? undefined : readModel(m).model;
    let like;
    for (const [id, o] of this.adapter.originals.products) if (model && o.model === model && id !== p?.id) { like = { id, kind: o.kind }; break; }
    const own = p && !p.added && this.adapter.originals.products.get(p.id);
    return { ...p, id: p?.id ?? 'self', name: p?.name ?? 'New product', added: !p || !!p.added, kind, model, like,
      device: kind !== 'hil-device' ? null : own?.kind === 'hil-device' ? own.name : this.lib.deviceOf(model) };
  }

  /** Keep saved "Connects with" pairs, and tick them on the other device's card too. */
  keepPairs(id, pairs) {
    for (const [other, on] of Object.entries(pairs)) {
      if (on === null) this.lib.pairs.delete(pairKey(id, other)); else this.lib.pairs.set(pairKey(id, other), on);
    }
    for (const other of Object.keys(pairs)) if (other !== id) this.ruleFields.get(other)?.follow(id, parallelOk(this.lib, id, other));
  }

  // ---------- type, 3D model and picture ----------

  /** The plain box the catalogue itself gives a product without a 3D model, else 'none'. */
  ownBox(id) {
    const g = this.lib.ownBoxes[id];
    return g ? boxText({ units: g.rack_units, colour: g.colour ?? this.lib.units.generic_box.default_colour }) : 'none';
  }
  /** The model of a product as one text: a model id, 'none' or 'box:2:graphite'. */
  modelValue(p) { return p.system ? CHASSIS : p.model ?? (p.box ? boxText(p.box) : p.noModel ? 'none' : this.ownBox(p.id)); }

  /** The fields for type and 3D model. The list of models follows the type. */
  lookFields(p, kind0, model0) {
    const locked = p?.id === CHASSIS_PRODUCT || !!p?.system;
    const kind = h('select', { disabled: locked }, ...Object.entries(KINDS).map(([k, v]) => h('option', { value: k }, v.one)));
    const model = h('select', { disabled: locked });
    const units = h('select', {}, ...Array.from({ length: BOX_MAX_UNITS }, (_, i) => h('option', { value: String(i + 1) }, `${i + 1}U`)));
    const colour = h('select', {}, ...BOX_COLOURS.map(c => h('option', { value: c }, c[0].toUpperCase() + c.slice(1))));
    const box = h('div', { className: 'adm-box' }, h('label', { className: 'tf' }, h('span', {}, 'Height'), units), h('label', { className: 'tf' }, h('span', {}, 'Colour'), colour));
    const note = h('p', { className: 'hint', hidden: true });
    const fields = { kind, model, box, note, onchange: () => {},
      value: () => (model.value === 'box' ? boxText({ units: units.value, colour: colour.value }) : model.value),
      set: (k, m) => {
        const b = readModel(m).box;
        kind.value = k;
        if (b) { units.value = String(b.units); colour.value = b.colour; }
        fill(b ? 'box' : m);
      } };
    const isCard = () => this.lib.entries.get(model0)?.kind === 'card';
    const fill = (want) => {
      // a card, a board or a controller is held by its plugs and seats, so it can only take a model of its own sort
      const only = KINDS[kind.value].models ?? (kind.value === 'hil-connect' && isCard() ? ['card'] : null);
      const all = [...this.lib.models].filter(m => (only ? only.includes(m.kind) : m.kind !== 'rack'));
      const groups = Object.entries(MODEL_GROUPS).map(([k, label]) => [label, all.filter(m => m.kind === k)]).filter(([, l]) => l.length);
      const mine = MODEL_GROUPS[kind.value];
      groups.sort(([a], [b]) => (b === mine) - (a === mine));       // the models of this type come first
      const opts = [...(only ? [] : [['none', 'No 3D model'], ['box', 'Plain rack box']]), ...(only && want === 'none' ? [['none', 'No 3D model']] : [])];
      model.replaceChildren(...opts.map(([v, l]) => h('option', { value: v }, l)),
        ...groups.map(([label, l]) => h('optgroup', { label }, ...l.map(m => h('option', { value: m.id }, m.name)))));
      model.value = want;
      if (model.selectedIndex < 0) model.value = opts[0]?.[0] ?? (all.find(m => m.id === 'rack-42u') ?? all[0]).id;
      box.hidden = model.value !== 'box';
      note.textContent = p?.system ? 'This system is a HIL Connect with the maker\'s controller, so its type and 3D model are fixed.'
        : kind.value === 'rack' ? ''
        : locked ? 'The type and the 3D model of the HIL Connect are fixed: its slots and cards are built around them.'
        : only ? 'The list shows only models of the same sort, because their plugs and seats are part of the model.' : '';
      note.hidden = !note.textContent;
    };
    kind.addEventListener('change', () => { fill(model.value); fields.onchange('kind'); });
    model.addEventListener('change', () => { box.hidden = model.value !== 'box'; fields.onchange('model'); });
    for (const e of [units, colour]) e.addEventListener('change', () => fields.onchange('box'));
    fields.set(kind0, model0);
    return fields;
  }

  /** Where a visitor finds a product of this type with this model, in a few words. */
  placeOf(id, kind, m) {
    id ??= 'new-product';
    const { model = null, box } = readModel(m), entry = this.lib.entries.get(model);
    if (kind === 'hil-interface-board' || kind === 'controller') return entry?.kind === kind ? 'Desk only' : `No 3D model: ${CANNOT_PICK}`;
    if (kind === 'hil-connect' && entry?.kind === 'card') return 'In a HIL Connect';
    if (m === 'none') return `No 3D model: ${CANNOT_PICK}`;
    if (kind === 'rack') return 'Choice of racks';
    // the rack's own rules answer, asked about this product as it would be after saving
    const P = this.lib.products.get(id) ?? { id, name: 'New product' }, third_party = { ...this.lib.units.third_party };
    if (box) third_party[id] = { rack_units: box.units, colour: box.colour };
    const lib = { ...this.lib, units: { ...this.lib.units, third_party },
      product: (x) => (x === id ? { id, name: P.name, kind, model, device: kind === 'hil-device' ? P.device ?? this.lib.deviceOf(model) : null } : this.lib.product(x)) };
    const rack = fitsARack(lib, onShelf(lib, id) ? { product: SHELF, carries: id } : { product: id });
    if (kind === 'hil-device' && entry?.kind === 'hil-device') return 'Rack and desk';
    return rack ? 'Rack' : `This model does not fit a rack: ${CANNOT_PICK}`;
  }

  /**
   * The "Visible" tick. A product that visitors cannot pick shows it off and locked, whatever the admin chose.
   * The admin's own choice is kept in `wanted`, and that is what gets saved: the tick comes back once the product has a model that works.
   */
  visibleBox(wanted) {
    const el = h('input', { type: 'checkbox' });
    const box = { el, wanted, follow: (place) => {
      const locked = place.endsWith(CANNOT_PICK);
      el.disabled = locked;
      el.checked = !locked && box.wanted;
    } };
    el.addEventListener('change', () => { box.wanted = el.checked; });
    return box;
  }

  /** The small ready-made picture of a model. Browsers fetch it only when its row comes into view. */
  picture(el, m) {
    const { model, box } = readModel(m), url = model ? thumbUrl(model) : null;
    el.replaceChildren(url ? h('img', { src: url, alt: '', loading: 'lazy', width: 240, height: 160 })
      : box ? h('span', { className: 'adm-boxpic', style: `height:${Math.min(100, 12 + box.units * 8)}px;background:${this.lib.units.generic_box.colours[box.colour]}` })
        : h('span', { className: 'hint' }, 'No picture'));
  }

  /** Put the one shared 3D view into `el`. */
  async show3D(card, el, m, name, size = null, button = null, close = null) {
    if (button) { this.close3D(); this.open3d = { card, button, close }; button.textContent = 'Close 3D'; }
    const { model, box } = readModel(m), G = this.lib.units.generic_box;
    if (!model && !box) { if (card) this.close3D(); return; }
    try {
      this.preview ??= import('./preview3d.js').then(({ Preview3D }) => new Preview3D(this.adapter));
      const p = await this.preview;
      if (card && this.open3d?.card !== card) return;
      p.el.setAttribute('aria-label', '3D view. Drag to turn, scroll to zoom.');
      el.classList.add('is-3d');
      el.replaceChildren(p.el);
      await p.show(model ? { entry: this.lib.entries.get(model), size, desc: this.lib.desc(model) } : { box: { units: box.units, hex: G.colours[box.colour], depth: G.depth_mm, name: name || 'New product' } });
    } catch (e) { this.preview = null; el.replaceChildren(h('span', { className: 'hint' }, `No 3D view: ${e.message}`)); }
  }

  close3D() {
    const o = this.open3d;
    if (!o) return;
    this.open3d = null;
    o.button.textContent = 'View in 3D';
    o.card.querySelector('.adm-pic').classList.remove('is-3d');
    o.close();
  }

  // ---------- add a product ----------

  /** A new product, with any 3D model the app has or as a plain rack box. A brand-new 3D model is still packed by the developer. */
  add() {
    const field = (label, input) => h('label', { className: 'tf' }, h('span', {}, label), input);
    const sec = (title, ...kids) => h('section', { className: 'adm-sec' }, h('h3', {}, title), ...kids);
    const msg = h('p', { className: 'adm-msg', role: 'status' });
    const name = h('input', { placeholder: 'e.g. Rack Mount UPS 1500 VA', maxLength: 200, required: true });
    const sku = h('input', { placeholder: 'optional', maxLength: 60 });
    const desc = h('textarea', { rows: 3, maxLength: 4000, placeholder: 'Only admins see this.' });
    const look = this.lookFields(null, 'third-party', 'box:1:graphite');
    const rules = new RuleFields(this.lib, h, (k, m) => this.rowAs(null, k, m));
    const visible = this.visibleBox(true);
    const view = h('div', { className: 'adm-view' }), where = h('span', { className: 'adm-tag' });
    const draw = () => {
      const m = look.value();
      where.textContent = this.placeOf(null, look.kind.value, m);
      visible.follow(where.textContent);
      if (m === 'none') { view.classList.remove('is-3d'); this.picture(view, m); } else this.show3D(null, view, m, name.value.trim(), rules.size());
    };
    look.onchange = () => { rules.show(look.kind.value, look.value()); draw(); };
    rules.onchange = (what) => { if (what === 'size') draw(); };
    rules.show(look.kind.value, look.value());
    name.addEventListener('change', () => { if (look.model.value === 'box') draw(); });   // the box carries the name on its front
    const save = h('button', { type: 'button', className: 'btn primary' }, 'Save product');
    save.addEventListener('click', async () => {
      if (!name.value.trim()) { msg.textContent = 'Give the product a name.'; name.focus(); return; }
      save.disabled = true; msg.textContent = 'Saving…';
      try {
        const m = look.value(), kind = look.kind.value, title = name.value.trim();
        const res = await api('admin/products', { method: 'POST', body: { action: 'add', name: title, sku: sku.value, description: desc.value, visible: visible.wanted, kind, model: m, specs: rules.value(), pairs: rules.pairs() } });
        const { like, device } = this.rowAs(null, kind, m), { self, ...pairs } = rules.pairs();
        this.keepPairs(res.id, self === undefined ? pairs : { ...pairs, [res.id]: self });
        this.lib.products.set(res.id, { like, device, specs: rules.value(), id: res.id, name: title, catalogName: title, kind, hidden: !visible.wanted, added: true, noModel: m === 'none', ...readModel(m) });
        this.adapter.reloadOverrides();
        this.status.textContent = `${title} was added. Visitors see it on their next page load.`;
        this.find = title;
        this.show('products');
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    this.body.replaceChildren(
      h('div', { className: 'adm-form' },
        sec('1. Product',
          h('div', { className: 'adm-grid' }, field('Name', name), field('Part number', sku)),
          field(NOTES, desc)),
        sec('2. Type and 3D model',
          h('div', { className: 'adm-new' },
            h('div', { className: 'adm-fields' }, field('Type', look.kind), field('3D model', look.model), look.box, look.note, rules.el,
              h('p', { className: 'hint' }, 'Shown to visitors: ', where),
              h('p', { className: 'hint' }, 'A 3D model that is not in the list still needs the developer: the model file has to be packed into the app.')),
            view)),
        h('label', { className: 'adm-check' }, visible.el, h('span', {}, 'Visible to customers after saving')),
        h('div', { className: 'adm-form-act' }, save, msg)));
    draw();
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
        h('div', {}, h('strong', {}, 'Admin'), h('span', {}, 'The people named above. This panel: products, team and quote requests.'))));
  }

  // ---------- quote requests ----------

  /** The configuration code of every HIL Connect in a request, for the hardware team. The setup comes from a visitor: nothing in it is trusted. */
  hcCodes(q) {
    const items = Array.isArray(q.config?.items) ? q.config.items : [];
    const rows = items.filter(it => it && !it.system && this.lib.product(it.product)?.model === CHASSIS).map(it => {
      const { code, why } = hcCode(this.lib, cardsOf(it, this.lib)), name = it.label ?? this.lib.hcConfiguration(it.configuration)?.name;
      return h('li', {}, h('span', {}, `U${Number(it.unit) || '?'}, HIL Connect${name ? `, ${name}` : ''}`), code ? codeLine(code) : h('span', { className: 'hint' }, why));
    });
    return rows.length ? h('div', { className: 'adm-codes' }, h('strong', {}, 'HIL Connect codes'), h('ul', {}, ...rows)) : null;
  }

  async quotes() {
    const body = this.body;   // this visit's own box: see show()
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading quote requests…'));
    const rows = await api('admin/quotes');
    if (!rows.length) { body.replaceChildren(h('p', { className: 'hint' }, 'No quote requests yet. Send one with "Request a Quote" on the configurator page.')); return; }
    const items = (q) => (q.parts ?? []).reduce((n, g) => n + g.lines.filter(l => !l.included).reduce((a, l) => a + l.qty, 0), 0);
    body.replaceChildren(
      h('p', { className: 'hint' }, 'Each visitor gets an email with their parts list and a link that opens their setup. Sending the requests on to HubSpot comes later.'),
      h('div', { className: 'adm-quotes' }, ...rows.map(q => h('details', { className: 'adm-quote' },
        h('summary', {},
          h('strong', {}, q.name), h('span', {}, q.company ?? ''), h('a', { href: `mailto:${q.email}` }, q.email),
          h('span', { className: 'hint' }, `${items(q)} items · ${when(q.created_at)}`),
          h('span', { className: 'adm-tag' }, MAILED[q.email_state] ?? 'no email sent')),
        q.message ? h('p', { className: 'adm-qmsg' }, q.message) : null,
        h('p', { className: 'hint' }, `Market vertical: ${q.vertical ?? '–'} · Job function: ${q.job_function ?? '–'} · Country: ${q.country ?? '–'}`),
        this.hcCodes(q),
        h('table', { className: 'parts' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Part no.'), h('th', {}, 'Name'), h('th', {}, 'Qty'))),
          h('tbody', {}, ...(q.parts ?? []).flatMap(g => [
            h('tr', { className: 'group' }, Object.assign(h('td', {}, g.group), { colSpan: 3 })),
            ...g.lines.map(l => h('tr', {}, h('td', { className: 'pn' }, l.part ?? '–'), h('td', {}, l.name + (l.included ? ' (included)' : '')), h('td', { className: 'num' }, String(l.qty)))),
          ])))))));
  }
}
