// The part of a product's card in the admin panel that depends on its type: what it works with, and the size of a rack.
//   HIL device             "Connects with": tick boxes, one per HIL device
//   HIL Compatible, HIL Connect   "Works with": tick boxes, one per HIL device; and how many IO rows it uses
//   Interface board        "Works with", and "Controllers"
//   Rack                   height, width, depth
// The rules themselves, and what holds before an admin changes anything, are in fits.js and racks.js.
import { hilProducts, hilRule, hilOk, hilOkBase, earlierHils, parallelBase, pairKey, ioRowsBase, controllerOk, controllerOkBase } from './fits.js';
import { LIMITS, ownSize, resizedDesc } from './racks.js';

/** `h`: the element maker of admin.js. `row(kind, model)`: the product as it would be with that type and model. */
export class RuleFields {
  constructor(lib, h, row, specs = {}) {
    Object.assign(this, { lib, h, row, specs, shown: null, onchange: () => {} });
    this.el = h('div', { className: 'adm-rules' });
  }

  /** Draw the fields of this type. `original`: with the values from before any change. */
  show(kind, model, original = false) {
    if (!original && this.shown?.kind === kind && this.shown.model === model) return;
    if (original) this.specs = {};
    else if (this.shown) this.specs = this.shown.kind === kind ? this.value() : {};       // another model of the same type keeps what was ticked
    const pairs = this.shown?.kind === kind ? new Map(this.ticked) : new Map();
    this.shown = { kind, model };
    this.p = { ...this.row(kind, model), specs: this.specs };
    this.reads = []; this.size = () => null; this.ticked = new Map(); this.base = null;
    const rule = hilRule(this.lib, this.p), kids = [];
    if (kind === 'hil-device') kids.push(this.connects(original, pairs));
    else if (kind === 'rack') kids.push(...this.rack());
    else if (rule) {
      kids.push(this.works());
      if (rule === 'compatible') kids.push(this.rows());
      if (rule === 'board') kids.push(this.controllers());
    } else if (kind === 'controller') kids.push(this.boards());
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
  /** Is anything here different from the original? */
  differs() { return Object.keys(this.value()).length > 0 || (this.base ? this.wanted().some(([, on]) => on !== null) : false); }

  // ---------- building blocks ----------

  hint(text) { return this.h('p', { className: 'hint' }, text); }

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
    const el = h('fieldset', { className: 'adm-ticks' }, h('legend', {}, title), h('div', {}, ...(all.length ? all : [this.hint('Nothing to choose from yet.')])), text ? this.hint(text) : null);
    return { el, boxes };
  }

  // ---------- one group per rule ----------

  connects(original, before) {
    const { lib, p } = this;
    if (!p.device) return this.hint('Connects with: the app knows no HIL connectors on this 3D model, so nothing can be connected to it. Pick the 3D model of a HIL device.');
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
    const { lib, p } = this, hils = [...hilProducts(lib).sort((a, b) => a.name.localeCompare(b.name)), ...earlierHils(lib, p)];
    const idOf = (x) => (typeof x === 'string' ? x : x.id), on = new Map(hils.map((x) => [idOf(x), hilOk(lib, p, x)]));
    this.reads.push(() => {
      const set = {};
      for (const x of [...hils].sort((a, b) => !!a.added - !!b.added)) {
        const id = idOf(x);
        if (on.get(id) !== hilOkBase(lib, { ...p, specs: { hils: set } }, x)) set[id] = on.get(id);
      }
      return Object.keys(set).length ? { hils: set } : {};
    });
    return this.ticks('Works with', hils.map((x) => ({ id: idOf(x), name: typeof x === 'string' ? x : x.name, on: on.get(idOf(x)), note: typeof x === 'string' ? 'earlier device, only named in the text' : x.hidden ? 'hidden' : '' })),
      (id, v) => on.set(id, v), 'Which HIL devices this can be connected to. Visitors read this list as “Works with”.').el;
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
    return this.ticks('Controllers', all.map((c) => ({ id: c.id, name: c.name, on: on.get(c.id), note: controllerOkBase(lib, p, c) ? '' : 'stands beside the board' })),
      (id, v) => on.set(id, v), 'Which controllers go with this board.').el;
  }

  boards() {
    const { lib, p } = this, with_ = [...lib.products.values()].filter((b) => b.kind === 'hil-interface-board' && controllerOk(lib, b, p)).map((b) => b.name);
    return this.hint(`Goes with: ${with_.length ? with_.join(', ') : 'no interface board yet'}. You change this on the interface board.`);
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
    return [el, about];
  }
}
