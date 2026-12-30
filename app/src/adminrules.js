// The part of a product's card in the admin panel that depends on its type: what it works with, and the size of a rack.
//   HIL device             "Connects with": tick boxes, one per HIL device; how many can run in one chain; its IO rows and their channels
//   Remote IO              "Works with"; its IO rows and their channels
//   HIL Compatible, HIL Connect   "Works with": tick boxes, one per HIL device; and how many IO rows it uses
//   HIL Connect card       the HIL channels it uses, and its letters in the configuration code
//   Interface board        "Works with", and "Controllers"
//   Rack                   height, width, depth, and whether it has side doors
//   HIL Compatible, Extra  "Needs this too": a list of other products
// The height of a unit in the rack is here too (`heightEl`; `heightNote` holds its warnings): it starts with the 3D model's, and an admin can make it taller.
// The rules themselves, and what holds before an admin changes anything, are in fits.js and racks.js.
import { hilProducts, hostsFor, hilRule, hilOk, hilOkBase, parallelBase, pairKey, CHAIN, chainMaxBase, CHANNELS, ioBase, ioRowsBase, isRemoteIo, rowsOnModel, controllerOk, controllerOkBase,
  canNeed, needsOf, needsBase, seatPairs } from './fits.js';
import { TYPES, TYPE_NAMES, cardBase, cardNow } from './channels.js';
import { LIMITS, ownSize, resizedDesc, sidesCanOpen, opensAtTheSides } from './racks.js';
import { SHELF, heightIsFree, itemUnits, onShelf } from './rackmodel.js';
import { readModel } from './adapters/web.js';
import { hintButton } from './hint.js';
import { listLetters, lettersTaken } from './hccode.js';
import { pairPorts } from './deskports.js';

export const MAX_UNITS = 12;      // the tallest unit; the server checks the same (api/admin/products.php)

let made = 0;                     // gives each drop-down with a hint an id of its own

/** `h`: the element maker of admin.js. `row(kind, model)`: the product as it would be with that type and model. */
export class RuleFields {
  constructor(lib, h, row, specs = {}) {
    Object.assign(this, { lib, h, row, specs, shown: null, onchange: () => {} });
    this.el = h('div', { className: 'adm-rules' });
    this.heightEl = h('div', { className: 'adm-height' });
    this.heightNote = h('p', { className: 'hint adm-warn', role: 'status' });
    this.tall = specs.units ?? null;     // the height an admin chose, or null: the 3D model's. It outlives a change of type or model.
    this.before = null;                  // the height as it is saved now, see saved()
  }

  /** Draw the fields of this type. `original`: with the values from before any change. */
  show(kind, model, original = false) {
    if (!original && this.shown?.kind === kind && this.shown.model === model) return;
    if (original) { this.specs = {}; this.tall = null; }
    else if (this.shown) this.specs = this.shown.kind === kind ? this.value() : {};       // another model of the same type keeps what was ticked
    const pairs = this.shown?.kind === kind ? new Map(this.ticked) : new Map();
    this.shown = { kind, model };
    this.p = { ...this.row(kind, model), specs: this.specs };
    this.reads = []; this.checks = []; this.size = () => null; this.ticked = new Map(); this.base = null;
    const rule = hilRule(this.lib, this.p), kids = [];
    const card = kind === 'hil-connect' && this.lib.entries.get(this.p.model)?.kind === 'card', remote = isRemoteIo(this.lib, this.p);
    if (kind === 'hil-device') kids.push(this.connects(original, pairs), this.chain(), this.p.device && this.io());
    else if (card) kids.push(this.cardChannels(), this.codeLetters());
    else if (kind === 'rack') kids.push(...this.rack());
    else if (rule) {
      kids.push(this.works());
      if (remote) kids.push(this.io());
      else if (rule === 'compatible') kids.push(this.rows());
      if (rule === 'board') kids.push(this.controllers());
    } else if (kind === 'controller') kids.push(this.boards());
    if (canNeed(this.p)) kids.push(this.needs());
    this.height(kind, model);
    this.el.replaceChildren(...kids.filter(Boolean));
    this.el.hidden = !this.el.children.length;
  }

