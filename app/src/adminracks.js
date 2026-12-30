// The "Ready-made racks" tab of the admin panel: the racks in the dropdown on the visitor page, and which one the page opens with.
// A rack is edited in the configurator itself. It is shown here in a frame of its own (see EDITING in main.js), and this file loads
// the rack into it and saves what the admin made of it. Nothing about this shows on the visitor page.
import { api } from './session.js';
import { readyList, rackSetup } from './readyracks.js';
import { rackRows, resizedDesc, ownSize } from './racks.js';
import { normalize, validate, advice } from './rackmodel.js';
import { layoutRack } from './layout.js';
import { withEdits } from './channels.js';

const FRAME = 'adm-editor';            // main.js looks for this id
const NAME_MAX = 60;                   // the server checks the same (api/admin/racks.php)
const EMPTY = { format: 'hil-visualizer/configuration', version: 2, scene: 'rack', rack: 'rack-37u', items: [], connections: [], parallel: [] };
const COLOURS = { 'hil-device': 'device', 'hil-connect': 'hc', 'hil-compatible': 'compat' };

export class RacksTab {
  /** h, about: the element maker of admin.js, and its short line with a hint. when: its date text. say(text): the line in the page's head. */
  constructor({ lib, adapter, h, about, when, say }) {
    Object.assign(this, { adapter, h, about, when, say });
    // the catalogue as the rack rules want it: with the racks an admin added or resized, and the cards' own numbers
    const entries = new Map(lib.entries);
    rackRows(entries, lib.products);
    this.lib = { ...lib, entries, channels: withEdits(lib.channels, lib.products),
      desc: (id) => { const e = entries.get(id), d = lib.desc(e?.src ?? id); return d && e?.size ? resizedDesc(d, e.size) : d; } };
  }

  async show(body) {
    const h = this.h;
    body.replaceChildren(h('p', { className: 'hint' }, 'Loading racks…'));
    const rows = (await api('admin/racks')).racks;
    this.list = readyList(rows);
    for (const r of this.list) r.setup = await rackSetup(this.adapter, r);
    const name = h('input', { type: 'text', maxLength: NAME_MAX, placeholder: 'Name of a new rack', 'aria-label': 'Name of a new rack' });
    const from = h('select', { 'aria-label': 'Start from' });
    const msg = h('span', { className: 'hint adm-msg', role: 'status' });
    const make = h('button', { type: 'button', className: 'btn primary' }, 'Make a rack');
    make.addEventListener('click', () => {
      const n = name.value.trim();
      if (!n) { msg.textContent = 'Give the rack a name first.'; name.focus(); return; }
      if (this.taken(n)) { msg.textContent = 'There is a rack with this name already.'; name.focus(); return; }
      msg.textContent = '';
      const base = this.list.find((r) => r.id === from.value)?.setup ?? EMPTY;
      this.edit(n, { ...structuredClone(base), testbedName: n }, async (config) => {
        const res = await api('admin/racks', { method: 'POST', body: { action: 'add', name: n, config } });
        this.list.push({ id: res.id, name: n, ownName: null, config, setup: config, hidden: false, start: false, updated_at: res.updated_at, updated_by: res.updated_by });
        name.value = '';
        this.draw();
        return `“${n}” is in the list now.`;
      });
    });
    this.from = from;
    this.box = h('div', { className: 'adm-list adm-racks' });
    this.cards = new Map();
    body.replaceChildren(
      h('div', { className: 'adm-tools' }, name, h('label', { className: 'adm-from' }, h('span', { className: 'hint' }, 'Start from'), from), make, msg),
      this.about('The racks in the dropdown on the configurator page', 'Saved changes go live for everyone on their next page load.'),
      this.box);
    this.draw();
  }

  taken(name, but = null) { return this.list.some((r) => r !== but && r.name.toLowerCase() === name.toLowerCase()); }

  /** Draw the list. `only`: these cards again; the others stay as they are, with what was typed in them. */
  draw(only = null) {
    for (const [r] of this.cards) if (!only || only.includes(r) || !this.list.includes(r)) this.cards.delete(r);
    for (const r of this.list) if (!this.cards.has(r)) this.cards.set(r, this.card(r));
    this.box.replaceChildren(...this.list.map((r) => this.cards.get(r)));
    const was = this.from.value;
    this.from.replaceChildren(new Option('An empty rack', ''), ...this.list.map((r) => new Option(r.name, r.id)));
    this.from.value = this.list.some((r) => r.id === was) ? was : '';
  }

