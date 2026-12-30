// The right-hand panel of desk mode: the HIL devices, and the 2D view of the stack, seen from the side. One row is one device, the
// top one first; to its right the board that plugs into it, then what stands on the board or beside the stack. desk.js owns the setup
// and the 3D view; here are only the clicks and what they look like. Rules: deskmodel.js.
//
// The place comes first: a + on an empty place opens a short list with what fits there, and a click on a line of it puts that part there.
// So nothing ever lands in the wrong place, and no board throws another one out unless the visitor chose "Change" on it.
// A part stays in the list when it is used: it can be there as often as there is room.
// Moving: drag a block with the mouse, "Move" on a selected one, the arrow keys, the buttons in the 3D view.
import * as M from './deskmodel.js';
import { chainLimit } from './fits.js';
import { hintButton } from './hint.js';
import { thumbUrl } from './thumbs.js';
import { fillTop } from './selcard.js';
import { describeOnDesk } from './details.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
const HINT = 'The stack from the side. Click a + to see what fits there.\nDrag a board to another device to move it.\nWith two boards on one HIL device the app picks the IO row for each. When both are too tall, one stands on the table with an IO cable.';
const RING = 'Paralleling cables join the devices, so they work as one. From three devices on, one more cable closes the ring.';

export class DeskPanel {
  constructor(desk) {
    this.desk = desk;
    this.el = $('#desk-panel');
    this.open = null;               // the place whose list is open: { kind: 'board', anchor } or { kind: 'controller', id, seat }
    this._wire();
  }

  // ---------- what a click does ----------

  /** What fits on a place: Map id -> the spot (deskmodel.js) it would take. */
  _fits(place) {
    const { data, cfg } = this.desk, out = new Map(), has = this._has(place);
    if (place.kind === 'board') for (const id of data.boards) { const s = id !== has && M.boardSpots(data, cfg, id).find(x => x.anchor === place.anchor); if (s) out.set(id, s); }
    else for (const id of M.controllersFor(data, M.entryOf(cfg, place.id).board, place.seat)) if (id !== has) out.set(id, place);
    return out;
  }

  /** What stands on a place now: the product, or null. */
  _has(place) {
    const { cfg } = this.desk;
    if (place.kind === 'board') return cfg.boards.find(b => b.anchor === place.anchor)?.board ?? null;
    const e = M.entryOf(cfg, place.id);
    return (place.seat === 'partner' ? e?.partner : e?.seats[place.seat]) ?? null;
  }