  /** What is stored for this product: only the differences. */
  value() { const out = {}; for (const read of this.reads) Object.assign(out, read()); return out; }
  /** Pairs of HIL devices to store: { other device's id: true, false, or null for the app's own rule }. */
  pairs() {
    const out = {};
    if (this.base) for (const [id, on] of this.wanted()) {
      const stored = this.lib.pairs.get(pairKey(this.p.id, id));
      if (on !== (stored ?? null)) out[id] = on;
    }
    return out;
  }
  /** What stops this product from being saved: { text, el: the field to fix }, or null. */
  problem() { return this.heightProblem ? { text: 'Choose a height first.', el: this.heightEl.querySelector('select') } : this.checks.map((c) => c()).find(Boolean) ?? null; }
  /** The product was saved as it stands here, so a height is compared with this one from now on. */
  saved() { this.before = this.units; this.tellHeight?.(); }
  /** Is anything here different from the original? */
  differs() { return Object.keys(this.value()).length > 0 || (this.base ? this.wanted().some(([, on]) => on !== null) : false); }

  // ---------- building blocks ----------

  hint(text) { return this.h('p', { className: 'hint' }, text); }
  /** A label or a heading with a hint button beside it. */
  withHint(el, about, text) { return this.h('div', { className: 'with-hint' }, el, hintButton(about, text)); }
  /** A narrow drop-down with its label, and a hint button beside the label. */
  short(label, select, text) {
    select.id = `adm-r${++made}`;
    return this.h('div', { className: 'tf adm-short' }, this.withHint(this.h('label', { htmlFor: select.id }, label), label, text), select);
  }

  /** A titled group of tick boxes. items: [{ id, name, note?, on }]. set(id, on) is told of every change. */
  ticks(title, items, set, text) {
    const h = this.h, boxes = new Map();
    const all = items.map((x) => {
      const box = h('input', { type: 'checkbox', checked: x.on });
      box.dataset.id = x.id;
      box.addEventListener('change', () => { set(x.id, box.checked); this.onchange(); });
      boxes.set(x.id, box);
      return h('label', { className: 'adm-check' }, box, h('span', {}, x.name, x.note ? h('small', {}, ` ${x.note}`) : null));
    });
    const el = h('fieldset', { className: 'adm-ticks', 'aria-label': title }, h('legend', {}, this.withHint(h('span', {}, title), title, text)), h('div', {}, ...(all.length ? all : [this.hint('Nothing to choose from yet.')])));
    return { el, boxes };
  }

  // ---------- height in the rack ----------

