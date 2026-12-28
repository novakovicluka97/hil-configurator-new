// Rack editing panel: product list, rack-unit map (free units at a glance),
// add / move / remove, connections and paralleling, undo and redo, start
// from empty / sample / saved, save. Every change goes through rackmodel.js
// (the rules) and then main.js's onChange, which rebuilds the 3D scene.
import * as M from './rackmodel.js';
import { savedDraft } from './hilconnect.js';
import { renderSavedList } from './savedlist.js';
import { thumbUrl } from './thumbs.js';
import { setupLink } from './quotepdf.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, onClick, cls = 'btn small') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
// the filters over the product list: [group, short text so all four fit one row, full name]
const CATS = [['device', 'Devices', 'HIL devices'], ['hc', 'HIL Connect', 'HIL Connect'], ['compat', 'HIL Compatible', 'HIL Compatible® devices'], ['third', 'Third-party', 'Third-party']];
const HISTORY_MAX = 100;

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
   */
  constructor(o) {
    Object.assign(this, o);
    this.past = []; this.future = [];
    this.pending = null;            // product entry waiting for a place
    this.rowNote = null;            // {key, text, warn}: a short answer shown under one product in the list
    this.cats = new Set();          // groups switched on in the filter; none: the list shows everything
    this.query = '';
    this.savedHc = [];
    this.savedAs = null;            // name under which the rack on screen is saved; saving over any other saved rack asks first
    this._wire();
  }

  get cfg() { return this.getState().config; }

  // ---------- history ----------

  /** Start over from `cfg` (clears undo); returns the problems found on loading. */
  load(cfg) {
    const { cfg: c, problems } = M.validate(this.lib, M.normalize(cfg));
    this.past = []; this.future = []; this.pending = null;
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
    this.onChange(result.cfg);
    return true;
  }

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
      if (M.isDeskDevice(lib, p.name)) add('device', p.name, { product: M.SHELF, carries: p.id }, { hint: 'comes with a rack shelf' });
      else add('device', p.name, { product: p.id });
    }
    for (const c of lib.hc.configurations) add('hc', `HIL Connect, ${c.name}`, { product: 'hil-connect-chassis', configuration: c.id });
    add('hc', 'HIL Connect, empty', { product: 'hil-connect-chassis', label: 'empty', slots: {} });
    for (const s of this.savedHc) {
      const d = savedDraft(s);
      add('hc', `HIL Connect, ${s.name}`, { product: 'hil-connect-chassis', saved: s.name, slots: d.slots, frontText: d.frontText, label: s.name, ...(d.base ? { configuration: d.base } : {}) }, { hint: 'saved configuration' });
    }
    for (const p of prods.filter(p => p.kind === 'hil-compatible')) add('compat', p.name, { product: p.id });
    // negotiated systems: a Universal HIL Connect plus the vendor's controller
    for (const [id, s] of Object.entries(lib.details?.systems ?? {})) {
      add('compat', s.name, { product: 'hil-connect-chassis', configuration: 'universal', system: id, label: s.name,
        frontText: `${s.manufacturer} HIL Compatible`.slice(0, 40) }, { hint: 'negotiated · Universal HIL Connect + controller' });
    }
    for (const p of prods.filter(p => p.kind === 'third-party')) {
      add('third', p.name, { product: p.id }, M.genericBox(lib, p.id) ? { hint: 'generic box' } : {});
    }
    return out;
  }

  async refreshSaved() {
    this.savedHc = await this.adapter.listConfigurations();
    const racks = await this.adapter.listRacks();
    const sel = $('#ed-open');
    sel.replaceChildren(new Option(racks.length ? 'Open a saved rack…' : 'No saved racks yet', ''), ...racks.map(r => new Option(r.name, r.name)));
    sel.disabled = !racks.length;
    const shared = (await this.adapter.storageKind()) === 'shared';
    $('#ed-where').textContent = shared ? 'Saved racks are shared with everyone who can open this page.' : 'Saved in this browser only. For another computer, use Copy link.';
    $('#ed-manage-count').textContent = racks.length ? ` (${racks.length})` : '';
    renderSavedList($('#ed-saved'), racks, { what: 'rack', shared, open: (n) => this.openRack(n),
      rename: (a, b) => this.renameSaved(a, b), remove: (n) => this.adapter.deleteRack(n),
      done: () => this.refreshSaved() });
    this.renderProducts();
  }

  /** Open a saved rack by name (it replaces the current one; undo starts afresh). */
  async openRack(name) {
    const r = await this.adapter.loadRack(name);
    if (!r) { this.message(`The rack “${name}” no longer exists.`); return; }
    this.load({ ...r, testbedName: r.name });   // one name: the saved name is also the one on the door
    this.savedAs = r.name;
  }

  /** The rack has one name: on the door, on the PDF and in the saved list. */
  setName(name) {
    if (name !== (this.cfg.testbedName ?? '')) this.commit({ cfg: { ...this.cfg, testbedName: name } });
  }

  /** Rename a saved rack; when it is the one on screen, its door follows. */
  async renameSaved(from, to) {
    const r = await this.adapter.renameRack(from, to);
    if (r.ok && this.savedAs === from) { this.savedAs = to.trim(); this.setName(this.savedAs); }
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
    if (r.ok) { this.savedAs = name; this.refreshSaved(); }
  }

  /** Copy an address that opens this rack anywhere. The rack travels inside the address; nothing is stored. */
  async copyLink() {
    this.saveNote('');
    const link = await setupLink(this.cfg);
    if (!link) { this.saveNote('This rack is too big for a link. Save it here instead.'); return; }
    try {
      await navigator.clipboard.writeText(link);
      this.saveNote('Link copied. It opens the rack as it is now, on any computer. Anyone with the link can open it.');
    } catch {   // a browser, or the website around the app, can forbid copying
      const ta = el('textarea', 'copybox'); ta.value = link; ta.readOnly = true; ta.setAttribute('aria-label', 'Link to this rack');
      this.saveNote('Copying is blocked here. The link is selected below; copy it from there.', ta);
      ta.select();
    }
  }

  renderProducts() {
    const q = this.query.trim().toLowerCase();
    const list = this.entries().filter(e => (!this.cats.size || this.cats.has(e.cat)) && (!q || e.name.toLowerCase().includes(q)));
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
          el('span', 'hint', 'Goes in the lowest free space. Or pick a space in the list below.'));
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
    const r = M.addItem(this.lib, cfg, { ...e.cand, unit });
    if (this.commit(r)) {
      this.pending = null;
      this.note(e.key, `✓ Added at U${unit}`);
      this.onSelect(r.id);
    } else this.note(e.key, r?.error ?? 'That change is not possible.', true);
  }

  // ---------- rack map, selection, connections ----------

  render() {
    const cfg = this.cfg, lib = this.lib, sel = this.getState().selectedId;
    const it = cfg.items.find(i => i.id === sel) ?? null;
    $('#ed-undo').disabled = !this.past.length;
    $('#ed-redo').disabled = !this.future.length;
    if (document.activeElement !== $('#ed-name')) $('#ed-name').value = cfg.testbedName ?? '';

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
    map.className = 'rack-strip' + (this.pending || it ? ' can' : '');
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
        b.append(el('span', 'nm', name), el('span', 'u', range));
        b.addEventListener('click', () => { if (!this._dragged) this.onSelect(r.item.id === sel ? null : r.item.id); });
        b.addEventListener('pointerdown', (ev) => this._dragUnit(ev, r.item));
        b.addEventListener('pointerenter', () => this.onHover?.(r.item.id));
        b.addEventListener('pointerleave', () => this.onHover?.(null));
        li.append(b);
      } else {
        li.className = 'free';
        const can = this.pending || it, b = el(can ? 'button' : 'span', 'gap', n * UH >= 16 ? `${n}U free` : '');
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

    this.renderSelection(it);
    $('#details').replaceChildren(...(it && this.describe ? [this.describe(it)] : []).filter(Boolean));
    this.renderLinks();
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

  /** Put a copy of the selected unit into the lowest free space. Its cables are not copied. */
  duplicateSelected() {
    const it = this.cfg.items.find(i => i.id === this.getState().selectedId);
    if (!it) return;
    const { id: _id, unit: _unit, ...cand } = it;
    const unit = M.lowestFree(this.lib, this.cfg, cand);
    if (unit == null) { this.message(`There is no free space of ${M.itemUnits(this.lib, cand)}U left for a copy. Make room, or choose a taller rack.`); return; }
    const r = M.addItem(this.lib, this.cfg, { ...cand, unit });
    if (this.commit(r)) this.onSelect(r.id);
  }

  renderSelection(it) {
    const lib = this.lib, cfg = this.cfg;
    const box = $('#selection'), act = $('#sel-actions');
    box.replaceChildren();
    act.replaceChildren();
    act.hidden = !it;
    const st = this.getState(), cab = st.selectedCable != null ? st.cables?.cables[st.selectedCable] : null;
    $('#sel-section').hidden = !it && !cab;   // nothing selected: no empty box in the panel
    if (!it && cab) {
      box.append(el('strong', '', cab.label.split(':')[0]), el('span', '', cab.label.slice(cab.label.indexOf(':') + 2)));
      const lines = [`Routed length ${cab.lengthM.toFixed(2)} m${cab.via ? `, through the free rack unit${cab.via.length > 1 ? 's' : ''} U${cab.via.join(' and U')}${cab.rearEnd ? ' to the back' : ', along the back of the rack'}` : cab.rearEnd ? ', round the side to the rear panel' : ''}.`];
      if (cab.type === 'io') {
        lines.push(cab.set?.too ? `Needs ${cab.set.need.toFixed(2)} m, more than the 1 m sets: move the units closer.`
          : `${cab.productName} (one set covers both cables of the row).`);
      } else lines.push(cab.type === 'par' ? `${cab.productName}.` : 'Network cable, not a catalogue item.');
      act.hidden = false;
      act.append(...lines.map(l => el('span', 'hint', l)));
      return;
    }
    if (!it) return;
    const u = M.itemUnits(lib, it) ?? 1, top = it.unit + u - 1;
    box.append(el('strong', '', M.itemName(lib, it)), el('span', '', u > 1 ? `Rack units U${it.unit}–U${top}` : `Rack unit U${it.unit}`));

    const row = el('div', 'row');
    row.append(btn('▲ Up 1U', () => this.nudge(1)), btn('▼ Down 1U', () => this.nudge(-1)),
      btn('Remove', () => { this.commit(M.removeItem(cfg, it.id)); this.onSelect(null); }));
    act.append(row);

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
          this.commit(M.replaceItem(cfg, it.id, { saved: c.name, slots: d.slots, frontText: d.frontText, label: c.name, ...(d.base ? { configuration: d.base } : {}) }));
        });
        act.append(labelled('Saved configurations', s));
      }
    }

    const devices = cfg.items.filter(o => o.id !== it.id && M.deviceName(lib, o));
    const devName = (o) => `${M.itemName(lib, o)} (U${o.unit})`;
    const isUnit = p?.model === 'HILConnect_chassis' || p?.kind === 'hil-compatible';
    if (isUnit) {
      const k = cfg.connections.find(c => c.from === it.id);
      if (k) {
        const to = cfg.items.find(o => o.id === k.to);
        const line = el('div', 'row');
        line.append(el('span', 'hint', `Connected to ${devName(to)}, IO row${k.rows.length > 1 ? 's' : ''} ${k.rows.join(' and ')}.`),
          btn('Disconnect', () => this.commit(M.disconnect(cfg, it.id))));
        act.append(line);
      } else {
        const s = el('select');
        s.append(new Option(devices.length ? 'Connect to a HIL device…' : 'No HIL device in the rack', ''), ...devices.map(o => new Option(devName(o), o.id)));
        s.disabled = !devices.length;
        s.addEventListener('change', () => { if (s.value) this.commit(M.connect(lib, cfg, it.id, s.value)); s.value = ''; });
        act.append(labelled('Connection', s));
      }
    }
    const dn = M.deviceName(lib, it);
    const tc = this.tierControl?.(it);
    if (tc) act.append(tc);
    if (dn) {
      const rows = lib.rules.hil_devices[dn].io_rows, used = M.rowsUsed(cfg, it.id).length;
      act.append(el('span', 'hint', `IO rows: ${used} of ${rows} in use.`));
      const chain = M.chainOf(cfg, it.id);
      if (chain) {
        const line = el('div', 'row');
        line.append(el('span', 'hint', `Paralleled: chain of ${chain.length}, position ${chain.indexOf(it.id) + 1}.`),
          btn('Leave chain', () => this.commit(M.unparallel(cfg, it.id))));
        act.append(line);
      }
      const others = devices.filter(o => !chain?.includes(o.id));
      const s = el('select');
      s.append(new Option(others.length ? 'Parallel with…' : 'No other HIL device in the rack', ''), ...others.map(o => new Option(devName(o), o.id)));
      s.disabled = !others.length;
      s.addEventListener('change', () => { if (s.value) this.commit(M.parallel(lib, cfg, it.id, s.value)); s.value = ''; });
      act.append(labelled('Paralleling', s));
    }
  }

  renderLinks() {
    const lib = this.lib, cfg = this.cfg;
    const name = (id) => { const o = cfg.items.find(i => i.id === id); return o ? `${M.itemName(lib, o)} (U${o.unit})` : id; };
    const conns = $('#ed-conns');
    conns.replaceChildren(...cfg.connections.map(k => {
      const li = el('li');
      li.append(el('span', 'nm', `${name(k.from)} → ${name(k.to)}, IO row${k.rows.length > 1 ? 's' : ''} ${k.rows.join(' and ')}`),
        btn('Remove', () => this.commit(M.disconnect(cfg, k.from))));
      return li;
    }));
    if (!cfg.connections.length) conns.append(el('li', 'empty', 'None yet. Select a HIL Connect or a HIL Compatible® device to connect it.'));
    const par = $('#ed-par');
    const rings = new Set(cfg.cables?.rings ?? []);
    par.replaceChildren(...cfg.parallel.map(ch => {
      const li = el('li', 'chain');
      const txt = el('span', 'nm', ch.map((id, i) => `ID ${i}: ${name(id)}`).join(' → '));
      const right = el('div', 'row');
      if (ch.length >= 3) {
        const l = el('label', 'ring'), cb = el('input');
        cb.type = 'checkbox'; cb.checked = rings.has(ch[0]);
        cb.addEventListener('change', () => this.commit(M.setRing(cfg, ch[0], cb.checked)));
        l.append(cb, el('span', '', 'Close the ring'));
        right.append(l);
      }
      right.append(btn('Remove', () => { let c = cfg; for (const id of ch) c = M.unparallel(c, id).cfg; this.commit({ cfg: c }); }));
      li.append(txt, right);
      return li;
    }));
    if (!cfg.parallel.length) par.append(el('li', 'empty', 'None. Select a HIL device to parallel it with another.'));
    this.renderCables();
  }

  /** Cable list, the products they need, and plain notes (such as a cable that is too long). */
  renderCables() {
    const st = this.getState(), plan = st.cables;
    const variant = this.cfg.cables?.ioVariant ?? 'with_housing';
    for (const b of document.querySelectorAll('#cab-variant button')) b.setAttribute('aria-pressed', String(b.dataset.variant === variant));
    const routing = this.cfg.cables?.routing ?? 'tidy';
    for (const b of document.querySelectorAll('#cab-routing button')) b.setAttribute('aria-pressed', String(b.dataset.routing === routing));
    if (!plan) return;
    const notes = $('#cab-notes');
    notes.replaceChildren(...plan.notes.map(n => el('li', '', n)));
    notes.hidden = !plan.notes.length;
    const items = $('#cab-items');
    items.replaceChildren(...plan.items.map(i => el('li', '', `${i.qty} × ${i.name}`)));
    if (!plan.items.length) items.append(el('li', 'empty', 'No cable products yet: connect or parallel units.'));
    const list = $('#cab-list');
    const TYPE = { io: 'IO', par: 'Paralleling', pc: 'Network' };
    list.replaceChildren(...plan.cables.map((c, i) => {
      const li = el('li'), b = el('button', 'row-btn');
      b.type = 'button';
      b.setAttribute('aria-current', String(st.selectedCable === i));
      b.append(el('span', 'u', TYPE[c.type]), el('span', 'nm', `${c.label.slice(c.label.indexOf(':') + 2)} · ${c.lengthM.toFixed(2)} m`));
      b.addEventListener('click', () => this.onSelectCable(i));
      li.append(b);
      return li;
    }));
    if (!plan.cables.length) list.append(el('li', 'empty', 'No cables: nothing is connected yet.'));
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
    for (const b of document.querySelectorAll('#cab-routing button')) {
      b.addEventListener('click', () => {
        if ((this.cfg.cables?.routing ?? 'tidy') !== b.dataset.routing) {
          this.commit(M.setRouting(this.cfg, b.dataset.routing));
        }
      });
    }
    for (const b of document.querySelectorAll('#cab-variant button')) {
      b.addEventListener('click', () => {
        if ((this.cfg.cables?.ioVariant ?? 'with_housing') !== b.dataset.variant) {
          this.commit(M.setIoVariant(this.cfg, b.dataset.variant));
        }
      });
    }
    $('#ed-redo').addEventListener('click', () => this.redo());
    $('#ed-name').addEventListener('change', (e) => { this.saveNote(''); this.setName(e.target.value.trim()); });
    $('#ed-save').addEventListener('submit', (e) => { e.preventDefault(); this.save(); });
    $('#ed-replace-yes').addEventListener('click', () => this.save(true));
    $('#ed-replace-no').addEventListener('click', () => this.saveNote(''));
    $('#ed-link').addEventListener('click', () => this.copyLink());
    addEventListener('keydown', (e) => {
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
