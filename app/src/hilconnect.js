// HIL Connect configurator: one chassis seen from behind, a card per slot.
// One component, used on its own (HIL Connect mode) and from the rack (a
// selected HIL Connect). It owns its 3D group and the #hc-panel controls;
// main.js decides when it is shown and what happens on "Use in rack".
//
// Draft = { slots: {A..H: card id}, frontText, base: ready-made id or null,
//           label: saved name or null, changed: bool }
import * as THREE from 'three';
import { toGLB, highlightBox } from './assembly.js';
import { textPlane, drawFrontText, drawLabel } from './textures.js';
import { SLOTS, TYPES, countChannels, cardUse, checkCard } from './channels.js';
import { HC_FRONT_TEXT_NODE } from './layout.js';
import { renderSavedList } from './savedlist.js';
import { hcCode, codeLine } from './hccode.js';
import { redraw } from './redraw.js';

export const HC_VIEW = {
  position: new THREE.Vector3(0.48, 0.62, -1.2),
  target: new THREE.Vector3(0, 0.14, -0.2),
  snapTarget: () => new THREE.Vector3(0, 0.14, -0.16),
  snapDist: (view) => view === 'top' ? 1.25 : 1.1,
};
const CHASSIS = 'HILConnect_chassis';
const SLIDE_MS = 380;
const NO_MODEL_YET = new Set(['hil-connect-chassis', 'hil-connect-custom', 'hil-connect-universal-configuration-with-8-modules']);

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ease = (k) => k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;

export class HilConnectMode {
  /**
   * @param {{viewer, lib, adapter, channels}} o  channels: packed/hilconnect-channels.json
   * Callbacks: onUseInRack(draft), onBack()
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
    this.rackItem = null;            // {index, units} when opened from the rack
    this.saved = [];
    this.onUseInRack = () => {};
    this.onAddToRack = () => {};
    this.onSaved = () => {};
    this.onBack = () => {};
    this._tick = (now) => this._animate(now);

    // card ids with a model, their names; catalogue cards without a model yet
    const byCard = new Map();
    for (const p of lib.products.values()) if (p.card_id) byCard.set(p.card_id, p.name);
    this.cardIds = [...lib.entries.values()].filter(e => e.kind === 'card').map(e => e.id);
    this.names = new Map(this.cardIds.map(id => [id, id === 'blank-panel' ? 'Blank panel' : byCard.get(id) ?? lib.entries.get(id).name]));
    this.cardIds.sort((a, b) => a === 'blank-panel' ? -1 : b === 'blank-panel' ? 1 : this.names.get(a).localeCompare(this.names.get(b)));
    this.noModel = [...lib.products.values()].filter(p => p.kind === 'hil-connect' && !p.card_id && !p.hidden && !NO_MODEL_YET.has(p.id)).map(p => p.name);
    // cards an admin has hidden: left out of the picker (a slot that already holds one keeps it)
    this.hiddenCards = new Set([...lib.products.values()].filter(p => p.hidden && p.card_id).map(p => p.card_id));
    this.presets = lib.hc.configurations;
    this._wire();
  }

  name(id) { return this.names.get(id) ?? id; }

  /** Build the chassis once (cards come and go). */
  async _build() {
    if (this.chassis) return;
    const [t] = await Promise.all([this.lib.template(CHASSIS), this.lib.loadDesc(CHASSIS),
      ...this.cardIds.map(id => this.lib.template(id))]);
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
  }

