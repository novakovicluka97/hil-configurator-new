// Left info panel (desktop only): pictures rendered from the 3D models and the
// key specifications of the selected unit, HIL Connect or card. Values come
// from packed/specs.json (academic brochure, sources noted there), the card
// description files, the HIL compatible data and the catalogue. Anything the
// sources don't state reads "info missing at this milestone": nothing is guessed.
import { renderThumbs } from './renders.js';
import { cardUse, countChannels, TYPES } from './channels.js';
import { deviceName, itemName, itemUnits } from './rackmodel.js';
import { HC_FRONT_TEXT_NODE } from './layout.js';

const MISSING = 'info missing at this milestone';
// the specs file's source shorthand, spelled out for the reader
const SOURCES = { B: 'Typhoon HIL for Academia brochure 2026/27', S: 'HIL506+ Hardware Short', M: 'Typhoon HIL price list (academic device name)' };
const sourceText = (s) => s.replace(/(^|[\s;(])([BSM]):\s*/g, (_, pre, k) => `${pre}${SOURCES[k]}: `);
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export class InfoPanel {
  constructor({ lib, specs, mode = () => ({}), getItem = () => null, priceFor = () => null }) {
    Object.assign(this, { lib, specs, mode, getItem, priceFor });
    this._price = null;      // price line shown under the title (configurator)
    this.root = $('#info-body');
    this.token = 0;
  }

  // ---------- entry points ----------

  /** Nothing selected. */
  empty(text = 'Select a unit in the view or in the rack list to see its pictures and key specifications.') {
    this.token++;
    this.root.replaceChildren(el('p', 'info-hint', text));
  }

  /** A rack item (cfg item + its layout item). */
  item(it, li) {
    if (!it || !li) return this.empty();
    this._price = this.priceFor(it, li);
    const lib = this.lib, p = lib.product(it.product);
    const sys = it.system ? lib.details.systems[it.system] : null;
    if (sys) return this._page(sys.name, 'Negotiated HIL compatible, built on a Universal HIL Connect', li.parts, `sys:${it.system}`, this._system(sys, li));
    if (p?.model === 'HILConnect_chassis') return this._page(itemName(lib, it), 'HIL Connect · 6U · one IO row of a HIL device', li.parts, `hc:${Object.values(li.cards).join(',')}`, this._hilConnect(li.cards));
    const dn = deviceName(lib, it);
    if (dn) {
      const parts = it.carries ? li.parts.filter(q => q.model !== p.model) : li.parts;
      return this._page(dn + (it.carries ? ' on a rack shelf' : ''), it.carries ? 'HIL device · desk device on a 1U shelf' : (itemUnits(lib, it) ? `HIL device · ${itemUnits(lib, it)}U rack device` : 'HIL device · on the desk'), parts, `dev:${dn}`, this._device(dn, it.carries ?? it.product, it.hilcore));
    }
    const units = itemUnits(lib, it);
    if (p?.kind === 'hil-compatible') return this._page(p.name, `HIL compatible · ${units}U`, li.parts, `cmp:${it.product}`, this._compatible(it.product));
    return this._page(p?.name ?? it.product, li.generic ? `Third-party unit · ${units}U · drawn as a generic box` : `${units}U`, li.parts, `p:${it.product}`, this._thirdParty(it.product, !!li.generic));
  }

  /** HIL Connect mode: the draft as a whole, and the selected slot's card below. */
  hilConnect(slots, slot, title, priceText = null) {
    this._price = priceText ? el('p', 'price-line', priceText) : null;
    const d = this.lib.desc('HILConnect_chassis');
    const foot = d.dimensions_mm.foot_height ?? 0;
    const parts = [{ model: 'HILConnect_chassis', pos: [0, 0, foot], hide: [HC_FRONT_TEXT_NODE] },
      ...Object.entries(slots).map(([s, id]) => { const a = d.slots.anchors[s]; return { model: id, pos: [a.x, a.y, foot + a.z], hide: [] }; })];
    const body = this._hilConnect(slots);
    const card = slots[slot];
    if (card) {
      body.push(el('h3', 'info-sub', `Slot ${slot}: ${this._cardName(card)}`));
      body.push(...this._card(card));
    }
    return this._page(title, 'HIL Connect · seen from behind in the configurator', parts, `hc:${Object.values(slots).join(',')}`, body, slot && card !== 'blank-panel' ? { model: card, key: `card:${card}` } : null);
  }

  /** Desk mode: a placed board or controller ({id, title, kind, rows, desc, notes, actions, hide}). */
  deskPart(d, priceText = null) {
    this._price = priceText ? el('p', 'price-line', priceText) : null;
    const acts = el('div', 'info-actions');
    for (const a of d.actions) { const b = el('button', 'btn small', a.label); b.type = 'button'; b.addEventListener('click', a.run); acts.append(b); }
    const body = [acts, ...(d.desc ? [el('p', 'info-desc', d.desc)] : []), el('h3', 'info-sub', 'Key data'),
      ...this._rows(d.rows.filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)), 'Model description file and compatibility.json')];
    if (d.notes.length) { body.push(el('h3', 'info-sub', 'Model notes')); for (const n of d.notes) body.push(el('p', 'info-note', n)); }
    return this._page(d.title, d.kind, [{ model: d.id, pos: [0, 0, 0], hide: d.hide }], `desk:${d.id}:${d.hide.join(',')}`, body);
  }

  // ---------- page ----------

  _page(title, kind, parts, key, body, extraPic = null) {
    const t = ++this.token;
    // carousel: angled, front, back; each new unit starts at the angled view
    const VIEWS = [['angled', 'Angled'], ['front', 'Front'], ['back', 'Back']];
    if (key !== this.lastKey) { this.view = 0; this.lastKey = key; }
    const car = el('div', 'carousel');
    car.tabIndex = 0;
    car.setAttribute('role', 'group');
    car.setAttribute('aria-roledescription', 'carousel');
    car.setAttribute('aria-label', `Pictures of ${title}`);
    const fig = el('figure', 'info-pic big');
    const cap = el('figcaption', '');
    fig.append(el('div', 'ph', 'Rendering…'), cap);
    const prev = el('button', 'btn small car-btn', '◀'), next = el('button', 'btn small car-btn', '▶');
    prev.type = next.type = 'button';
    prev.setAttribute('aria-label', 'Previous view'); next.setAttribute('aria-label', 'Next view');
    const pos = el('span', 'car-pos');
    pos.setAttribute('aria-live', 'polite');
    const nav = el('div', 'car-nav');
    nav.append(prev, pos, next);
    car.append(fig, nav);
    let urls = null;
    const show = () => {
      const [k, label] = VIEWS[this.view];
      cap.textContent = label;
      pos.textContent = `${label} · ${this.view + 1} of ${VIEWS.length}`;
      if (!urls) return;
      const url = urls[k];
      fig.firstChild.replaceWith(url ? Object.assign(new Image(), { src: url, alt: `${title}, ${label.toLowerCase()} view` }) : el('div', 'ph', 'No picture'));
    };
    const step = (d) => { this.view = (this.view + d + VIEWS.length) % VIEWS.length; show(); };
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    car.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
    });
    show();
    const parts2 = [car];
    let extra = null;
    if (extraPic) {
      extra = el('figure', 'info-pic card');
      extra.append(el('div', 'ph', 'Rendering…'), el('figcaption', '', 'Selected card'));
      parts2.push(extra);
    }
    this.root.replaceChildren(el('h2', 'info-title', title), el('p', 'info-kind', kind), ...(this._price ? [this._price] : []), ...parts2, ...body);
    this._price = null;
    renderThumbs(this.lib, parts, key).then(r => { if (t !== this.token) return; urls = r ?? {}; show(); });
    if (extra) renderThumbs(this.lib, [{ model: extraPic.model, pos: [0, 0, 0], hide: [] }], extraPic.key).then(r => {
      if (t !== this.token) return;
      extra.firstChild.replaceWith(r?.angled ? Object.assign(new Image(), { src: r.angled, alt: 'Selected card' }) : el('div', 'ph', 'No picture'));
    });
  }

  // ---------- content ----------

  _rows(pairs, source) {
    const d = el('dl', 'info-specs');
    for (const [k, v, note] of pairs) {
      d.append(el('dt', '', k));
      const dd = el('dd');
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) dd.append(el('span', 'missing', MISSING));
      else if (v instanceof Node) dd.append(v);
      else dd.textContent = Array.isArray(v) ? v.join(', ') : v;
      if (note) dd.append(el('span', 'tier', note));
      d.append(dd);
    }
    const out = [d];
    if (source) out.push(el('p', 'info-source', `Source: ${sourceText(source)}`));
    return out;
  }

  _device(name, productId, chosenTier) {
    const s = this.specs.devices[name];
    const desc = this.lib.details.products[productId]?.description;
    const out = [el('h3', 'info-sub', 'Key specifications')];
    if (!s) return [...out, el('p', 'missing', `Specifications: ${MISSING}.`), ...(desc ? [el('p', 'info-desc', desc)] : [])];
    out.push(...this._rows([
      ['Typical use', s.use], ['Time step', s.time_step], ['Analog I/O', s.analog_io], ['Digital I/O', s.digital_io],
      ['Model capacity', s.converter_models], this._tierRow(s, chosenTier),
      ['Communication', s.communication], ['Time sync', s.time_sync], ['Paralleling', s.paralleling], ['Also', s.extras],
    ], s.source));
    const m = this.mode();
    if (!m.priced || m.academic) out.push(el('p', 'info-note', this.specs.academic_tier_note));
    else out.push(el('p', 'info-note', 'Commercial: the device price includes HILCore Base. HILCore Pro and Max need consultation with sales.'));
    return out;
  }

  /** HILCore row: the academic package tier, or in commercial pricing Base plus the chosen upgrade. */
  _tierRow(s, chosen) {
    const m = this.mode();
    if (m.priced && !m.academic) {
      const up = chosen && chosen !== 'base' ? `HILCore ${chosen === 'max' ? 'Max' : 'Pro'} chosen: on request` : `Pro${s.hilcore_academic === 'HILCore Max' ? ' and Max' : ''} on request`;
      return ['HILCore', 'HILCore Base, included', up];
    }
    return ['HILCore', s.hilcore_academic ?? null, s.hilcore_academic ? 'academic package tier' : null];
  }

  _cardName(id) {
    if (id === 'blank-panel') return 'Blank panel';
    for (const [, p] of this.lib.products) if (p.card_id === id) return p.name;
    return this.lib.desc(id)?.name ?? id;
  }

  _hilConnect(slots) {
    const lib = this.lib, ch = lib.channels;
    const conf = lib.hc.configurations.find(c => Object.keys(c.slots).every(s => c.slots[s] === slots[s]));
    const out = [el('h3', 'info-sub', conf ? `Ready-made configuration: ${conf.name}` : 'Custom configuration')];
    const counts = {};
    for (const id of Object.values(slots)) if (id !== 'blank-panel') counts[id] = (counts[id] ?? 0) + 1;
    const list = el('ul', 'info-cards');
    for (const [id, n] of Object.entries(counts)) {
      const d = lib.desc(id), li = el('li');
      li.append(el('span', 'n', `${n} ×`), el('span', 'nm', this._cardName(id)), el('span', 'use', `${d?.io_type ?? ''}${d?.channels ? `, ${d.channels} ch` : ''}`));
      list.append(li);
    }
    const blanks = Object.values(slots).filter(x => x === 'blank-panel').length;
    if (blanks) list.append(Object.assign(el('li'), { textContent: `${blanks} empty slot${blanks > 1 ? 's' : ''} (blank panel)` }));
    out.push(list);
    const used = countChannels(slots, ch);
    const budget = el('p', 'info-budget', `HIL channels used: ${TYPES.map(t => `${t} ${used[t]}/${ch.limits[t]}`).join(' · ')}`);
    out.push(budget, el('p', 'info-note', 'One HIL Connect uses one IO row of a HIL device. Cards that use no HIL channels (CAN- or Ethernet-controlled) don\'t count.'));
    return out;
  }

  _card(id) {
    const d = this.lib.desc(id);
    if (!d || id === 'blank-panel') return [el('p', 'info-desc', 'An empty slot, closed with a blank panel.')];
    let product = null;
    for (const [pid, p] of this.lib.products) if (p.card_id === id) product = pid;
    const desc = this.lib.details.products[product]?.description;
    return [...(desc ? [el('p', 'info-desc', desc)] : []), ...this._rows([
      ['IO type', d.io_type], ['Channels', d.channels], ['HIL channels', cardUse(id, this.lib.channels)],
      ['Connectors', [...new Set((d.connectors ?? []).map(c => c.type.replace(/\s*\(.*\)$/, '')))]], ['Part numbers', d.part_numbers],
    ], 'HIL Connect card pages (cards.json)')];
  }

  _compatible(productId) {
    const c = this.lib.details.compatibles[productId], desc = this.lib.details.products[productId]?.description;
    const link = c?.web_page ? Object.assign(el('a', '', c.web_page.replace(/^https?:\/\//, '').replace(/\/$/, '')), { href: c.web_page, target: '_blank', rel: 'noopener' }) : null;
    return [...(desc ? [el('p', 'info-desc', desc)] : []), el('h3', 'info-sub', 'HIL compatible'), ...this._rows([
      ['Manufacturer', c?.manufacturer], ['Applications', c?.applications], ['Works with', c?.hil_devices], ['IO', c?.io_requirements],
      ['Requirements', c?.additional_requirements], ['Web page', link],
    ], 'HIL Compatible dashboard and catalogue')];
  }

  _system(s, li) {
    return [el('p', 'info-desc', `Built from a HIL Connect in the Universal configuration and the ${s.manufacturer} controller. Priced on request.`),
      ...this._rows([['Manufacturer', s.manufacturer], ['Applications', s.applications], ['Works with', s.hil_devices], ['Requirements', s.additional_requirements],
        ['Made of', ['HIL Connect, Universal configuration', s.controller ? this.lib.product(s.controller)?.name : `${s.manufacturer} controller`]]], 'HIL Compatible dashboard'),
      ...this._hilConnect(li.cards)];
  }

  _thirdParty(productId, generic) {
    const desc = this.lib.details.products[productId]?.description;
    return [...(desc ? [el('p', 'info-desc', desc)] : []), el('h3', 'info-sub', 'Key specifications'),
      el('p', 'missing', `Specifications: ${MISSING}.`), ...(generic ? [el('p', 'info-note', 'No 3D model yet: shown as a generic rack box of its height.')] : [])];
  }
}
