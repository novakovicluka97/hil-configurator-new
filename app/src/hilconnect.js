// HIL Connect configurator: one chassis seen from behind, a card per slot.
// One component, used on its own (HIL Connect mode) and from the rack (a
// selected HIL Connect). It owns its 3D group and the #hc-panel controls;
// main.js decides when it is shown and what happens on "Add to rack".
//
// Draft = { slots: {A..H: card id}, frontText, base: ready-made id or null,
//           label: saved name or null, changed: bool, name?: the name a rack item already has }
// frontText is the print on the front. Nobody can change it here; it comes with the ready-made or saved one.
import * as THREE from 'three';
import { toGLB, highlightBox } from './assembly.js';
import { textPlane, drawFrontText, drawLabel } from './textures.js';
import { SLOTS, TYPES, countChannels, checkCard, overLimits, overText } from './channels.js';
import { HC_FRONT_TEXT_NODE } from './layout.js';
import { hcName, madeUpName } from './rackmodel.js';
import { renderSavedList } from './savedlist.js';
import { hcCode, codeLine } from './hccode.js';
import { hintButton } from './hint.js';
import { cardUseMark } from './carduse.js';
import { buildDimensions } from './dimensions.js';
import { redraw } from './redraw.js';

export const HC_VIEW = {
  position: new THREE.Vector3(0.48, 0.62, -1.2),
  target: new THREE.Vector3(0, 0.14, -0.2),
  fitAspect: 1.25,             // on a narrow screen the camera steps back until the sizes fit too. 0 while they are off (setDims)
  snapTarget: () => new THREE.Vector3(0, 0.14, -0.16),
  snapDist: (view) => view === 'top' ? 1.25 : 1.1,
};
const CHASSIS = 'HILConnect_chassis';
const SLIDE_MS = 380;

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ease = (k) => k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;

export class HilConnectMode {
  /**
   * @param {{viewer, lib, adapter, channels}} o  channels: packed/hilconnect-channels.json
   * Callbacks: onUseInRack(draft), onAddToRack(draft), onSaved(name), cardDetails(id) -> element | null
   */
  constructor({ viewer, lib, adapter, channels }) {
    Object.assign(this, { viewer, lib, adapter, channels });
    this.group = new THREE.Group();
    this.group.name = 'HilConnectMode';
    this.group.visible = false;
    viewer.scene.add(this.group);
    this.cards = {};                 // slot -> {id, obj}
    this.anims = [];
    this.selected = 'A';
    this.draft = null;
    this.showDims = true;            // the "Dimensions" tick of the View menu
    this.rackItem = null;            // {index, units} when opened from the rack
    this.saved = [];
    this.onUseInRack = () => {};
    this.onAddToRack = () => {};
    this.onSaved = () => {};
    this.cardDetails = () => null;
    this._tick = (now) => this._animate(now);

    // card ids with a model, their names. A card without a model is not shown to visitors at all
    const byCard = new Map();
    for (const p of lib.products.values()) if (p.card_id) byCard.set(p.card_id, p.name);
    // An uploaded model is a card only through the product that uses it: that one has a row of its own (library.js, standIns)
    this.cardIds = [...lib.entries.values()].filter(e => e.kind === 'card' && !(e.uploaded && !e.src)).map(e => e.id);
    this.names = new Map(this.cardIds.map(id => [id, id === 'blank-panel' ? 'Blank panel' : byCard.get(id) ?? lib.entries.get(id).name]));
    this.cardIds.sort((a, b) => a === 'blank-panel' ? -1 : b === 'blank-panel' ? 1 : this.names.get(a).localeCompare(this.names.get(b)));
    // cards an admin has hidden: left out of the picker (a slot that already holds one keeps it)
    this.hiddenCards = new Set([...lib.products.values()].filter(p => p.hidden && p.card_id).map(p => p.card_id));
    this.presets = lib.hc.configurations;
    this._wire();
  }

  name(id) { return this.names.get(id) ?? id; }