  /**
   * The Height field next to the 3D model, its hint, and the warning under it. A plain box has its own Height field (admin.js), so here it only gets the warning.
   * `units` is the height as chosen, or null when there is none.
   */
  height(kind, m) {
    const { lib, h } = this, { box, model } = readModel(m), id = '?';
    const P = { id, name: '', kind, model: this.p.system ? m : model ?? null, device: this.p.device }, L = { ...lib, product: (x) => (x === id ? P : lib.product(x)) };
    const own = P.model ? lib.desc(P.model)?.rack_units ?? null : null, shelf = !box && kind !== 'rack' && onShelf(L, id);
    let note = () => '';
    this.units = box ? box.units : kind === 'rack' ? null : shelf ? itemUnits(L, { product: SHELF, carries: id }) : own;
    this.heightProblem = null;
    const s = h('select', { disabled: true, id: `adm-r${++made}` }), tip = hintButton('Height');
    const option = (u) => h('option', { value: String(u) }, `${u}U`);
    if (!box && this.units && heightIsFree(L, id)) {
      const low = this.tall != null && this.tall < own;                      // chosen for another 3D model, and this one is taller
      s.disabled = false;
      s.append(...(low ? [h('option', { value: '' }, 'Choose')] : []), ...Array.from({ length: Math.max(MAX_UNITS, own) - own + 1 }, (_, i) => option(own + i)));
      s.value = low ? '' : String(this.tall ?? own);
      const read = () => {
        this.units = s.value === '' ? null : Number(s.value);
        this.heightProblem = this.units ? null : `The height was ${this.tall}U, but this 3D model is ${own}U tall. Choose ${own}U or more.`;
      };
      read();
      s.addEventListener('change', () => { if (s.value !== '') this.tall = Number(s.value); read(); this.tellHeight(); this.onchange(); });
      this.reads.push(() => (this.units && this.units !== own ? { units: this.units } : {}));
      note = () => `The 3D model is ${own}U tall.${this.units > own ? ` ${this.units - own}U stay empty above it.` : ''}`;
    } else if (!box && this.units) {
      s.append(option(this.units));
      note = () => (shelf ? 'It stands on a rack shelf. The height counts the shelf too.' : 'The height is fixed: the cards are built around it.');
    }
    this.heightEl.replaceChildren(...(s.children.length ? [h('div', { className: 'tf' }, h('div', { className: 'with-hint' }, h('label', { htmlFor: s.id }, 'Height'), tip), s)] : []));
    this.tellHeight = () => {
      const grew = this.before && this.units > this.before
        ? `The height saved now is ${this.before}U. Racks that people saved, and ready-made ones, may have no room for a taller unit. The app then leaves a unit out of that rack.` : '';
      tip.tell(note());
      this.heightNote.textContent = this.heightProblem ?? grew;
      this.heightNote.hidden = !this.heightNote.textContent;
    };
    this.tellHeight();
  }

  // ---------- one group per rule ----------