  /** What a visitor would find wrong with this rack today: { layout, notes: [text] }. Products change, and a ready-made rack does not follow. */
  check(r) {
    const lib = this.lib, notes = [];
    let layout = null;
    try {
      const cfg = normalize(r.setup), ids = [...new Set(cfg.items.flatMap((i) => [i.product, i.carries]).filter(Boolean))];
      for (const id of ids) {
        if (!lib.product(id)) notes.push(`One product no longer exists (${id}).`);
        else if (lib.products.get(id)?.hidden) notes.push(`${lib.product(id).name} is hidden from visitors, but it is in this rack.`);
      }
      if (!lib.desc(cfg.rack)?.units) return { layout, notes: [...notes, 'Its rack no longer exists. Visitors get another one.'] };
      layout = layoutRack(cfg, lib);
      notes.push(...layout.omitted.map((o) => `Left out: ${o.name}, ${o.reason}.`), ...validate(lib, cfg).problems, ...advice(lib, cfg).map((a) => a.text));
    } catch (e) { console.warn(`Rack ${r.id}:`, e); notes.push('This rack could not be checked. Open it to see if it is all right.'); }
    return { layout, notes };
  }

  /** A small drawing of the rack from the front, one block per unit. */
  strip(layout) {
    const h = this.h;
    if (!layout) return h('div', { className: 'adm-strip' });
    const n = layout.rack.units, el = h('div', { className: 'adm-strip', role: 'img', 'aria-label': `${layout.items.length} units in a ${n}U rack` });
    el.style.setProperty('--units', n);
    for (const i of layout.items) {
      const b = h('i', { className: COLOURS[this.lib.product(i.carries ?? i.product)?.kind] ?? 'more', title: `U${i.unit}: ${i.name}` });
      b.style.setProperty('--at', i.unit - 1);
      b.style.setProperty('--high', i.top - i.unit + 1);
      el.append(b);
    }
    return el;
  }

  card(r) {
    const h = this.h, { layout, notes } = this.check(r);
    const name = h('input', { type: 'text', value: r.name, maxLength: NAME_MAX });
    const seen = h('input', { type: 'checkbox', checked: !r.hidden, disabled: r.start });
    const msg = h('span', { className: 'hint adm-msg', role: 'status' }, r.updated_by ? `Last edit: ${r.updated_by}, ${this.when(r.updated_at)}` : '');
    const button = (text, run, cls = '') => {
      const b = h('button', { type: 'button', className: `btn small ${cls}` }, text);
      b.addEventListener('click', () => run(b));
      return b;
    };
    /** Send one change. `apply(answer)` keeps it here too. */
    const send = async (b, body, apply, said) => {
      b.disabled = true; msg.textContent = 'Saving…';
      try {
        const res = await api('admin/racks', { method: 'POST', body: { id: r.id, ...body } });
        Object.assign(r, { updated_at: res.updated_at, updated_by: res.updated_by });
        apply(res);
        this.adapter.reloadOverrides();
        this.say(said);
      } catch (e) { msg.textContent = e.message; b.disabled = false; }
    };
    const save = button('Save', (b) => {
      const n = name.value.trim() || r.ownName || '';
      if (!n) { msg.textContent = 'Give the rack a name.'; name.focus(); return; }
      if (this.taken(n, r)) { msg.textContent = 'There is a rack with this name already.'; name.focus(); return; }
      send(b, { name: n === r.ownName ? '' : n, visible: seen.checked }, () => { r.name = n; r.hidden = !seen.checked; this.draw([r]); }, `“${r.name}” was saved.`);
    }, 'primary');
    save.disabled = true;
    const touch = () => { save.disabled = false; msg.textContent = 'Not saved'; };
    name.addEventListener('input', touch);
    seen.addEventListener('change', touch);

    const edit = button('Edit in 3D', () => this.edit(r.name, r.setup, async (config) => {
      const res = await api('admin/racks', { method: 'POST', body: { id: r.id, config } });
      Object.assign(r, { config, setup: config, updated_at: res.updated_at, updated_by: res.updated_by });
      this.draw([r]);
      return `“${r.name}” was saved.`;
    }));
    const first = r.start ? null : button('Show this one first', (b) => {
      if (r.hidden) { msg.textContent = 'Visitors cannot see this rack. Make it visible and save it first.'; return; }
      send(b, { action: 'start' }, () => { const old = this.list.find((x) => x.start); old.start = false; r.start = true; this.draw([old, r]); }, `The page now opens with “${r.name}”.`);
    });
    const back = r.ownName && (r.config || r.name !== r.ownName) ? button('Back to original', (b) => {
      if (b.textContent !== 'Really go back?') { b.textContent = 'Really go back?'; return; }
      send(b, { name: '', config: null }, () => {}, `“${r.ownName}” is as it was at first.`).then(async () => {
        if (b.disabled) { Object.assign(r, { name: r.ownName, config: null }); r.setup = await rackSetup(this.adapter, r); this.draw([r]); }
      });
    }) : null;
    const del = !r.ownName && !r.start ? button('Delete', (b) => {
      if (b.textContent === 'Delete') { b.textContent = 'Really delete?'; return; }
      send(b, { action: 'delete' }, () => { this.list = this.list.filter((x) => x !== r); this.draw([]); }, `“${r.name}” was deleted.`);
    }, 'adm-danger') : null;

    const size = layout ? ownSize(layout.rack.desc) : null;
    return h('div', { className: `adm-row${r.hidden ? ' is-hidden' : ''}`, 'data-rack': r.id },
      this.strip(layout),
      h('div', { className: 'adm-fields' },
        h('div', { className: 'adm-id' }, h('strong', {}, r.name), r.start ? h('span', { className: 'adm-tag adm-first' }, 'the page opens with this one') : null,
          !r.ownName ? h('span', { className: 'adm-tag' }, 'added by an admin') : r.config ? h('span', { className: 'adm-tag' }, 'changed by an admin') : null),
        h('label', { className: 'tf' }, h('span', {}, 'Name in the dropdown'), name),
        layout ? h('p', { className: 'hint' }, `${size.units}U, ${size.width} × ${size.depth} cm. From top to bottom: ${[...layout.items].sort((a, b) => b.unit - a.unit).map((i) => i.name).join(' · ')}`) : null,
        notes.length ? h('ul', { className: 'adm-notes' }, ...notes.map((t) => h('li', {}, t))) : null),
      h('div', { className: 'adm-act' }, h('label', { className: 'adm-check', title: r.start ? 'The page opens with this rack, so visitors always see it.' : '' }, seen, h('span', {}, 'Visible')), save, edit, first, back, del, msg));
  }