  /** Build the chassis once (cards come and go). The app's own cards are loaded with it, an uploaded one when it is picked. */
  async _build() {
    if (this.chassis) return;
    const [t] = await Promise.all([this.lib.template(CHASSIS), this.lib.loadDesc(CHASSIS),
      ...this.cardIds.filter(id => !this.lib.entries.get(id).uploaded).map(id => this.lib.template(id))]);
    this.desc = this.lib.desc(CHASSIS);
    this.foot = this.desc.dimensions_mm.foot_height ?? 0;     // stands on its feet on the floor
    const ch = this.chassis = t.scene.clone(true);
    const ft = ch.getObjectByName(HC_FRONT_TEXT_NODE);
    if (ft) ft.visible = false;
    ch.position.copy(toGLB([0, 0, this.foot]));
    ch.traverse(o => { if (o.isMesh) o.userData.blocks = true; });
    this.group.add(ch);

    // front text (on the far side from the stock view, as in the rack)
    const w = 0.13, h = 0.008, ppm = 16000;
    this.front = textPlane(w, h, ppm, drawFrontText('', 0.0043 * ppm, h * ppm - 0.002 * ppm), this.viewer.renderer);
    const p = toGLB([-175, -0.05, this.foot + 244.5]);
    this.front.position.set(p.x + w / 2, p.y - 0.002 + h / 2, p.z + 0.0004);
    this.group.add(this.front);

    // slot letters above the back edge, readable from behind
    this.letters = SLOTS.map(s => {
      const a = this.desc.slots.anchors[s];
      const l = textPlane(0.03, 0.022, 3000, drawLabel(s, '#000'), this.viewer.renderer);
      l.position.copy(toGLB([a.x, a.y + 4, this.foot + this.desc.dimensions_mm.height_body + 22]));
      l.rotation.y = Math.PI;
      this.group.add(l);
      return l;
    });
    this.hilite = highlightBox('#e90c17');
    this.group.add(this.hilite);
    this.sizes();
  }

  /** Its size, drawn in the 3D view: with its ears, handles, connectors and feet, as its details say it. Called again when the visitor changes the units. */
  sizes() {
    if (!this.chassis) return;
    const size = this.lib.entries.get(CHASSIS).size_mm, handles = this.desc.dimensions_mm.handle_projection_front;
    this.dims?.dispose();
    this.dims = buildDimensions({ outer_mm: size, footprint_mm: { y: [-handles, size.depth - handles] } },
      this.theme ?? { label: '#414042', bg: '#e6e7e8' }, { k: 0.36, behind: true, apart: true });
    this.dims.group.visible = this.showDims;
    this.group.add(this.dims.group);
    redraw();
  }

  setDims(on) {
    const follow = this.group.visible && this.viewer.atStart();      // a view of the visitor's own stays
    this.showDims = on;
    HC_VIEW.fitAspect = on ? 1.25 : 0;
    if (this.dims) this.dims.group.visible = on;
    if (follow) this.viewer.reset();
    redraw();
  }

  setTheme(t) {
    this.theme = t;
    this.dims?.setTheme(t);
    this.hilite?.userData.setColor(t.accent);
    this.letters?.forEach((l, i) => l.userData.redraw(drawLabel(SLOTS[i], t.label)));
  }

  // ---------- open / close ----------

  /** Show the configurator with `draft`. `rackItem`: {index, units, unit} when editing a rack item. */
  async open(draft, rackItem = null) {
    await this._build();
    this.rackItem = rackItem;
    this.group.visible = true;
    this.viewer.tickers.add(this._tick);
    for (const s of SLOTS) this.cards[s]?.obj?.removeFromParent();
    this.cards = {};
    this.draft = { slots: {}, frontText: '', base: null, label: null, changed: false, ...draft };
    for (const s of SLOTS) this._setCard(s, this._clean(draft.slots?.[s]), false);
    $('#hc-name').value = this.draft.label ?? (madeUpName(this.draft.name) ? '' : this.draft.name ?? '');
    $('#hc-save-msg').textContent = '';
    this._redrawFront();
    this.select('A');
    $('#hc-panel').hidden = false;
    // opened from the rack: the button changes that unit. On its own: it adds a new one
    $('#hc-add').textContent = rackItem ? 'Update in rack' : 'Add to rack';
    $('#hc-rackwhere').hidden = !rackItem;
    if (rackItem) $('#hc-rackwhere').textContent = `You are changing the one at U${rackItem.unit}–U${rackItem.unit + rackItem.units - 1} of the rack. When done, press “Update in rack” at the bottom.`;
    this._render();
    this.refreshSaved();
  }