  connects(original, before) {
    const { lib, p } = this;
    if (!p.device) return this.withHint(this.hint('Connects with: nothing, because of its 3D model'), 'Connects with', 'The app knows no HIL connectors on this 3D model, so nothing can be connected to it. Pick the 3D model of a HIL device.');
    const others = hilProducts(lib).filter((x) => x.id !== p.id), H = lib.rules.hil_devices, plug = H[p.device].hssl;
    this.others = [p, ...others.sort((a, b) => a.name.localeCompare(b.name))];
    this.base = true;
    for (const x of this.others) {
      const stored = original ? undefined : before.get(x.id) ?? lib.pairs.get(pairKey(p.id, x.id));
      this.ticked.set(x.id, stored ?? parallelBase(original ? { ...lib, pairs: new Map() } : lib, p, x));
    }
    const t = this.ticks('Connects with', this.others.map((x) => ({ id: x.id, name: x === p ? 'Another one like this' : x.name, on: this.ticked.get(x.id),
      note: [x.hidden && x !== p ? 'hidden' : '', H[x.device].hssl !== plug ? `${H[x.device].hssl} plug, this one has ${plug}` : ''].filter(Boolean).join(', ') })),
    (id, on) => this.ticked.set(id, on), 'Which HIL devices can be paralleled with this one. A tick counts for both devices.');
    this.boxes = t.boxes;
    return t.el;
  }
  /** How many HIL devices can run in one chain. */
  chain() {
    const { lib, p, h } = this;
    if (!p.device) return null;
    const base = chainMaxBase(lib, p), s = h('select', {}, ...Array.from({ length: CHAIN.max - CHAIN.min + 1 }, (_, i) => h('option', { value: String(CHAIN.min + i) }, `${CHAIN.min + i} devices`)));
    s.value = String(p.specs.chain ?? base);
    s.addEventListener('change', () => this.onchange());
    this.reads.push(() => (Number(s.value) === base ? {} : { chain: Number(s.value) }));
    return h('div', { className: 'adm-chain' }, this.short('Most devices in one chain', s,
      'How many can be paralleled. In a chain of different HIL devices the lowest number counts. A saved rack with a longer chain opens without the extra paralleling cables.'));
  }
  /** A row of whole-number fields. `fields`: [[key, label, value]]. -> { el, read: () => {key: number or null}, inputs } */
  numbers(fields, { min, max }) {
    const h = this.h, inputs = {};
    const el = h('div', { className: 'adm-size adm-four' }, ...fields.map(([k, label, value]) => {
      const i = inputs[k] = h('input', { type: 'number', min: String(min), max: String(max), step: '1', value: String(value) });
      i.dataset.key = k;
      i.addEventListener('input', () => this.onchange());
      return h('label', { className: 'tf' }, h('span', {}, label), i);
    }));
    const read = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim() === '' ? null : Number(i.value)]));
    this.checks.push(() => {
      const bad = Object.entries(read()).find(([, v]) => !Number.isInteger(v) || v < min || v > max);
      return bad ? { text: `The number of channels must be ${min} to ${max}.`, el: inputs[bad[0]] } : null;
    });
    return { el, read, inputs };
  }
  /** Only what differs from the starting numbers. */
  changed(now, base) { return Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (base[k] ?? 0))); }

  /** The IO rows of a HIL device or a Remote IO, and the channels on one row. */
  io() {
    const { lib, p, h } = this, base = ioBase(lib, p), now = { ...base, ...p.specs.io }, most = rowsOnModel(lib, p);
    const rows = h('select', { disabled: most < 2 }, ...Array.from({ length: most }, (_, i) => h('option', { value: String(i + 1) }, `${i + 1}`)));
    rows.value = String(Math.min(now.rows, most));
    rows.addEventListener('change', () => this.onchange());
    const n = this.numbers(['AI', 'AO', 'DI', 'DO'].map((t) => [t, `${TYPE_NAMES[t][0].toUpperCase()}${TYPE_NAMES[t].slice(1)}s (${t})`, now[t]]), CHANNELS);
    this.reads.push(() => { const io = this.changed({ rows: Number(rows.value), ...n.read() }, base); return Object.keys(io).length ? { io } : {}; });
    return h('div', { className: 'adm-io' }, this.short('IO rows', rows, `The 3D model has ${most} IO row${most > 1 ? 's' : ''}, so there can't be more.`),
      this.withHint(h('p', { className: 'adm-sub' }, 'Channels on one IO row'), 'Channels on one IO row', 'A HIL Connect whose cards need more channels than a row has can still be connected. The visitor is told that not all channels will work.'), n.el);
  }

  /** The HIL channels a HIL Connect card uses. */
  cardChannels() {
    const { lib, p, h } = this, base = cardBase(lib.channels, p) ?? {}, now = cardNow(lib.channels, p), on = new Set(now.selectable), switched = (t) => on.has(t) && Number(n.inputs[t].value) > 0;
    const n = this.numbers(['AI', 'AO', 'DI', 'DO'].map((t) => [t, `${TYPE_NAMES[t][0].toUpperCase()}${TYPE_NAMES[t].slice(1)}s (${t})`, now[t] ?? 0]), CHANNELS);
    // each type has a tick of its own: a card can have a switch for its outputs and none for its inputs. No channels, no tick
    for (const [t, input] of Object.entries(n.inputs)) {
      const el = h('input', { type: 'checkbox', 'aria-label': `Channel switching, ${TYPE_NAMES[t]}s` }), follow = () => { el.disabled = !(Number(input.value) > 0); el.checked = switched(t); };
      el.dataset.key = `switch-${t}`;
      el.addEventListener('change', () => { on[el.checked ? 'add' : 'delete'](t); this.onchange(); });
      input.addEventListener('input', follow);
      follow();
      const cell = input.parentElement, both = h('div', { className: 'adm-io-type' });
      cell.replaceWith(both);
      both.append(cell, h('label', { className: 'adm-check' }, el, h('span', {}, 'Channel switching')));
    }
    this.reads.push(() => {
      const c = this.changed(n.read(), base), list = TYPES.filter(switched);
      if (list.join() !== TYPES.filter((t) => base.selectable?.includes(t)).join()) c.selectable = list;
      return Object.keys(c).length ? { channels: c } : {};
    });
    const L = lib.channels.limits;
    return h('div', { className: 'adm-io', role: 'group', 'aria-label': 'HIL channels this card uses' },
      this.withHint(h('p', { className: 'adm-sub' }, 'HIL channels this card uses'), 'HIL channels this card uses',
        `Channel switching: a switch on the card picks which channels of this type it uses. With a switch, outputs can share their channels with other cards. Inputs are never shared, but a switch can still move them to other channels.\nOne HIL Connect carries ${TYPES.map((t) => `${L[t]} ${t}`).join(', ')}.`), n.el);
  }

  /** The two letters of a card in the configuration code of a HIL Connect (hccode.js). */
  codeLetters() {
    const { lib, p, h } = this, own = listLetters(lib, p), i = h('input', { value: p.specs.code ?? '', maxLength: 2, placeholder: own ?? 'none', id: `adm-r${++made}` }), said = h('p', { className: 'hint adm-warn', role: 'status' });
    i.dataset.key = 'code';
    const tell = () => {
      const v = i.value, taken = v.length === 2 ? lettersTaken(lib, v, p.id) : null;
      said.textContent = taken ? `${v} is already used by ${taken}.` : !v && !own ? 'Without letters a HIL Connect with this card has no code.' : '';
      said.hidden = !said.textContent;
    };
    i.addEventListener('input', () => { i.value = i.value.toUpperCase().replace(/[^A-Z]/g, ''); tell(); this.onchange(); });
    this.reads.push(() => (i.value && i.value !== own ? { code: i.value } : {}));
    this.checks.push(() => (i.value.length === 1 ? { text: 'The code letters are two letters, or none.', el: i } : null));
    tell();
    return h('div', { className: 'adm-code' }, h('div', { className: 'tf adm-short' }, this.withHint(h('label', { htmlFor: i.id }, 'Code letters'), 'Code letters',
      'Every HIL Connect has a code that says which cards are in it. Each card has two letters there. Take them from the hardware team\'s card list.\nLeft empty, the app takes the letters that belong to the part number.'), i), said);
  }

  /** "Needs this too". */
  needs() {
    const { lib, p, h } = this, title = 'Needs this too', name = (id) => lib.products.get(id)?.name ?? id, list = needsOf(lib, p);
    const all = [...lib.products.values()].filter((x) => x.id !== p.id && x.kind !== 'rack' && !x.card_id && lib.entries.get(x.model)?.kind !== 'card').sort((a, b) => a.name.localeCompare(b.name));
    const chips = h('div', { className: 'adm-chips' }), pick = h('select', { 'aria-label': `${title}: add a product` });
    let filled = false;
    const draw = () => {
      chips.replaceChildren(...[...list].sort((a, b) => name(a).localeCompare(name(b))).map((id) => {
        const x = h('button', { type: 'button', title: `Remove ${name(id)}`, 'aria-label': `Remove ${name(id)}` }, '✕');
        x.addEventListener('click', () => { list.delete(id); draw(); this.onchange(); });
        const chip = h('span', { className: 'adm-chip' }, name(id), lib.products.get(id)?.hidden ? h('small', {}, ' hidden') : null, x);
        chip.dataset.id = id;
        return chip;
      }), pick);
      pick.replaceChildren(h('option', { value: '' }, 'Add a product…'));
      filled = false;
    };
    // some hundred products: the long list is filled only when somebody opens it
    const fill = () => { if (filled) return; filled = true; pick.append(...all.filter((x) => !list.has(x.id)).map((x) => h('option', { value: x.id }, x.name))); };
    for (const e of ['focus', 'pointerdown']) pick.addEventListener(e, fill);
    pick.addEventListener('change', () => { if (!pick.value) return; list.add(pick.value); draw(); this.onchange(); });
    draw();
    this.reads.push(() => {
      const base = needsBase(lib, p), out = {};
      for (const id of list) if (!base.has(id)) out[id] = true;
      for (const id of base) if (!list.has(id)) out[id] = false;
      return Object.keys(out).length ? { needs: out } : {};
    });
    const el = h('div', { className: 'adm-with' }, this.withHint(h('p', { className: 'adm-sub' }, title), title, 'The visitor is told when one of these is missing, and can add it with one click. One of each is enough.'), chips);
    el.dataset.list = 'needs';
    return el;
  }

  /** [[id, true | false | null]]: null where the tick says the same as the app's own rule. The originals come first: an added device follows them. */
  wanted() {
    const pairs = new Map(this.lib.pairs), lib = { ...this.lib, pairs }, out = [];
    for (const x of [...this.others].sort((a, b) => !!a.added - !!b.added)) {
      const k = pairKey(this.p.id, x.id), on = this.ticked.get(x.id);
      pairs.delete(k);
      const same = parallelBase(lib, this.p, x) === on;
      if (!same) pairs.set(k, on);
      out.push([x.id, same ? null : on]);
    }
    return out;
  }
  /** Another card changed the pair with device `id`. */
  follow(id, on) { if (this.boxes?.has(id)) { this.boxes.get(id).checked = on; this.ticked.set(id, on); } }

  works() {
    const { lib, p } = this, hils = [...hostsFor(lib, p)].sort((a, b) => a.name.localeCompare(b.name));
    const on = new Map(hils.map((x) => [x.id, hilOk(lib, p, x)]));
    this.reads.push(() => {
      const set = {};
      for (const x of [...hils].sort((a, b) => !!a.added - !!b.added)) {
        if (on.get(x.id) !== hilOkBase(lib, { ...p, specs: { hils: set } }, x)) set[x.id] = on.get(x.id);
      }
      return Object.keys(set).length ? { hils: set } : {};
    });
    const none = this.h('p', { className: 'hint adm-warn', role: 'status' }), tell = () => { none.hidden = [...on.values()].some(Boolean); };
    none.textContent = hilRule(lib, p) === 'board' ? 'Nothing is ticked, so nobody can put this board on the desk.' : 'Nothing is ticked, so it cannot be connected to a HIL device.';
    tell();
    return this.h('div', { className: 'adm-works' }, this.ticks('Works with', hils.map((x) => ({ id: x.id, name: x.name, on: on.get(x.id), note: [x.hidden ? 'hidden' : '', x.device ? '' : 'slow: 1 ms, over the network'].filter(Boolean).join(', ') })),
      (id, v) => { on.set(id, v); tell(); }, 'Which HIL devices this can be connected to. Visitors read this list as “Works with”.').el, none);
  }

  rows() {
    const { lib, p, h } = this, base = ioRowsBase(lib, p), now = p.specs.rows ?? base;
    const s = h('select', {}, ...(base == null ? [h('option', { value: '' }, 'Not known yet: it cannot be connected')] : []),
      h('option', { value: '0' }, 'None: it is not connected itself'), h('option', { value: '1' }, 'One'), h('option', { value: '2' }, 'Two'));
    s.value = now == null ? '' : String(now);
    s.addEventListener('change', () => this.onchange());
    this.reads.push(() => (s.value === '' || Number(s.value) === base ? {} : { rows: Number(s.value) }));
    return h('label', { className: 'tf adm-short' }, h('span', {}, 'IO rows it uses on the HIL device'), s);
  }

  controllers() {
    const { lib, p } = this, all = [...lib.products.values()].filter((c) => c.kind === 'controller' && lib.entries.get(c.model)?.kind === 'controller').sort((a, b) => a.name.localeCompare(b.name));
    const on = new Map(all.map((c) => [c.id, controllerOk(lib, p, c)]));
    this.reads.push(() => {
      const set = {};
      for (const c of all) if (on.get(c.id) !== controllerOkBase(lib, p, c)) set[c.id] = on.get(c.id);
      return Object.keys(set).length ? { controllers: set } : {};
    });
    // a place on the board, or beside it: then cables join the connectors of the two, when there are some that go together
    const note = (c) => (seatPairs(lib, p, c).some((x) => x.seat) ? '' : `stands beside the board${pairPorts(lib.desc(p.model)?.ports ?? [], lib.desc(c.model)?.ports ?? []).length ? '' : ', no cable: no connectors that go together'}`);
    return this.ticks('Controllers', all.map((c) => ({ id: c.id, name: c.name, on: on.get(c.id), note: note(c) })),
      (id, v) => on.set(id, v), 'Which controllers go with this board. One that has a place on the board sits there. Any other one stands on the table beside it.').el;
  }

  boards() {
    const { lib, p } = this, with_ = [...lib.products.values()].filter((b) => b.kind === 'hil-interface-board' && controllerOk(lib, b, p)).map((b) => b.name);
    return this.withHint(this.hint(`Goes with: ${with_.length ? with_.join(', ') : 'no interface board yet'}`), 'Goes with', 'You change this on the interface board.');
  }

  /** Has this rack side doors? A 3D model whose sides are one solid wall can't open them, so there the tick is off and locked. */
  sideDoors(desc) {
    const { p, h } = this, can = sidesCanOpen(desc), base = opensAtTheSides(desc), box = h('input', { type: 'checkbox', checked: can && (p.specs.sides ?? base), disabled: !can });
    box.dataset.key = 'sides';
    box.addEventListener('change', () => this.onchange());
    this.reads.push(() => (can && box.checked !== base ? { sides: box.checked } : {}));
    return this.withHint(h('label', { className: 'adm-check' }, box, h('span', {}, 'Side doors')), 'Side doors',
      can ? 'With a tick, visitors can open the sides of this rack. Without one, the sides stay shut.' : 'The sides of this 3D model can\'t open. Pick another 3D model to get side doors.');
  }

  rack() {
    const { lib, p, h } = this, desc = lib.desc(p.model);
    if (!desc?.outer_mm) return [];
    const own = ownSize(desc), now = { ...own, ...p.specs.rack }, inputs = {};
    const about = this.hint(''), field = (k, label) => {
      const [min, max] = LIMITS[k];
      inputs[k] = h('input', { type: 'number', min: String(min), max: String(max), step: '1', value: String(now[k]) });
      inputs[k].addEventListener('input', () => { tell(); this.onchange('size'); });
      return h('label', { className: 'tf' }, h('span', {}, label), inputs[k]);
    };
    const read = () => Object.fromEntries(Object.keys(LIMITS).map((k) => [k, inputs[k].value.trim() === '' ? null : Number(inputs[k].value)]));
    const good = (s) => Object.entries(LIMITS).every(([k, [min, max]]) => Number.isInteger(s[k]) && s[k] >= min && s[k] <= max);
    const same = (s) => Object.keys(own).every((k) => s[k] === own[k]);
    this.size = () => { const s = read(); return good(s) && !same(s) ? s : null; };
    this.reads.push(() => (same(read()) ? {} : { rack: read() }));
    const tell = () => {
      const s = read();
      if (!good(s)) { about.textContent = `Height ${LIMITS.units.join(' to ')}U, width ${LIMITS.width.join(' to ')} cm, depth ${LIMITS.depth.join(' to ')} cm, in whole numbers.`; return; }
      const o = resizedDesc(desc, s).outer_mm, cm = (v) => (v / 10).toFixed(1).replace('.0', '');
      const far = (d) => { const z = ownSize(d); return Math.abs(z.units - s.units) * 4.4 + Math.abs(z.width - s.width) + Math.abs(z.depth - s.depth); };
      const best = lib.models.filter((m) => m.kind === 'rack').sort((a, b) => far(lib.desc(a.id)) - far(lib.desc(b.id)))[0];
      about.textContent = `Outside: ${cm(o.width)} × ${cm(o.depth)} × ${cm(o.height)} cm.${same(s) ? '' : ' The 3D model is stretched to this size.'}${!same(s) && far(lib.desc(best.id)) < far(desc) ? ` The 3D model “${best.name}” is closer to it.` : ''}`;
    };
    const el = h('div', { className: 'adm-size' }, field('units', 'Height (rack units)'), field('width', 'Width (cm)'), field('depth', 'Depth (cm)'));
    tell();
    return [el, about, this.sideDoors(desc)];
  }
}