  /** Open the list of a place, or close it when it is open already. */
  _openPlace(place) {
    const { desk } = this, again = this.open && JSON.stringify(this.open) === JSON.stringify(place);
    desk.release();
    if (!again) { this.open = place; if (!this._has(place)) { desk.selected = null; desk._showSelection(); } }
    this.render();
    if (!again) $('#desk-pick').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- dragging (mouse or pen; a finger taps) ----------

  _drag(ev, key) {
    if (ev.pointerType === 'touch' || ev.button !== 0) return;
    const { desk } = this, x0 = ev.clientX, y0 = ev.clientY;
    let tag = null;
    const spotAt = (e) => {
      const n = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-spot]');
      if (n) return desk.spots[+n.dataset.spot];
      const p = desk.viewer.renderer.domElement === document.elementFromPoint(e.clientX, e.clientY) ? desk.viewer.pick(e.clientX, e.clientY) : null;
      return p?.desk?.startsWith?.('spot:') ? desk.spots[+p.desk.slice(5)] : null;
    };
    const move = (e) => {
      if (!tag) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
        this.dragged = true;
        if (!desk.pickUp(key, false)) return end();
        document.body.classList.add('dragging');
        tag = document.body.appendChild(el('div', 'drag-tag', desk.name(desk.objs.get(key).id)));
      }
      tag.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
    };
    const end = (e) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      document.body.classList.remove('dragging');
      setTimeout(() => { this.dragged = false; }, 0);          // the click that ends a drag is not a selection
      if (!tag) return;
      const s = e?.type === 'pointerup' ? spotAt(e) : null;
      tag.remove();
      if (s) desk.drop(s, key); else desk.release();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }

  // ---------- panel ----------

  _wire() {
    const { desk } = this;
    for (const id of desk.data.deviceChoices) {
      const b = el('button', '', desk.name(id)); b.dataset.hil = id;
      b.addEventListener('click', () => { if (desk.cfg.devices.some(d => d !== id)) desk.setModel(id); });
      $('#desk-hil').append(b);
    }
    $('#desk-count-minus').addEventListener('click', () => desk.setCount(desk.cfg.devices.length - 1));
    $('#desk-count-plus').addEventListener('click', () => desk.setCount(desk.cfg.devices.length + 1));
    $('#desk-ring').addEventListener('change', (e) => desk.commit({ ...desk.cfg, ring: e.target.checked }));
    $('#desk-ring').closest('.toggles').append(hintButton('Paralleling', RING));
    $('#desk-clear').addEventListener('click', () => {
      if (!desk.cfg.boards.length) return this.render(['Nothing is plugged in yet.', 'ok']);
      desk.selected = null;
      desk.commit({ ...desk.cfg, boards: [] });
      desk.saved.savedAs = null;            // an empty desk is a new one: saving it must not silently replace the saved one
    });
    $('#desk-undo').addEventListener('click', () => desk.undo());
    $('#desk-redo').addEventListener('click', () => desk.redo());
    $('#desk-bar button').addEventListener('click', () => desk.release());
    $('#lbl-desk-map').append(this.hint = hintButton('2D view'));
    addEventListener('keydown', (e) => {
      if (this.el.hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      // capture phase, and stopped here: in desk mode these keys never reach the rack editor
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'Escape') { if (!desk.release() && desk.selected) desk.select(null); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && desk.selected) { stop(); desk.remove(); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if (desk.objs.get(desk.selected)?.kind === 'board') { stop(); desk.step(desk.selected, e.key === 'ArrowUp' ? 1 : -1); } else e.stopImmediatePropagation();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { stop(); desk.undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { stop(); desk.redo(); }
    }, true);
  }

  /** message: [text, 'ok' | 'warn', { label, run }]. Without one, what was said before goes away. */
  render(message = null) {
    const { desk } = this, c = desk.cfg, n = c.devices.length, can = M.canRing(desk.data, c.devices);
    for (const b of document.querySelectorAll('#desk-hil button')) b.setAttribute('aria-pressed', String(c.devices.every(d => d === b.dataset.hil)));
    $('#desk-count').textContent = String(n);
    $('#desk-count-minus').disabled = n <= 1;
    $('#desk-ring').checked = !!c.ring;
    $('#desk-ring').disabled = !can;
    const most = chainLimit(desk.lib, c.devices);
    $('#desk-ring').closest('label').title = can ? '' : n < 2 ? 'It takes two devices or more.' : n > most ? `At most ${most} of these HIL devices can be paralleled.` : 'These HIL devices can\'t be paralleled with each other.';
    $('#desk-undo').disabled = !desk.past.length;
    $('#desk-redo').disabled = !desk.future.length;
    const msg = $('#desk-msg');
    msg.hidden = !message;
    if (message) {
      msg.replaceChildren(el('span', '', message[0]));
      if (message[2]) { const b = el('button', 'btn small', message[2].label); b.addEventListener('click', message[2].run); msg.append(' ', b); }
      msg.className = `note ${message[1] ?? ''}`;
    }
    const held = desk.hold && desk.name(desk.hold.id);
    $('#desk-bar').hidden = !held;
    if (held) $('#desk-bar span').textContent = `Pick a green place for the ${held}.`;
    this.hint.tell(HINT);
    desk.saved?.render();
    $('#desk-map').replaceChildren(...this._map());
    const few = M.fewChannels(desk.data, c);
    $('#desk-few').hidden = !few.length;
    $('#desk-few').replaceChildren(...few.map((t) => el('span', 'how few', t)));
    this._selected();
    this._choices();
  }

  // ---------- the 2D view ----------

  _map() {
    const { desk } = this, { data, cfg } = desk, rows = [];
    for (let i = data.stack.max_devices - 1; i >= 0; i--) {
      const li = el('li', 'dk-row');
      if (i >= cfg.devices.length) {
        const b = el(i === cfg.devices.length ? 'button' : 'span', 'dk free wide', i === cfg.devices.length ? '+ HIL device' : '');
        if (i === cfg.devices.length) b.addEventListener('click', () => desk.setCount(i + 1));
        li.append(b);
        rows.push(li);
        continue;
      }
      li.append(this._device(i), this._front(i));
      rows.push(li);
    }
    return rows;
  }

  _device(i) {
    const { desk } = this, { data, cfg } = desk, id = cfg.devices[i], key = `dev:${i}`, many = cfg.devices.length > 1, box = el('div', 'dk dev'), b = el('button', 'nm', desk.name(id));
    const others = many ? data.deviceChoices.filter(x => x !== id && M.canStack(data, cfg.devices.map((y, k) => (k === i ? x : y))).ok) : [];
    if (others.length) {
      // this device may be another model than the rest: its name is a list
      const s = el('select'); s.setAttribute('aria-label', `Model of the device with ID ${i}`); s.title = 'Change the model of this device';
      for (const x of [id, ...others]) { const o = el('option', '', desk.name(x)); o.value = x; s.append(o); }
      s.value = id;
      s.addEventListener('change', () => desk.setDevice(i, s.value));
      box.append(s);
      b.textContent = ''; b.setAttribute('aria-label', `${desk.name(id)}, ID ${i}`);
    }
    if (many) b.append(el('small', '', `ID ${i}`));
    b.addEventListener('click', () => { desk.release(); desk.select(desk.selected === key ? null : key); });
    if (desk.selected === key) box.classList.add('sel');
    box.append(b);
    return box;
  }

  /** What is in front of one device: a line for each IO row, the upper one first. */
  _front(i) {
    const { desk } = this, { data, cfg } = desk, own = M.rows(data, cfg).filter(r => r.device === i), box = el('div', 'dk-front');
    if (own.length > 1) box.classList.add('two');
    // the app picks the row of each board, so the lines show them where they really are
    const lines = own.map(() => null), rest = [];
    for (const r of own) {
      const at = own.findIndex(x => x.a.name === desk.plan?.wire.get(cfg.boards.find(b => b.anchor === r.anchor)?.id)?.row);
      if (at >= 0 && !lines[at]) lines[at] = r; else rest.push(r);
    }
    for (const r of lines) box.append(this._line(r ?? rest.shift()));
    return box;
  }

  /** One row: its board (through a pass-through board, if there is one) and the controllers. */
  _line(row) {
    const { desk } = this, { data, cfg } = desk, line = el('div', 'dk-line');
    let anchor = row.anchor, e = cfg.boards.find(b => b.anchor === anchor);
    const note = desk.plan?.wire.get(e?.id)?.cabled ? 'IO cable' : null;
    if (e && M.hostAnchor(data, e.board)) {
      line.append(this._block(e.board, e.id, { kind: 'board', anchor }, 'slim', note));
      anchor = `${e.id}>${M.hostAnchor(data, e.board).name}`;
      e = cfg.boards.find(b => b.anchor === anchor);
    }
    const place = { kind: 'board', anchor };
    line.append(e ? this._block(e.board, e.id, place, '', M.rowOf(anchor) ? note : null) : this._free(place, 'Board'));
    if (!e) return line;
    const seats = M.seatsOf(desk.lib, e.board).map((_, k) => ({ kind: 'controller', id: e.id, seat: k }));
    if (!seats.length && M.partnersOf(data, e.board).length) seats.push({ kind: 'controller', id: e.id, seat: 'partner' });
    if (seats.length) {
      const col = el('div', `dk-seats${seats.length > 1 ? ' many' : ''}`);
      for (const s of seats) { const has = this._has(s); col.append(has ? this._block(has, `${s.id}/${s.seat}`, s) : this._free(s, 'Controller')); }
      line.append(col);
    }
    return line;
  }

  _spotIndex(place) { return this.desk.hold ? this.desk.spots.findIndex(s => s.kind === place.kind && (s.kind === 'board' ? s.anchor === place.anchor : s.id === place.id && s.seat === place.seat)) : -1; }

  /** Something that is in use. While another part is in hand it can be a place to swap with. */
  _block(id, key, place, cls = '', note = null) {
    const { desk } = this, b = el('button', `dk part ${cls}`), i = this._spotIndex(place), nm = desk.name(id);
    b.dataset.key = key;
    b.append(el('span', 'nm', nm));
    b.title = nm;
    if (i >= 0) { b.classList.add('ok'); b.dataset.spot = i; b.title = `Trade places with the ${nm}`; b.append(el('small', '', 'trade places')); }
    else if (note) { b.append(el('small', '', note)); b.title = `${nm}. It stands on the table, joined with an IO cable.`; }
    if (desk.selected === key) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => {
      if (this.dragged) return;
      const s = this._spotIndex(place);
      if (s >= 0) return desk.drop(desk.spots[s]);
      desk.release();
      desk.select(desk.selected === key ? null : key);
    });
    b.addEventListener('pointerdown', (ev) => this._drag(ev, key));
    return b;
  }

  /** A free place. */
  _free(place, word) {
    const { desk } = this, i = this._spotIndex(place), open = this.open && JSON.stringify(this.open) === JSON.stringify(place), active = i >= 0 || !desk.hold;
    const b = el(active ? 'button' : 'span', 'dk free', i >= 0 ? 'Here' : desk.hold ? word : `+ ${word}`);
    if (i >= 0) { b.classList.add('ok'); b.dataset.spot = i; }
    if (open) b.setAttribute('aria-expanded', 'true');
    if (active) b.addEventListener('click', () => { const s = this._spotIndex(place); if (s >= 0) desk.drop(desk.spots[s]); else this._openPlace(place); });
    return b;
  }

  /** The selected thing: its name, its details and what can be done to it. Copying and removing: the buttons on it in the 3D view. */
  _selected() {
    const { desk } = this, { data, cfg } = desk, box = $('#desk-sel'), key = desk.selected, dev = key?.startsWith('dev:') ? +key.slice(4) : null, o = dev == null && desk.objs.get(key);
    box.hidden = !!desk.hold || !(o || (dev != null && cfg.devices[dev]));
    if (box.hidden) return;
    const act = $('#desk-sel-actions'), btn = (text, run) => { const b = el('button', 'btn small', text); b.addEventListener('click', run); act.append(b); };
    act.replaceChildren();
    if (o) {
      const place = o.kind === 'board' ? { kind: 'board', anchor: M.entryOf(desk.cfg, key)?.anchor } : { kind: 'controller', ...o.where };
      if (desk.spotsOf(key).length) btn('Move', () => desk.pickUp(key));
      if (this._fits(place).size) btn('Change', () => this._openPlace(place));
    }
    act.hidden = !act.children.length;
    const id = o ? o.id : cfg.devices[dev];
    const where = !o ? (cfg.devices.length > 1 ? `ID ${dev}` : 'On the desk') : o.kind === 'board' ? `On ${M.whereText(data, cfg, M.entryOf(cfg, key)?.anchor)}`
      : o.where.seat === 'partner' ? 'Beside the stack' : `On the ${desk.name(M.entryOf(cfg, o.where.id)?.board)}`;
    fillTop(box.querySelector('.sel-top'), desk.name(id), where, describeOnDesk(data, cfg, id, dev));
  }

  // ---------- the list of a place ----------

  _choices() {
    const { desk } = this, box = $('#desk-pick'), place = this.open;
    box.hidden = !place;
    if (!place) return;
    const fits = this._fits(place), has = this._has(place), head = el('div', 'head'), close = el('button', 'btn small icon', '✕');
    close.setAttribute('aria-label', 'Close this list');
    close.addEventListener('click', () => desk.release());
    head.append(el('div', 'label', has ? `Instead of the ${desk.name(has)}` : place.kind === 'board' ? `Boards for ${M.whereText(desk.data, desk.cfg, place.anchor)}` : `For the ${desk.name(M.entryOf(desk.cfg, place.id).board)}`), close);
    const ul = el('ul', 'prod-list');
    for (const [id, spot] of fits) {
      const li = el('li'), line = el('div', 'prod-row'), b = el('button', 'prod'), pic = thumbUrl(id) ?? thumbUrl(desk.lib.product(id)?.model ?? id), img = el(pic ? 'img' : 'span', `thumb${pic ? '' : ' none'}`);
      if (pic) { img.src = pic; img.alt = ''; img.loading = 'lazy'; img.width = 60; img.height = 40; img.draggable = false; }
      b.append(img, el('span', 'nm', desk.name(id)));
      b.dataset.id = id;
      b.addEventListener('click', () => desk.place(id, spot));
      line.append(b); li.append(line); ul.append(li);
    }
    const not = place.kind === 'board' ? desk.data.boards.filter(id => !fits.has(id) && id !== has) : [];
    box.replaceChildren(head, ul, ...(not.length ? [el('p', 'hint', `Not for this place: ${not.map(id => desk.name(id)).join(', ')}.`)] : []));
  }
}