  close() {
    this.group.visible = false;
    this.viewer.tickers.delete(this._tick);
    this._finishAnims();
    $('#hc-panel').hidden = true;
  }

  /** Untrusted card id (saved data) -> a card we have, else a blank panel. */
  _clean(id) { return this.cardIds.includes(id) ? id : 'blank-panel'; }

  /** Ready-made configuration as a draft. */
  presetDraft(id) {
    const c = this.presets.find(p => p.id === id);
    if (!c) return { slots: {}, frontText: this.lib.hc.default_front_text, base: null, label: null };
    return { slots: { ...c.slots }, frontText: c.front_text ?? this.lib.hc.default_front_text, base: c.id, label: null };
  }

  // ---------- 3D cards ----------

  _anchor(s) { const a = this.desc.slots.anchors[s]; return toGLB([a.x, a.y, this.foot + a.z]); }

  /** Put card `id` in slot `s`; with `animate` it slides in. The old card is gone at once: two cards moving through each other look messy. */
  _setCard(s, id, animate) {
    const cur = this.cards[s];
    if (cur?.id === id) return;
    const travel = (this.desc.slots.travel_mm ?? 240) / 1000;
    const axis = toGLB(this.desc.slots.slide_axis.map(v => v * 1000)).normalize();   // out of the back
    const home = this._anchor(s);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = performance.now();
    if (cur?.obj) { cur.obj.removeFromParent(); redraw(); }
    this.lib.template(id).then(t => {
      if (this.cards[s]?.id !== id) return;          // replaced again meanwhile
      const obj = t.scene.clone(true);
      const idx = SLOTS.indexOf(s);
      obj.traverse(o => { if (o.isMesh) o.userData.item = idx; });
      obj.position.copy(home);
      this.group.add(obj);
      this.cards[s].obj = obj;
      if (animate && !reduce) {
        obj.position.addScaledVector(axis, travel);
        this.anims.push({ obj, start: now, home, axis, travel });
      }
      this._pickables();
      redraw();
    }).catch((e) => console.warn(`HIL Connect: ${id} has no usable 3D model.`, e));      // the slot then looks empty, and everything else works
    this.cards[s] = { id, obj: null };
  }

  /** One step of the sliding cards. -> true while a card still moves (the view keeps drawing meanwhile). */
  _animate(now) {
    if (!this.anims.length) return false;
    this.anims = this.anims.filter(a => {
      const k = Math.min(1, Math.max(0, (now - a.start) / SLIDE_MS));
      a.obj.position.copy(a.home).addScaledVector(a.axis, (1 - ease(k)) * a.travel);
      return k < 1;
    });
    return true;
  }

  _finishAnims() { this.anims.forEach(a => { a.start = -1e9; }); this._animate(performance.now()); }

  _pickables() {
    const list = [];
    this.group.traverse(o => { if (o.isMesh && (o.userData.item != null || o.userData.blocks)) list.push(o); });
    this.picks = list;
    if (this.group.visible) this.viewer.pickables = list;
  }

  _redrawFront() {
    const ppm = 16000, h = 0.008;
    this.front.userData.redraw(drawFrontText(this.draft.frontText, 0.0043 * ppm, h * ppm - 0.002 * ppm));
  }

  // ---------- editing ----------

  select(s) {
    if (!SLOTS.includes(s)) return;
    this.selected = s;
    const a = this.desc.slots.anchors[s], e = this.desc.slots.card_envelope_mm;
    const lo = toGLB([a.x + e.x[0], a.y + e.y[0], this.foot + a.z + e.z[0]]);
    const hi = toGLB([a.x + e.x[1], a.y + e.y[1], this.foot + a.z + e.z[1]]);
    this.hilite.userData.show(new THREE.Box3().setFromPoints([lo, hi]));
    $('#hc-msg').hidden = true;
    this._render();
  }

  /** Try `id` in the selected slot; refuses with a message when a limit would be exceeded. */
  choose(id) {
    const s = this.selected, why = checkCard(this.draft.slots, s, id, this.name(id), this.channels);
    const msg = $('#hc-msg');
    if (why) { msg.textContent = why; msg.hidden = false; return false; }
    msg.hidden = true;
    if (this.draft.slots[s] === id) return true;
    this.draft.slots[s] = id;
    this.draft.changed = true;
    // the name of a saved one belongs to it as it was saved. A name typed for something not saved yet stays
    if (this.draft.label) {
      const name = $('#hc-name');
      if (name.value.trim() === this.draft.label) name.value = '';
      this.draft.label = null;
      $('#hc-save-msg').textContent = '';
    }
    this._setCard(s, id, true);
    this._render();
    return true;
  }