  // ---------- the configurator in a frame ----------

  /**
   * Edit `setup` in 3D. `store(config)` saves it, and answers with what to say about it. Without `store` it is only a look: nothing can be saved.
   * `show(app)`: something else to open there instead of a rack; it may answer with what to say.
   */
  edit(name, setup, store, show = null) {
    const h = this.h, before = document.activeElement;
    const msg = h('span', { className: 'adm-studio-msg', role: 'status' }, 'Opening the 3D editor…');
    const save = h('button', { type: 'button', className: 'btn primary', disabled: true }, 'Save rack'), cancel = h('button', { type: 'button', className: 'btn' }, store ? 'Cancel' : 'Close');
    save.hidden = !store;
    const frame = h('iframe', { id: FRAME, title: `3D editor: ${name}`, src: './' });
    const studio = h('div', { className: 'adm-studio', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Edit ${name}` },
      h('div', { className: 'adm-studio-head' }, h('strong', {}, name), msg, cancel, save), frame);
    let app = null, was = '';
    const now = () => { const { name: _n, savedAt: _s, ...config } = app.state.config; return structuredClone(config); };
    const close = () => { clearInterval(timer); studio.remove(); before?.focus?.(); };
    const started = Date.now();
    // The page in the frame is ready when it has put its handle on its window.
    const timer = setInterval(async () => {
      const v = frame.contentWindow?.hilViewer;
      if (!v) { if (Date.now() - started > 60000) { clearInterval(timer); msg.textContent = 'The 3D editor did not open. Cancel and try again.'; } return; }
      clearInterval(timer);
      app = v;
      let said = null;
      if (show) try { said = await show(app); } catch (e) { said = e.message; }
      else { app.editor.load(structuredClone(setup)); was = JSON.stringify(now()); }
      studio.classList.add('is-ready');
      msg.textContent = said ?? (store ? 'Change the rack, then press Save rack.' : 'This is how visitors see it. Nothing is saved here.');
      save.disabled = false;
    }, 100);
    cancel.addEventListener('click', () => {
      if (store && app && JSON.stringify(now()) !== was && cancel.textContent === 'Cancel') { cancel.textContent = 'Throw the changes away?'; return; }
      close();
    });
    save.addEventListener('click', async () => {
      const config = now();
      if (!config.items.length) { msg.textContent = 'The rack is empty. Add at least one product.'; return; }
      save.disabled = true; msg.textContent = 'Saving…';
      try {
        const said = await store(config);
        this.adapter.reloadOverrides();
        close();
        this.say(said);
      } catch (e) { msg.textContent = e.message; save.disabled = false; }
    });
    document.body.append(studio);
    cancel.focus();
  }
}
