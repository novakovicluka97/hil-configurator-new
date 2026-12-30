// Rack editing panel: product list, rack-unit map (free units at a glance),
// add / move / remove, cables (by themselves and with the cable button), undo and redo, start
// from empty / sample / saved, save. Every change goes through rackmodel.js
// (the rules) and then main.js's onChange, which rebuilds the 3D scene.
import { parallelOk, ioOf } from './fits.js';
import * as M from './rackmodel.js';
import { savedDraft } from './hilconnect.js';
import { renderSavedList } from './savedlist.js';
import { thumbUrl } from './thumbs.js';
import { setupLink } from './quotepdf.js';
import { ownSize } from './racks.js';
import { rackSetup } from './readyracks.js';
import { hintButton, shortWithHint } from './hint.js';
import { fillTop } from './selcard.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, onClick, cls = 'btn small') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
// the filters over the product list: [group, short text so all four fit one row, full name]
const CATS = [['device', 'Devices', 'HIL devices'], ['hc', 'HIL Connect', 'HIL Connect'], ['compat', 'HIL Compatible', 'HIL Compatible® devices'], ['more', 'More', 'Accessories and extras']];
// a rack that is none of those, or no longer is one: what the dropdown calls it, and the name it gets
const CUSTOM = 'Custom rack', CUSTOM_NAME = 'Custom HIL Configuration';
const HISTORY_MAX = 100;
const SVG = 'http://www.w3.org/2000/svg';
const cross = (title, onClick) => { const b = btn('✕', onClick, 'btn small rm'); b.title = title; b.setAttribute('aria-label', title); return b; };
/** The cable picture of the button on the unit, for the same button in the menu. */
const cableIcon = () => { const s = document.createElementNS(SVG, 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = $('#sel-tools [data-do="cable"] svg').innerHTML; return s; };

export class RackEditor {
  /**
   * @param o.lib, o.adapter
   * @param o.getState () => {config, layout, selectedId}
   * @param o.onChange (cfg) => void        rebuild the scene from cfg
   * @param o.onSelect (id|null) => void
   * @param o.onConfigure (id) => void      open the HIL Connect configurator for an item
   * @param o.onHover (id|null) => void     the pointer is over a unit in the rack strip
   * @param o.unitAt (event, units) => unit|null   the rack unit under the pointer in the 3D view, for a block that tall
   * @param o.onGhost (unit|null, units, fits) => void   show where a dragged block would land, in the 3D view
   * @param o.onLink (link|null) => void    a cable is being connected (see startLink), or that ended
   * @param o.onSelectCable (index, group) => void   light up cables: the one the panel tells about, and all that belong to it
   */
  constructor(o) {
    Object.assign(this, o);
    this.past = []; this.future = [];
    this.pending = null;            // product entry waiting for a place
    this.rowNote = null;            // {key, text, warn}: a short answer shown under one product in the list
    this.cats = new Set();          // groups switched on in the filter; none: the list shows everything
    this.query = '';
    this.savedHc = [];
    this.link = null;               // {from, targets: Set of ids}: the cable button was pressed, and the visitor picks the other end
    this.leave = new Set();         // units whose IO cable the visitor took off: a new HIL device does not bring it back
    this.savedAs = null;            // name under which the rack on screen is saved; saving over any other saved rack asks first
    this.opened = null;             // {key: its value in the dropdown, was: JSON}: the ready-made or saved rack that was opened, as it was then
    this._wire();
  }

  get cfg() { return this.getState().config; }

  // ---------- history ----------

  /** Start over from `cfg` (clears undo); returns the problems found on loading. `key`: what it is called in the dropdown ('ready:…', 'saved:…'). */
  load(cfg, key = null) {
    const { cfg: valid, problems } = M.validate(this.lib, M.normalize(cfg)), r = M.inDeepRack(this.lib, valid), c = r.cfg ?? valid;
    if (r.because || r.error) problems.push(r.error ?? this.deeperText(c, r.because));       // a rack saved before the app looked at depth
    this.opened = key ? { key, was: JSON.stringify(c) } : null;
    this.past = []; this.future = []; this.pending = null;
    this.leave.clear();
    this.savedAs = null;
    this.saveNote('');
    this.onChange(c);
    this.message(problems.join(' '));
    return problems;
  }

  /** Apply an edit result ({cfg} or {error}). Returns true when applied. */
  commit(result) {
    if (!result || result.error) { this.message(result?.error ?? 'That change is not possible.'); return false; }
    this.past.push(JSON.stringify(this.cfg));
    if (this.past.length > HISTORY_MAX) this.past.shift();
    this.future = [];
    this.message('');
    // The name of an opened rack belongs to that rack as it was. A name the visitor typed for a rack of their own stays.
    const now = JSON.stringify(this.cfg), same = (result.cfg.testbedName ?? '') === (this.cfg.testbedName ?? '');
    this.onChange(this.openKey() && same && JSON.stringify(result.cfg) !== now ? { ...result.cfg, testbedName: CUSTOM_NAME } : result.cfg);
    return true;
  }

  /** The dropdown value of the opened rack while it is still exactly as it was opened, else ''. */
  openKey() { return this.opened?.was === JSON.stringify(this.cfg) ? this.opened.key : ''; }

  /** The dropdown says which rack this is. */
  showOpen() {
    const s = $('#ed-open'), key = this.openKey();
    s.value = [...s.options].some(o => o.value === key) ? key : '';
  }

  /** Which ready-made rack is this, unchanged? (a rack that came with a link) -> its dropdown value or null */
  async readyKey(cfg) {
    const text = JSON.stringify(M.normalize(cfg));
    for (const r of await this.readyRacks()) if (JSON.stringify(M.normalize(await rackSetup(this.adapter, r))) === text) return `ready:${r.id}`;
    return null;
  }

  /** The ready-made racks a visitor can open (an admin decides which: readyracks.js). */
  async readyRacks() { return (await this.adapter.readyRacks()).filter(r => !r.hidden); }

  /** "Now in a deeper rack", and why. */
  deeperText(cfg, because) { return `The rack is now ${this.rackText(cfg.rack)}, because ${M.itemName(this.lib, because)} is too deep for the one before.`; }
  rackText(id) { const s = ownSize(this.lib.desc(id)); return `${s.units}U, ${s.width} × ${s.depth} cm`; }

  undo() {
    if (!this.past.length) return;
    this.future.push(JSON.stringify(this.cfg));
    this.message('');
    this.onChange(JSON.parse(this.past.pop()));
  }

  redo() {
    if (!this.future.length) return;
    this.past.push(JSON.stringify(this.cfg));
    this.message('');
    this.onChange(JSON.parse(this.future.pop()));
  }

  /** Say what went wrong or needs attention ('' clears it). What worked is seen in the rack and gets no message. */
  message(text) {
    const m = $('#ed-msg');
    m.textContent = text;
    m.hidden = !text;
  }

  // ---------- product list ----------

  /**
   * Everything the list offers: [{key, name, cat, size, cand, hint?}]. Only what can stand in a rack: a product without
   * a 3D model or a known height is left out, and comes in by itself once it has them. The admin panel lists them all.
   */
  entries() {
    const lib = this.lib, out = [];
    const add = (cat, name, cand, extra = {}) => {
      if (M.fitsARack(lib, cand)) out.push({ key: `${cat}:${name}`, cat, name, cand, size: `${M.itemUnits(lib, cand)}U`, ...extra });
    };
    const prods = [...lib.products.entries()].map(([id, p]) => ({ id, ...p })).filter(p => !p.hidden);   // hidden: switched off by an admin
    for (const p of prods.filter(p => p.kind === 'hil-device')) {
      // a desk device cannot be mounted by itself: it brings its shelf
      if (M.onShelf(lib, p.id)) add('device', p.name, { product: M.SHELF, carries: p.id }, { hint: 'comes with a rack shelf' });
      else add('device', p.name, { product: p.id });
    }
    for (const c of lib.hc.configurations) add('hc', M.hcName(lib, { configuration: c.id }), { product: 'hil-connect-chassis', configuration: c.id });
    add('hc', M.hcName(lib, { label: 'empty' }), { product: 'hil-connect-chassis', label: 'empty', slots: {} });
    for (const p of prods.filter(p => p.kind === 'hil-connect' && p.id !== 'hil-connect-chassis')) add('hc', p.name, { product: p.id });
    for (const s of this.savedHc) {
      const d = savedDraft(s);
      add('hc', s.name, { product: 'hil-connect-chassis', saved: s.name, slots: d.slots, frontText: d.frontText, label: s.name, ...(d.base ? { configuration: d.base } : {}) }, { hint: 'saved HIL Connect' });
    }
    for (const p of prods.filter(p => p.kind === 'hil-compatible' && !p.system)) add('compat', p.name, M.asCandidate(lib, p.id), M.onShelf(lib, p.id) ? { hint: 'comes with a rack shelf' } : {});
    // negotiated systems: a Universal HIL Connect plus the vendor's controller
    for (const [id, s] of Object.entries(lib.details?.systems ?? {})) {
      if (lib.products.get(id)?.hidden) continue;
      add('compat', s.name, { product: 'hil-connect-chassis', configuration: 'universal', system: id, label: s.name,
        frontText: `${s.manufacturer} HIL Compatible`.slice(0, 40) }, { made: 'negotiated · Universal HIL Connect + controller' });
    }
    for (const p of [...prods.filter(p => p.kind === 'accessory'), ...prods.filter(p => p.kind === 'third-party')]) {
      // a small controller without rack ears stands on a shelf, like a desk device
      if (M.onShelf(lib, p.id)) add('more', p.name, { product: M.SHELF, carries: p.id }, { hint: 'comes with a rack shelf' });
      else add('more', p.name, { product: p.id }, M.genericBox(lib, p.id) ? { hint: 'generic box' } : {});
    }
    return out;
  }

  async refreshSaved() {
    this.savedHc = await this.adapter.listConfigurations();
    const racks = await this.adapter.listRacks(), ready = await this.readyRacks();
    // one list: the ready-made racks, and under them the visitor's own
    const group = (label, kind, options) => { const g = el('optgroup'); g.label = label; g.dataset.kind = kind; g.append(...options.map(([id, name]) => new Option(name, `${kind}:${id}`))); return g; };
    $('#ed-open').replaceChildren(new Option(CUSTOM, ''), group('Ready-made', 'ready', ready.map(r => [r.id, r.name])),
      ...(racks.length ? [group('Saved by you', 'saved', racks.map(r => [r.name, r.name]))] : []));
    this.showOpen();
    const shared = (await this.adapter.storageKind()) === 'shared';
    $('#ed-manage').hidden = !racks.length;
    renderSavedList($('#ed-saved'), racks, { what: 'rack', shared, open: (n) => this.openRack(n),
      rename: (a, b) => this.renameSaved(a, b), remove: (n) => this.removeSaved(n),
      done: () => this.refreshSaved() });
    this.renderProducts();
  }

  /** The visitor chose a line of the dropdown. "Custom rack" keeps the units and makes the rack their own. */
  async open(value) {
    const [, kind, id] = /^(ready|saved):(.*)$/.exec(value) ?? [];
    try {
      if (kind === 'ready') this.load(await rackSetup(this.adapter, (await this.readyRacks()).find(r => r.id === id)), value);
      else if (kind) await this.openRack(id);
      else this.setName(CUSTOM_NAME);
    } finally { this.showOpen(); }
  }

  /** Open a saved rack by name (it replaces the current one; undo starts afresh). */
  async openRack(name) {
    const r = await this.adapter.loadRack(name);
    if (!r) { this.message(`The rack “${name}” no longer exists.`); return; }
    this.load({ ...r, testbedName: r.name }, `saved:${r.name}`);   // one name: the saved name is also the one on the door
    this.savedAs = r.name;
  }

  /** The rack has one name: on the door, on the PDF and in the saved list. */
  setName(name) {
    if (name !== (this.cfg.testbedName ?? '')) this.commit({ cfg: { ...this.cfg, testbedName: name } });
  }

  /** Rename a saved rack; when it is the one on screen, its door follows. */
  async renameSaved(from, to) {
    const r = await this.adapter.renameRack(from, to), name = to.trim();
    if (!r.ok) return r;
    if (this.savedAs === from) this.savedAs = name;
    if (this.opened?.key === `saved:${from}`) {
      const here = this.openKey();
      this.opened = { key: `saved:${name}`, was: JSON.stringify({ ...JSON.parse(this.opened.was), testbedName: name }) };
      if (here) this.setName(name);
    }
    return r;
  }

  /** Delete a saved rack. When it is the one on screen it stays there, as a rack of the visitor's own. */
  async removeSaved(name) {
    const r = await this.adapter.deleteRack(name);
    if (r.ok && this.opened?.key === `saved:${name}`) this.opened = null;
    return r;
  }

  /** The line under the save buttons ('' clears it, and closes the "replace it?" question). */
  saveNote(...parts) {
    $('#ed-replace').hidden = true;
    $('#ed-save-msg').replaceChildren(...parts);
  }

  /** Save the rack under its name. `replace`: the visitor agreed to overwrite another saved rack. */
  async save(replace = false) {
    const name = $('#ed-name').value.trim();
    this.saveNote('');
    if (!name) { this.saveNote('Give the rack a name first.'); return; }
    this.setName(name);
    const old = replace ? null : await this.adapter.loadRack(name);
    if (old && old.name !== this.savedAs) {
      $('#ed-replace-text').textContent = `You already have a saved rack called “${old.name}”. Replace it with this one?`;
      $('#ed-replace').hidden = false;
      $('#ed-replace-no').focus();
      return;
    }
    const { name: _n, savedAt: _s, ...cfg } = this.cfg;
    const r = await this.adapter.saveRack(name, cfg);
    this.saveNote(r.ok ? `Saved “${name}”.` : r.reason);
    if (r.ok) { this.savedAs = name; this.opened = { key: `saved:${name}`, was: JSON.stringify(this.cfg) }; this.refreshSaved(); }
  }

  /** Copy an address that opens this rack anywhere. The rack travels inside the address; nothing is stored. */
  async copyLink() {
    this.saveNote('');
    const link = await setupLink(this.cfg);
    if (!link) { this.saveNote('This rack is too big for a link. Save it here instead.'); return; }
    try {
      await navigator.clipboard.writeText(link);
      this.saveNote(shortWithHint('Link copied', 'It opens the rack as it is now, on any computer. Anyone with the link can open it.'));
    } catch {   // a browser, or the website around the app, can forbid copying
      const ta = el('textarea', 'copybox'); ta.value = link; ta.readOnly = true; ta.setAttribute('aria-label', 'Link to this rack');
      this.saveNote('Copying is blocked here. The link is selected below; copy it from there.', ta);
      ta.select();
    }
  }

  renderProducts() {
    const q = this.query.trim().toLowerCase();
    const list = this.entries().filter(e => (!this.cats.size || this.cats.has(e.cat)) && (!q || e.name.toLowerCase().includes(q) || (e.cat === 'hc' && 'hil connect'.includes(q))));
    const ul = $('#ed-products');
    ul.replaceChildren(...list.map(e => {
      const li = el('li'), row = el('div', 'prod-row'), b = el('button', 'prod');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.pending?.key === e.key));
      // a small ready-made picture of the product (drawn by scripts/render.mjs); a plain box that an admin added has none
      const pic = thumbUrl(e.cand), img = pic ? el('img', 'thumb') : el('span', 'thumb none');
      if (pic) { img.src = pic; img.alt = ''; img.loading = 'lazy'; img.width = 60; img.height = 40; img.draggable = false; }
      b.append(img, el('span', 'nm', e.name), el('span', 'use', e.size));
      if (e.hint) b.append(el('span', 'hint', e.hint));
      b.addEventListener('click', () => { if (!this._dragged) this.pick(e); });
      b.addEventListener('pointerdown', (ev) => this._dragFromList(ev, e));
      // one click: into the lowest free space
      const add = btn('+', () => { this.pending = e; this.place(); }, 'btn small prod-add');
      add.title = `Add ${e.name} to the rack`; add.setAttribute('aria-label', add.title);
      row.append(b, add);
      li.append(row);
      // The next step sits right under the tapped product: on a phone, and in the guide, the rack map is out of reach.
      if (this.pending?.key === e.key) {
        const act = el('div', 'prod-act');
        act.append(btn('Add to rack', () => this.place(), 'btn small primary'), btn('Cancel', () => this.pick(e)),
          hintButton('Add to rack', 'Goes in the lowest free space. Or pick a space in the list below.'));
        if (e.made) act.append(el('span', 'hint', e.made));
        li.append(act);
      }
      if (this.rowNote?.key === e.key) li.append(el('div', `prod-note${this.rowNote.warn ? ' warn' : ''}`, this.rowNote.text));
      return li;
    }));
    // keep the tapped product and its buttons inside the list's own scroll window
    const open = ul.querySelector('.prod-act, .prod-note')?.parentElement;
    if (open) {
      const over = open.getBoundingClientRect().bottom - ul.getBoundingClientRect().bottom;
      if (over > 0) ul.scrollTop += over;
    }
    if (!list.length) ul.append(el('li', 'empty', 'No products match.'));
    for (const c of document.querySelectorAll('#ed-cats button')) c.setAttribute('aria-pressed', String(this.cats.has(c.dataset.cat)));
  }

  /** Choose a product to place. */
  pick(e) {
    this.pending = this.pending?.key === e.key ? null : e;
    this.message('');
    this.note(null);
    this.render();
  }

  /** A short answer under one product in the list ("Added at U3", or why it did not fit). It leaves by itself. */
  note(key, text = '', warn = false) {
    clearTimeout(this._noteTimer);
    this.rowNote = key ? { key, text, warn } : null;
    if (key) this._noteTimer = setTimeout(() => { this.rowNote = null; this.renderProducts(); }, warn ? 8000 : 4000);
    this.renderProducts();
  }

  /** Place the pending product at `unit` (null: lowest free place). */
  place(unit = null) {
    const e = this.pending;
    if (!e) return;
    const cfg = this.cfg;
    if (unit == null) {
      unit = M.lowestFree(this.lib, cfg, e.cand);
      if (unit == null) {
        const why = M.checkPlace(this.lib, { ...cfg, items: [] }, { ...e.cand, unit: 1 })
          ?? `There is no free space of ${M.itemUnits(this.lib, e.cand)}U in this rack.`;
        this.message(why);
        this.note(e.key, why, true);
        return;
      }
    }
    const r = this.add({ ...e.cand, unit });
    if (r.id) {
      this.pending = null;
      this.note(e.key, `✓ Added at U${unit}${r.because ? ' in a deeper rack' : ''}${this.cabledText(r)}`);
    } else this.note(e.key, r?.error ?? 'That change is not possible.', true);
  }

  /** Put `cand` ({..., unit}) in the rack, with the cables it gets by itself, and select it. -> {cfg, id, cabled} or {error} */
  add(cand) {
    const r = M.addCabled(this.lib, this.cfg, cand, this.leave);
    if (this.commit(r)) {
      this.onSelect(r.id);
      if (r.because) this.message(this.deeperText(r.cfg, r.because));
    }
    return r;
  }

  /** Other cards for HIL Connect `id`. When its HIL device does not go with them, the cable comes off and the message says why. */
  replace(id, fields) {
    const r = M.replaceItem(this.lib, this.cfg, id, fields);
    if (r.off) this.leave.add(id);
    if (this.commit(r) && r.off) this.message(`${r.off} The cable was taken off.`);
  }

  /** What to say about the cables of a unit that was just added: ", connected to HIL606", or that it still has none. */
  cabledText({ cfg, id, cabled }) {
    const it = cfg.items.find(i => i.id === id), name = (x) => M.itemName(this.lib, cfg.items.find(i => i.id === x));
    if (cabled.length) return cabled.length === 1 ? `, connected to ${name(cabled[0])}` : `, connected to ${cabled.length} units`;
    if (!M.needsIo(this.lib, it)) return '';
    return cfg.items.some(o => M.hostOf(this.lib, o)) ? `. No cable yet: ${this.whyNoCable(cfg, id) ?? 'press Connect.'}` : '. Add a HIL device, and it connects by itself.';
  }

  /** Why unit `id` cannot be connected to anything in this rack, or null: it can, or there is no HIL device at all. */
  whyNoCable(cfg, id) {
    const hils = cfg.items.filter(o => M.hostOf(this.lib, o)), why = hils.map(o => M.checkConnect(this.lib, cfg, id, o.id));
    if (!hils.length || why.some(w => !w)) return null;
    return new Set(why).size === 1 ? why[0] : 'no HIL device here has a free row that fits it.';
  }

  // ---------- connecting a cable: the cable button, then a click on one of the green units ----------

  label(id) { const o = this.cfg.items.find(i => i.id === id); return o ? `${M.itemName(this.lib, o)} (U${o.unit})` : ''; }

  /** The cable button of unit `id`. With nothing to connect it to, the bar over the 3D view says why. */
  startLink(id) {
    const lib = this.lib, cfg = this.cfg, it = cfg.items.find(i => i.id === id);
    if (!it) return;
    if (this.getState().selectedId !== id) this.onSelect(id);
    this.pending = null;
    const targets = new Set(M.cableTargets(lib, cfg, id)), hil = !!M.hostOf(lib, it);
    this.link = { from: id, targets };
    if (targets.size) this.linkText(`Pick a green ${hil ? 'unit' : 'HIL device'} for ${this.label(id)}.`);
    else {
      const k = cfg.connections.find(c => c.from === id), others = cfg.items.filter(o => o.id !== id && M.hostOf(lib, o) && o.id !== k?.to);
      // another HIL device that goes with this one, but not in this chain: it is full
      const what = (o) => o.carries ?? o.product, more = hil && others.find(o => parallelOk(lib, what(it), what(o)) && !M.chainOf(cfg, id)?.includes(o.id));
      this.linkText(more ? M.join(lib, cfg, id, more.id).error : hil ? 'Nothing in the rack can be connected to it. Add a HIL Connect or a HIL Compatible® device.'
        : !others.length ? (k ? `It is connected to ${this.label(k.to)}. There is no other HIL device in the rack.` : 'There is no HIL device in the rack. Add one, and it connects by itself.')
          : M.join(lib, cfg, id, others[0].id).error, true);
    }
    this.onLink(this.link);
    this.render();
  }

  linkText(text, stuck = !this.link.targets.size) {
    const bar = $('#link-bar');
    bar.firstElementChild.textContent = text;
    bar.classList.toggle('stuck', stuck);
    $('#link-cancel').textContent = this.link.targets.size ? 'Cancel' : 'OK';
    bar.hidden = false;
  }

  /** The visitor picked the other end. A unit that does not fit says why, and the choice stays open. */
  linkTo(id) {
    const { from } = this.link;
    if (id === from) { this.endLink(); return; }
    const r = M.join(this.lib, this.cfg, from, id);
    if (r.error) { this.linkText(r.error, true); return; }
    if (r.from) this.leave.delete(r.from);
    this.commit(r);
  }

  endLink() {
    if (!this.link) return;
    this.link = null;
    $('#link-bar').hidden = true;
    this.onLink(null);
    this.render();
  }

  /** Take the IO cable of unit `id` off. */
  unplug(id) { this.leave.add(id); this.commit(M.disconnect(this.cfg, id)); }

  // ---------- rack map, selection, connections ----------

  render() {
    const cfg = this.cfg, lib = this.lib, sel = this.getState().selectedId;
    const it = cfg.items.find(i => i.id === sel) ?? null;
    $('#ed-undo').disabled = !this.past.length;
    $('#ed-redo').disabled = !this.future.length;
    if (document.activeElement !== $('#ed-name')) $('#ed-name').value = cfg.testbedName ?? '';
    this.showOpen();

    // pending banner
    const pb = $('#ed-pending');
    pb.hidden = !this.pending;
    if (this.pending) {
      pb.replaceChildren(el('span', '', `Place ${this.pending.name}${this.pending.size ? ` (${this.pending.size})` : ''}: pick a free space below, or `),
        btn('Lowest free space', () => this.place()), btn('Cancel', () => { this.pending = null; this.renderProducts(); this.render(); }));
    }

    // The rack as a strip drawn to scale, U1 at the bottom: a block per unit, hatched gaps for free space.
    // A click selects a block; with a product waiting or a unit selected, a click on a gap places or moves it there.
    // With a mouse a block can also be dragged (see _drag).
    const map = $('#ed-map'), nU = lib.desc(cfg.rack)?.rack_units ?? 42, UH = Math.max(11, Math.min(22, Math.round(440 / nU)));
    this.strip = { nU, UH };
    const link = this.link?.targets.size ? this.link : null;
    map.className = 'rack-strip' + (link ? ' linking' : this.pending || it ? ' can' : '');
    map.style.height = `${nU * UH}px`;
    const kids = [];
    for (let u = 5; u <= nU; u += 5) {
      const t = el('li', 'tick', `U${u}`);
      t.style.bottom = `${(u - 1) * UH}px`; t.style.height = `${UH}px`; t.setAttribute('aria-hidden', 'true');
      kids.push(t);
    }
    for (const r of M.rackMap(lib, cfg)) {
      const n = r.hi - r.lo + 1, li = el('li'), range = r.lo === r.hi ? `U${r.lo}` : `U${r.lo}–${r.hi}`;
      li.style.bottom = `${(r.lo - 1) * UH}px`; li.style.height = `${n * UH}px`;
      if (r.item) {
        li.className = 'used';
        const b = el('button', 'unit'), name = M.itemName(lib, r.item);
        b.type = 'button';
        b.setAttribute('aria-current', String(r.item.id === sel));
        b.title = `${name}, ${range}`;
        if (link?.targets.has(r.item.id)) { b.classList.add('ok'); b.title = `Connect to ${b.title}`; }
        b.append(el('span', 'nm', name), el('span', 'u', range));
        b.addEventListener('click', () => {
          if (this._dragged) return;
          if (link) this.linkTo(r.item.id); else { this.endLink(); this.onSelect(r.item.id === sel ? null : r.item.id); }
        });
        b.addEventListener('pointerdown', (ev) => this._dragUnit(ev, r.item));
        b.addEventListener('pointerenter', () => this.onHover?.(r.item.id));
        b.addEventListener('pointerleave', () => this.onHover?.(null));
        li.append(b);
      } else {
        li.className = 'free';
        const can = !link && (this.pending || it), b = el(can ? 'button' : 'span', 'gap', n * UH >= 16 ? `${n}U free` : '');
        if (can) {
          b.type = 'button';
          b.title = `${this.pending ? 'Place here' : 'Move here'}: ${range}, ${n}U free`; b.setAttribute('aria-label', b.title);
          b.addEventListener('click', () => {
            if (this.pending) { this.place(r.lo); return; }
            this.commit(M.moveIntoGap(lib, cfg, it.id, r.lo, r.hi));
          });
        }
        li.append(b);
      }
      kids.push(li);
    }
    map.replaceChildren(...kids);

    const cable = $('#sel-tools [data-do="cable"]');
    cable.hidden = !it || !M.canCable(lib, it);
    this.renderSelection(it);
    this.renderCables();
    this.renderAdvice();
  }

  /** What the setup still needs, with a button that adds it. */
  renderAdvice() {
    const ul = $('#ed-advice'), all = M.advice(this.lib, this.cfg);
    ul.replaceChildren(...all.map(({ text, add }) => {
      const li = el('li'), name = add && this.lib.product(add).name;
      li.append(el('span', '', text));
      if (add) { const b = btn('Add it', () => this.addNeeded(add)); b.setAttribute('aria-label', `Add ${name} to the rack`); li.append(b); }
      return li;
    }));
    ul.hidden = !all.length;
  }

  /** Put a product that another one needs into the lowest free space. */
  addNeeded(id) {
    const cand = M.asCandidate(this.lib, id), unit = M.lowestFree(this.lib, this.cfg, cand);
    if (unit == null) { this.message(`There is no free space of ${M.itemUnits(this.lib, cand)}U in this rack for ${this.lib.product(id).name}. Make room, or choose a taller rack.`); return; }
    this.add({ ...cand, unit });
  }

  // ---------- dragging (mouse or pen; a finger scrolls the panel, and taps use the buttons instead) ----------

  /** Drag a unit of the strip to another place. */
  _dragUnit(ev, item) {
    if (ev.pointerType === 'touch' || ev.button !== 0) return;
    const n = M.itemUnits(this.lib, item) ?? 1;
    this._drag(ev, n, '', (unit) => M.checkPlace(this.lib, this.cfg, { ...item, unit }, item.id) == null,
      (unit) => { if (unit !== item.unit) this.commit(M.moveItem(this.lib, this.cfg, item.id, unit)); });
  }

  /** Drag a product from the list onto the strip or onto the rack in the 3D view. */
  _dragFromList(ev, e) {
    if (ev.pointerType === 'touch' || ev.button !== 0) return;
    const n = M.itemUnits(this.lib, e.cand) ?? 1;
    this._drag(ev, n, e.name, (unit) => M.checkPlace(this.lib, this.cfg, { ...e.cand, unit }) == null,
      (unit) => { this.pending = e; this.place(unit); });
  }

  /**
   * One drag. A ghost shows where the block would land, snapped to the rack units: green where it fits, red where
   * it does not. It shows in the strip and, through onGhost, in the 3D view. Letting go on a green place does it.
   * @param n      height of the block in rack units
   * @param label  text that follows the pointer (a product from the list); '' for a block of the strip
   * @param fits   (unit) => may its lowest unit be `unit`?
   * @param drop   (unit) => put it there
   */
  _drag(ev, n, label, fits, drop) {
    const map = $('#ed-map'), { nU, UH } = this.strip, x0 = ev.clientX, y0 = ev.clientY;
    let ghost = null, tag = null, unit = null, moved = false;
    const at = (e) => {
      const r = map.getBoundingClientRect();
      if (e.clientX >= r.left - 24 && e.clientX <= r.right + 24 && e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12) {
        return Math.max(1, Math.min(nU - n + 1, Math.round((r.bottom - e.clientY) / UH - n / 2) + 1));
      }
      return this.unitAt?.(e, n) ?? null;
    };
    const move = (e) => {
      if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return;
      if (!moved) { moved = true; this._dragged = true; document.body.classList.add('dragging'); }
      if (label) { tag ??= document.body.appendChild(el('div', 'drag-tag', label)); tag.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`; }
      unit = at(e);
      const ok = unit != null && fits(unit);
      this.onGhost?.(unit, n, ok);
      if (unit == null) { ghost?.remove(); ghost = null; return; }
      ghost ??= map.appendChild(el('li', 'ghost'));
      ghost.style.bottom = `${(unit - 1) * UH}px`; ghost.style.height = `${n * UH}px`;
      ghost.classList.toggle('bad', !ok);
      ghost.textContent = n * UH >= 16 ? (n > 1 ? `U${unit}–${unit + n - 1}` : `U${unit}`) : '';
    };
    const end = (e) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      ghost?.remove(); tag?.remove();
      document.body.classList.remove('dragging');
      this.onGhost?.(null, n, false);
      // only a real release drops; a drag the browser broke off changes nothing
      if (e.type === 'pointerup' && moved && unit != null && fits(unit)) drop(unit);
      setTimeout(() => { this._dragged = false; }, 0);   // the click that ends a drag is not a selection
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }

  /** Move the selected unit one rack unit up (+1) or down (-1). */
  nudge(step) {
    const it = this.cfg.items.find(i => i.id === this.getState().selectedId);
    if (!it) return false;
    return this.commit(M.moveItem(this.lib, this.cfg, it.id, it.unit + step));
  }

  /** Remove the selected unit. */
  removeSelected() {
    const it = this.cfg.items.find(i => i.id === this.getState().selectedId);
    if (!it) return;
    this.commit(M.removeItem(this.cfg, it.id));
    this.onSelect(null);
  }

  /** Put a copy of the selected unit into the lowest free space. It gets its own cable, like any new unit. */
  duplicateSelected() {
    const it = this.cfg.items.find(i => i.id === this.getState().selectedId);
    if (!it) return;
    const { id: _id, unit: _unit, ...cand } = it;
    const unit = M.lowestFree(this.lib, this.cfg, cand);
    if (unit == null) { this.message(`There is no free space of ${M.itemUnits(this.lib, cand)}U left for a copy. Make room, or choose a taller rack.`); return; }
    this.add({ ...cand, unit });
  }

  renderSelection(it) {
    const lib = this.lib, cfg = this.cfg;
    const top = $('#sel-section .sel-top'), act = $('#sel-actions');
    act.replaceChildren();
    act.hidden = !it;
    const st = this.getState(), cab = st.selectedCable != null ? st.cables?.cables[st.selectedCable] : null;
    $('#sel-section').hidden = !it && !cab;   // nothing selected: no empty box in the panel
    if (!it && cab) {
      fillTop(top, cab.label.split(':')[0], cab.label.slice(cab.label.indexOf(':') + 2));
      const lines = [`Routed length ${cab.lengthM.toFixed(2)} m${!cab.rearEnd ? '' : cab.via ? `, through the free rack unit U${cab.via[0]} to the back` : ', between two units to the back'}.`];
      if (cab.type === 'io') {
        lines.push(cab.set?.too ? `Needs ${cab.set.need.toFixed(2)} m, more than the 1 m sets: move the units closer.`
          : `${cab.productName} (one set covers both cables of the row).`);
      } else lines.push(cab.type === 'par' ? `${cab.productName}.` : 'Network cable, not a catalogue item.');
      act.hidden = false;
      act.append(...lines.map(l => el('span', 'hint', l)));
      if (cab.type !== 'pc') {
        const r = el('div', 'row');
        r.append(btn('Remove this cable', () => (cab.type === 'io' ? this.unplug(cab.to) : this.commit(M.cutParallel(cfg, cab.from, cab.to)))));
        act.append(r);
      }
      return;
    }
    if (!it) { fillTop(top, '', ''); return; }
    // moving, copying and removing: the buttons on the unit in the 3D view
    const u = M.itemUnits(lib, it) ?? 1;
    fillTop(top, M.itemName(lib, it), u > 1 ? `Rack units U${it.unit}–U${it.unit + u - 1}` : `Rack unit U${it.unit}`, this.describe?.(it));

    const p = lib.product(it.product);
    if (p?.model === 'HILConnect_chassis' && !it.system) {
      act.append(btn('Configure this HIL Connect', () => this.onConfigure(it.id), 'btn primary'));
      if (this.savedHc.length) {
        const s = el('select');
        s.append(new Option('Put a saved configuration here…', ''), ...this.savedHc.map(c => new Option(c.name, c.name)));
        s.addEventListener('change', () => {
          const c = this.savedHc.find(x => x.name === s.value);
          if (!c) return;
          const d = savedDraft(c);
          this.replace(it.id, { saved: c.name, slots: d.slots, frontText: d.frontText, label: c.name, ...(d.base ? { configuration: d.base } : {}) });
        });
        act.append(labelled('Saved configurations', s));
      }
    }

    // its cables: the same rows as in the Cables section, and the cable button
    if (!M.canCable(lib, it)) return;
    const host = M.hostOf(lib, it), rows = this.linkRows().filter(r => r.ids.includes(it.id)).map(r => r.li);
    if (rows.length) { const ul = el('ul', 'link-list'); ul.append(...rows); act.append(ul); }
    const b = btn('', () => this.startLink(it.id));
    b.append(cableIcon(), 'Connect a cable');
    const line = el('div', 'row');
    line.append(b);
    if (host) line.append(el('span', 'hint', `IO rows: ${M.rowsUsed(cfg, it.id).length} of ${ioOf(lib, host).rows} in use`));
    act.append(line);
  }

  /**
   * One row per cable, for the menu: every IO connection, every paralleling cable, and every unit that still
   * needs a cable. Under the cables of a chain of three or more stands the tick for its ring. A click on a row lights the cable up. -> [{ids: units it touches, li}]
   */
  linkRows() {
    const lib = this.lib, cfg = this.cfg, st = this.getState(), plan = st.cables?.cables ?? [], out = [];
    const row = (text, how, cables, warn) => {
      const b = el('button', 'row-btn', text);
      b.type = 'button';
      b.append(el('span', 'how', how));
      if (warn) b.append(el('span', 'how few', warn));
      b.setAttribute('aria-current', String(cables.includes(st.selectedCable)));
      b.addEventListener('click', () => { this.endLink(); if (cables.length) this.onSelectCable(cables[0], cables); });
      return b;
    };
    const item = (id) => cfg.items.find(i => i.id === id);
    const at = (test) => plan.flatMap((c, i) => (test(c) ? [i] : []));
    for (const k of cfg.connections) {
      const li = el('li'), mine = at(c => c.type === 'io' && c.to === k.from), rows = [...new Set(mine.map(i => plan[i].row))], m = Math.max(0, ...mine.map(i => plan[i].lengthM));
      li.append(row(`${this.label(k.from)} → ${this.label(k.to)}`, `${rows.length ? `IO row${rows.length > 1 ? 's' : ''} ${rows.join(' and ')}` : 'IO cable'}${m ? ` · ${m.toFixed(2)} m` : ''}`, mine, M.fewChannels(lib, item(k.from), M.hostOf(lib, item(k.to)))),
        cross(`Remove the cable of ${this.label(k.from)}`, () => this.unplug(k.from)));
      out.push({ ids: [k.from, k.to], li });
    }
    for (const ch of cfg.parallel) {
      for (const [a, b] of M.chainLinks(cfg, ch)) {
        const li = el('li'), mine = at(c => c.type === 'par' && c.from === a && c.to === b), m = mine.length ? plan[mine[0]].lengthM : 0;
        li.append(row(`${this.label(a)} → ${this.label(b)}`, `Paralleling, ID ${ch.indexOf(a)} to ${ch.indexOf(b)}${m ? ` · ${m.toFixed(2)} m` : ''}`, mine),
          cross(`Remove the paralleling cable between ${this.label(a)} and ${this.label(b)}`, () => this.commit(M.cutParallel(cfg, a, b))));
        out.push({ ids: [a, b], li });
      }
      if (ch.length >= 3) {
        const li = el('li'), l = el('label', 'ring'), cb = el('input');
        cb.type = 'checkbox'; cb.checked = M.isRing(cfg, ch);
        cb.addEventListener('change', () => this.commit(M.setRing(cfg, ch[0], cb.checked)));
        l.append(cb, el('span', '', 'Close the ring'));
        li.append(l);
        out.push({ ids: ch, li });
      }
    }
    for (const it of M.waiting(lib, cfg)) {
      const li = el('li', 'open'), nm = el('span', 'nm', this.label(it.id));
      const why = this.whyNoCable(cfg, it.id);
      nm.append(el('span', 'how', `No cable yet${why ? `: ${why}` : ''}`));
      li.append(nm, btn('Connect', () => this.startLink(it.id)));
      out.push({ ids: [it.id], li });
    }
    return out;
  }

  /** The Cables section: plain notes (such as a cable that is too long) and one row per cable. What to buy for them is in the parts list. */
  renderCables() {
    const plan = this.getState().cables;
    if (!plan) return;
    const notes = $('#cab-notes');
    notes.replaceChildren(...plan.notes.map(n => el('li', '', n)));
    notes.hidden = !plan.notes.length;
    const rows = this.linkRows();
    const none = el('li', 'empty');
    none.append(shortWithHint('None yet', 'Cables come by themselves once a HIL device and a HIL Connect are in the rack.'));
    $('#ed-links').replaceChildren(...(rows.length ? rows.map(r => r.li) : [none]));
  }

  // ---------- wiring ----------

  _wire() {
    $('#ed-cats').replaceChildren(...CATS.map(([k, t, full]) => {
      const b = btn(t, () => { if (!this.cats.delete(k)) this.cats.add(k); this.renderProducts(); }, '');
      b.dataset.cat = k; b.title = `Show ${full}`; b.setAttribute('aria-label', full);
      return b;
    }));
    $('#ed-search').addEventListener('input', (e) => { this.query = e.target.value; this.renderProducts(); });
    $('#ed-undo').addEventListener('click', () => this.undo());
    $('#ed-redo').addEventListener('click', () => this.redo());
    $('#ed-name').addEventListener('change', (e) => { this.saveNote(''); this.setName(e.target.value.trim()); });
    $('#ed-open').addEventListener('change', (e) => this.open(e.target.value).catch((err) => { console.warn(err); this.message('This rack could not be opened. Check your connection and try again.'); }));
    $('#ed-save').addEventListener('submit', (e) => { e.preventDefault(); this.save(); });
    $('#ed-replace-yes').addEventListener('click', () => this.save(true));
    $('#ed-replace-no').addEventListener('click', () => this.saveNote(''));
    $('#ed-link').addEventListener('click', () => this.copyLink());
    $('#link-cancel').addEventListener('click', () => this.endLink());
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.link) { this.endLink(); return; }
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      // ↑ / ↓ move the selected unit by one rack unit (rack mode only)
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.altKey
          && !$('#rack-panel').hidden && this.getState().selectedId) {
        e.preventDefault();
        this.nudge(e.key === 'ArrowUp' ? 1 : -1);
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); this.redo(); }
    });
  }
}

function labelled(text, control) {
  const l = el('label', 'field');
  l.append(el('span', '', text), control);
  return l;
}