  /** Replace the whole draft (ready-made or saved); changed slots slide. */
  apply(draft) {
    const slots = {}, name = $('#hc-name'), was = this.draft.label;
    for (const s of SLOTS) slots[s] = this._clean(draft.slots?.[s]);
    this.draft = { ...this.draft, ...draft, slots, changed: false };
    SLOTS.forEach((s, i) => setTimeout(() => this._setCard(s, slots[s], true), i * 70));
    // the name field follows a saved one. A name the visitor typed for something not saved yet stays
    if (this.draft.label) name.value = this.draft.label;
    else if (was && name.value.trim() === was) name.value = '';
    $('#hc-save-msg').textContent = '';
    this._redrawFront();
    $('#hc-msg').hidden = true;
    this._render();
  }

  /** The label it gets in the rack (see hcName in rackmodel.js): the visitor's own name, "empty" or "custom". null: an unchanged ready-made one. */
  _label() {
    const d = this.draft, own = $('#hc-name').value.trim() || d.label;
    if (own) return own;
    if (d.changed) return 'custom';
    if (d.base) return null;
    return SLOTS.every(s => d.slots[s] === 'blank-panel') ? 'empty' : 'custom';
  }

  /** Name used in the panel: "e-Drive HIL Connect", "Custom HIL Connect", or the visitor's own. */
  title() { return hcName(this.lib, { label: this._label(), configuration: this.draft.base }); }

  /** The draft with the label it gets in the rack. */
  _named() {
    const d = { ...this.draft, slots: { ...this.draft.slots } }, own = $('#hc-name').value.trim();
    return own && own !== d.label ? { ...d, title: own, label: null, changed: true } : { ...d, title: this._label() };
  }

  // ---------- panel ----------

  /** Draw the panel again, for example when the names or part numbers changed. */
  refresh() { if (this.draft) this._render(); }

  /** Pick a card in the list. The open card closes and this one opens; the clicked row stays under the pointer. */
  _pick(id, row) {
    const list = $('#hc-picker'), top = row.getBoundingClientRect().top;
    if (!this.choose(id)) return;
    const now = list.querySelector('[aria-pressed="true"]');
    if (!now) return;
    now.focus({ preventScroll: true });
    const panel = list.closest('.panel'), by = now.getBoundingClientRect().top - top;
    (getComputedStyle(panel).overflowY === 'visible' ? window : panel).scrollBy(0, by);    // on a phone the page itself scrolls
  }