  setTheme(t) {
    this.theme = t;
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
    $('#hc-front').value = this.draft.frontText;
    this._redrawFront();
    this.select('A');
    $('#hc-panel').hidden = false;
    $('#hc-rackbar').hidden = !rackItem;
    $('#hc-addbar').hidden = !!rackItem;              // on its own: put it into the rack as a new unit
    if (rackItem) $('#hc-rackwhere').textContent = `Editing the HIL Connect at U${rackItem.unit}–U${rackItem.unit + rackItem.units - 1} of the rack.`;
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

  /** Put card `id` in slot `s`; with `animate` the old card slides out and the new one in. */
  _setCard(s, id, animate) {
    const cur = this.cards[s];
    if (cur?.id === id) return;
    const travel = (this.desc.slots.travel_mm ?? 240) / 1000;
    const axis = toGLB(this.desc.slots.slide_axis.map(v => v * 1000)).normalize();   // out of the back
    const home = this._anchor(s);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = performance.now();
    if (cur?.obj) {
      if (animate && !reduce) this.anims.push({ obj: cur.obj, from: 0, to: 1, start: now, home, axis, travel, remove: true });
      else cur.obj.removeFromParent();
      redraw();
    }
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
        this.anims.push({ obj, from: 1, to: 0, start: now + (cur ? SLIDE_MS * 0.6 : 0), home, axis, travel });
      }
      this._pickables();
      redraw();
    });
    this.cards[s] = { id, obj: null };
  }

  /** One step of the sliding cards. -> true while a card still moves (the view keeps drawing meanwhile). */
  _animate(now) {
    if (!this.anims.length) return false;
    this.anims = this.anims.filter(a => {
      const k = Math.min(1, Math.max(0, (now - a.start) / SLIDE_MS));
      const off = a.from + (a.to - a.from) * ease(k);
      a.obj.position.copy(a.home).addScaledVector(a.axis, off * a.travel);
      if (k < 1) return true;
      if (a.remove) a.obj.removeFromParent();
      return false;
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
    this._setCard(s, id, true);
    this._render();
    return true;
  }

  /** Replace the whole draft (ready-made or saved); changed slots slide. */
  apply(draft) {
    const slots = {};
    for (const s of SLOTS) slots[s] = this._clean(draft.slots?.[s]);
    this.draft = { ...this.draft, ...draft, slots, changed: false };
    SLOTS.forEach((s, i) => setTimeout(() => this._setCard(s, slots[s], true), i * 70));
    $('#hc-front').value = this.draft.frontText;
    this._redrawFront();
    $('#hc-msg').hidden = true;
    this._render();
  }

  /** Name used in the rack and the panel: "Universal", "Universal, changed", a saved name, "custom". */
  title() {
    const d = this.draft, base = this.presets.find(p => p.id === d.base)?.name;
    if (d.label) return d.changed ? `${d.label}, changed` : d.label;
    if (base) return d.changed ? `${base}, changed` : base;
    return 'custom';
  }

  // ---------- panel ----------

  _render() {
    const d = this.draft, used = countChannels(d.slots, this.channels), lim = this.channels.limits;
    this.onRender?.(d, this.selected);
    $('#hc-title').textContent = `HIL Connect, ${this.title()}`;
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
      b.append(el('span', 's', s), el('span', 'nm', this.name(d.slots[s])), el('span', 'use', d.slots[s] === 'blank-panel' ? '' : cardUse(d.slots[s], this.channels)));
      b.addEventListener('click', () => this.select(s));
      li.append(b);
      return li;
    }));

    $('#hc-picker-label').textContent = `Card for slot ${this.selected}`;
    const pick = $('#hc-picker');
    pick.replaceChildren(...this.cardIds.filter(id => !this.hiddenCards.has(id) || d.slots[this.selected] === id).map(id => {
      const li = el('li'), b = el('button', 'card-opt');
      b.type = 'button';
      const why = checkCard(d.slots, this.selected, id, this.name(id), this.channels);
      b.setAttribute('aria-pressed', String(d.slots[this.selected] === id));
      if (why) b.setAttribute('aria-disabled', 'true');
      b.append(el('span', 'nm', this.name(id)), el('span', 'use', id === 'blank-panel' ? 'empty slot' : cardUse(id, this.channels)));
      if (why) b.append(el('span', 'why', 'over the backplane limit'));
      b.addEventListener('click', () => this.choose(id));
      li.append(b);
      return li;
    }), ...this.noModel.map(n => {
      const li = el('li'), b = el('button', 'card-opt');
      b.type = 'button'; b.setAttribute('aria-disabled', 'true');
      b.append(el('span', 'nm', n), el('span', 'why', 'no 3D model yet'));
      b.addEventListener('click', () => { const m = $('#hc-msg'); m.textContent = `${n} can't be placed yet: it has no 3D model.`; m.hidden = false; });
      li.append(b);
      return li;
    }));
  }

  async refreshSaved() {
    const kind = await this.adapter.storageKind();
    $('#hc-where').textContent = kind === 'shared'
      ? 'Saved here for everyone who can open this page.'
      : 'Saved in this browser only (shared storage is not available here).';
    this.saved = await this.adapter.listConfigurations();
    const after = () => { this.refreshSaved(); this.onSaved(); };       // the rack's product list follows
    renderSavedList($('#hc-saved'), this.saved, { what: 'HIL Connect', shared: kind === 'shared', openLabel: 'Load',
      note: (c) => {             // its configuration code, for talking to Typhoon's hardware team
        const { code } = hcCode(this.lib, Object.fromEntries(SLOTS.map((s) => [s, this._clean(c.slots[s])])));
        return code && codeLine(code);
      },
      open: (n) => { const c = this.saved.find(x => x.name === n); if (c) this.apply(savedDraft(c)); },
      rename: (a, b) => this.adapter.renameConfiguration(a, b), remove: (n) => this.adapter.deleteConfiguration(n), done: after });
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
    $('#hc-front').addEventListener('input', (e) => { this.draft.frontText = e.target.value; this.draft.changed = true; this._redrawFront(); this._render(); });
    $('#hc-save').addEventListener('submit', (e) => { e.preventDefault(); this.save($('#hc-name').value); });
    $('#hc-use').addEventListener('click', () => this.onUseInRack({ ...this.draft, slots: { ...this.draft.slots }, title: this.title() }));
    $('#hc-back').addEventListener('click', () => this.onBack());
    $('#hc-add').addEventListener('click', () => {
      // a name of the user's own makes it a custom HIL Connect with that name in the rack
      const own = $('#hc-label').value.trim();
      this.onAddToRack({ ...this.draft, slots: { ...this.draft.slots }, ...(own ? { title: own, label: null, changed: true } : { title: this.title() }) });
      $('#hc-label').value = '';
    });
    $('#hc-return').addEventListener('click', () => this.onBack());
  }
}

/** Saved document -> draft. */
export function savedDraft(c) {
  return { slots: { ...c.slots }, frontText: typeof c.frontText === 'string' ? c.frontText.slice(0, 60) : '', base: c.basedOn ?? null, label: c.name };
}