  _render() {
    const d = this.draft, used = countChannels(d.slots, this.channels), lim = this.channels.limits;
    $('#hc-title').textContent = this.title();
    const { code } = hcCode(this.lib, d.slots), at = $('#hc-code');      // under the name, small
    at.replaceChildren(...(code ? [codeLine(code)] : []));
    at.hidden = !code;
    for (const b of document.querySelectorAll('#hc-presets button')) {
      b.setAttribute('aria-pressed', String(!d.changed && !d.label && (b.dataset.preset === (d.base ?? 'empty'))));
    }

    const meter = $('#hc-meter');
    meter.replaceChildren(...TYPES.map(t => {
      const row = el('div', 'meter-row' + (used[t] > lim[t] ? ' over' : used[t] === lim[t] ? ' full' : ''));
      const bar = el('span', 'bar'), fill = el('i');
      fill.style.width = `${Math.min(100, used[t] / lim[t] * 100)}%`;
      bar.append(fill);
      row.append(el('span', 't', t), bar, el('span', 'n', `${used[t]} / ${lim[t]}`));
      return row;
    }));

    const slots = $('#hc-slots');
    slots.replaceChildren(...SLOTS.map(s => {
      const li = el('li'), b = el('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(s === this.selected));
      b.append(el('span', 's', s), el('span', 'nm', this.name(d.slots[s])), d.slots[s] === 'blank-panel' ? el('span', 'use') : cardUseMark(d.slots[s], this.channels));
      b.addEventListener('click', () => this.select(s));
      li.append(b);
      return li;
    }));

    $('#hc-picker-label').textContent = `Card for slot ${this.selected}`;
    const pick = $('#hc-picker');
    pick.replaceChildren(...this.cardIds.filter(id => !this.hiddenCards.has(id) || d.slots[this.selected] === id).map(id => {
      const li = el('li'), b = el('button', 'card-opt');
      b.type = 'button';
      const over = overLimits(d.slots, this.selected, id, this.channels), on = d.slots[this.selected] === id;
      b.setAttribute('aria-pressed', String(on));
      if (over.length) b.setAttribute('aria-disabled', 'true');
      b.append(el('span', 'nm', this.name(id)), id === 'blank-panel' ? el('span', 'use', 'empty slot') : cardUseMark(id, this.channels));
      if (over.length) b.append(el('span', 'why', overText(over)));
      b.addEventListener('click', () => this._pick(id, b));
      li.append(b);
      const more = on && this.cardDetails(id);         // the chosen card opens in its place in the list
      if (more) li.append(more);
      return li;
    }));
  }

  async refreshSaved() {
    const kind = await this.adapter.storageKind();
    if (!this.whereHint) $('#lbl-hc-save').append(this.whereHint = hintButton('Save or use it'));
    this.whereHint.tell(kind === 'shared' ? 'Saved here for everyone who can open this page.' : 'Saved in this browser only.');
    this.saved = await this.adapter.listConfigurations();
    const after = () => { this.refreshSaved(); this.onSaved(); };       // the rack's product list follows
    renderSavedList($('#hc-saved'), this.saved, { what: 'HIL Connect', shared: kind === 'shared', openLabel: 'Load',
      note: (c) => {             // its configuration code, for talking to Typhoon's hardware team
        const { code } = hcCode(this.lib, Object.fromEntries(SLOTS.map((s) => [s, this._clean(c.slots[s])])));
        return code && codeLine(code);
      },
      open: (n) => { const c = this.saved.find(x => x.name === n); if (c) this.apply(savedDraft(c)); },
      rename: async (a, b) => {
        const r = await this.adapter.renameConfiguration(a, b);
        if (r.ok && this.draft?.label === a) {          // the open one: its title and name field follow
          if ($('#hc-name').value.trim() === a) $('#hc-name').value = b.trim();
          this.draft.label = b.trim();
          this._render();
        }
        return r;
      }, remove: (n) => this.adapter.deleteConfiguration(n), done: after });
    return this.saved;
  }

  async save(name) {
    const msg = $('#hc-save-msg');
    name = name.trim();
    if (!name) { msg.textContent = 'Give the configuration a name first.'; return; }
    const exists = this.saved.some(c => c.name.toLowerCase() === name.toLowerCase());
    const d = this.draft;
    const r = await this.adapter.saveConfiguration(name, {
      format: 'hil-visualizer/hilconnect', version: 1,
      slots: { ...d.slots }, frontText: d.frontText, basedOn: d.base ?? null,
    });
    if (!r.ok) { msg.textContent = r.reason; return; }
    this.draft.label = name; this.draft.changed = false;
    msg.textContent = exists ? `Replaced “${name}”.` : `Saved “${name}”.`;
    this._render();
    await this.refreshSaved();
    this.onSaved(name);                               // the rack's product list offers it straight away
  }

  _wire() {
    for (const b of document.querySelectorAll('#hc-presets button')) {
      b.addEventListener('click', () => this.apply({ ...this.presetDraft(b.dataset.preset), label: null }));
    }
    $('#hc-save').addEventListener('submit', (e) => { e.preventDefault(); this.save($('#hc-name').value); });
    // a typed name shows in the title at once. The lists are not drawn again: that would swallow a click on them
    $('#hc-name').addEventListener('input', () => { $('#hc-title').textContent = this.title(); });
    $('#hc-add').addEventListener('click', () => (this.rackItem ? this.onUseInRack : this.onAddToRack)(this._named()));
  }
}

/** Saved document -> draft. */
export function savedDraft(c) {
  return { slots: { ...c.slots }, frontText: typeof c.frontText === 'string' ? c.frontText.slice(0, 60) : '', base: c.basedOn ?? null, label: c.name };
}
