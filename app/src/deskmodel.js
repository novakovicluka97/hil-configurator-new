// Desk mode rules: a stack of up to four HIL devices; which interface board goes on
// which device row (plugged in, through a pass-through board, or standing on the
// desk and cabled to the row), which controller seats on which board, which desk
// device (dSPACE) goes with which board, and the plain reason when something doesn't
// fit. Pure data (no three.js, no DOM). Everything comes from the packed files:
//   interfaces/hil_front_row_anchors.json  front rows of each HIL device
//   interfaces/compatibility.json          board_on_hil, controller_on_board: read through fits.js, where an admin's switches count too
//   interfaces/passthrough.json            boards that pass a row through (host_anchor; one per row)
//   interfaces/desk-stack.json             devices offered, stack size, mixing, rows of the HIL506+, cabling
//   desc/<id>.json                         kind, mounting, seat_anchors, ports, desk_pose, bbox_mm
//
// A controller_on_board pair with a seat (a name, or a list of names) seats the controller on
// the board; a pair without a seat makes it the board's desk partner (it stands beside it).
// An anchor is `<device index>:<row anchor name>` (devices counted from the desk up), or
// `<board>><host anchor name>` on a pass-through board.
//
// Desk configuration: { devices: [product id, ...] bottom to top, cluster: bool,
//   boards: [{ board, anchor, mode: 'plug' | 'desk', seats: [controller | null, ...], partner: id | null }] }
// mode 'desk': the board stands on the desk with two flat cables to its row (a plug-in board then
// needs a gender changer set; a board cable-connected by design does not).

import { hilOk, worksWith, controllerOk, parallelOk, seatPairs } from './fits.js';

export const BOARD_KINDS = ['hil-interface-board'];
export const CONTROLLER_KINDS = ['controller'];

const nameOf = (lib, id) => lib.product(id)?.name ?? lib.desc(id)?.name ?? id;
const list = (a) => a.length <= 1 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

/** Everything desk mode needs from the library and the interface files. */
export function deskData(lib, anchors, compat, passthrough = {}, stack = {}) {
  // what an admin has hidden, or moved to another type, is not on the desk
  const offered = (id, kind) => { const p = lib.products?.get(id); return !p || (!p.hidden && p.kind === kind); };
  const kinds = [...lib.entries.values()].filter(e => offered(e.id, e.kind) || ![...BOARD_KINDS, ...CONTROLLER_KINDS].includes(e.kind)).map(e => ({ id: e.id, kind: e.kind }));
  // a board or controller an admin added fits where the model it copies fits
  const copies = [...lib.copies ?? []], same = (id) => [id, ...copies.filter(([, src]) => src === id).map(([c]) => c)];
  const pass = Object.fromEntries(Object.entries(passthrough.boards ?? {}).flatMap(([id, b]) => same(id).map(k => [k, b])));
  const boards = kinds.filter(d => BOARD_KINDS.includes(d.kind)).map(d => d.id);
  const controllers = kinds.filter(d => CONTROLLER_KINDS.includes(d.kind)).map(d => d.id);
  // which controller goes with which board. A pair without a packed seat (an admin allowed it): the controller stands beside the board
  const onBoard = boards.flatMap(b => controllers.flatMap(c => {
    const board = lib.products.get(b) ?? { id: b }, controller = lib.products.get(c) ?? { id: c };
    if (!controllerOk(lib, board, controller)) return [];
    const known = seatPairs(lib, board, controller);
    return known.length ? known.map(p => ({ ...p, board: b, controller: c })) : [{ board: b, controller: c }];
  }));
  const data = { lib, anchors, compat, boards, controllers, onBoard, pass, same, stack: { max_devices: 4, devices: ['hil404', 'hil101'], mix_groups: [], extra_anchors: {}, cabling: {}, ...stack } };
  const usable = (id) => { const m = lib.product(id)?.model; return !!m && lib.entries.has(m) && hilAnchors(data, m).length > 0; };
  const added = [...lib.products?.values() ?? []].filter(p => p.added && p.kind === 'hil-device' && p.device).map(p => p.id);
  data.deviceChoices = [...data.stack.devices, ...added].filter(id => usable(id) && offered(id, 'hil-device'));
  if (!data.deviceChoices.length) data.deviceChoices = data.stack.devices.filter(usable);   // the desk needs at least one
  data.copies = new Map(controllers.map(c => [c, Math.max(1, ...boards.map(b => seatsOf(lib, b).filter(s => accepts(data, s, c, b)).length))]));
  return data;
}

export function seatsOf(lib, board) { return lib.desc(board)?.seat_anchors ?? []; }

const seatMatch = (pairSeat, name) => Array.isArray(pairSeat) ? pairSeat.includes(name) : name === pairSeat || name.startsWith(pairSeat);

function accepts(data, seat, controller, board) {
  const listed = !seat.accepts || seat.accepts.some(c => data.same(c).includes(controller));
  return listed && data.onBoard.some(p => p.controller === controller && p.board === board && p.seat && seatMatch(p.seat, seat.name));
}

export function partnersOf(data, board) { return data.onBoard.filter(p => p.board === board && !p.seat).map(p => p.controller); }

// ---------- devices and rows ----------

export const modelOf = (lib, product) => lib.product(product)?.model ?? product;

/** Front-row anchors of a HIL model (follows "same_as"; the HIL506+ from desk-stack.json), top row first. */
export function hilAnchors(data, model) {
  let d = data.anchors.devices?.[model], n = 0;
  while (d?.same_as && n++ < 4) d = data.anchors.devices[d.same_as];
  const a = d?.anchors ?? data.stack.extra_anchors?.[model] ?? [];
  return [...a].sort((p, q) => q.position_mm[2] - p.position_mm[2]);
}

/** Every row of the stack, top device first, top row first: [{anchor, device, a, model}]. */
export function rows(data, cfg) {
  const out = [];
  for (let i = cfg.devices.length - 1; i >= 0; i--) {
    const model = modelOf(data.lib, cfg.devices[i]);
    for (const a of hilAnchors(data, model)) out.push({ anchor: `${i}:${a.name}`, device: i, a, model });
  }
  return out;
}

/** `<i>:<name>` -> {device, name}, or null for a host anchor. */
export function rowOf(anchor) {
  const m = /^(\d+):(.+)$/.exec(anchor ?? '');
  return m ? { device: +m[1], name: m[2] } : null;
}

/** "ID 2 · HIL606 · upper row" (the device ID is its place in the stack, from the desk up). */
export function rowLabel(data, cfg, anchor) {
  const r = rowOf(anchor);
  if (!r) { const h = hostOf(anchor); return h ? `front of the ${nameOf(data.lib, h.board)}` : anchor; }
  const n = hilAnchors(data, modelOf(data.lib, cfg.devices[r.device])).length;
  const row = n > 1 ? (r.name.includes('upper') ? 'upper row' : r.name.includes('lower') ? 'lower row' : r.name) : 'front row';
  return `${cfg.devices.length > 1 ? `ID ${r.device} · ` : ''}${nameOf(data.lib, cfg.devices[r.device])} · ${row}`;
}

/** Can these two devices stand in one stack? The same one twice, or two that can be paralleled. */
export function mixable(data, a, b) { return a === b || parallelOk(data.lib, a, b); }
/** Can this stack run as one cluster? Every device must connect with every other one. */
export function canCluster(data, devices) { return devices.length > 1 && devices.every((a, i) => devices.every((b, k) => k <= i || parallelOk(data.lib, a, b))); }

/** -> {ok, reason, rack?} for a stack of `devices` (bottom to top). */
export function canStack(data, devices) {
  const { lib } = data;
  if (devices.length < 1) return { ok: false, reason: 'The desk needs at least one HIL device.' };
  if (devices.length > data.stack.max_devices) return { ok: false, reason: data.stack.too_many ?? 'More than four devices belong in a rack', rack: true };
  for (const d of devices) {
    const w = lib.units?.withdrawn?.[d];
    if (w) return { ok: false, reason: `The earlier ${w.name} is no longer sold: today's ${w.replacement_name} replaces it.` };
    if (!data.deviceChoices.includes(d)) return { ok: false, reason: `The ${nameOf(lib, d)} isn't offered on the desk.` };
  }
  for (const a of devices) for (const b of devices) if (!mixable(data, a, b)) return { ok: false, reason: `The ${nameOf(lib, a)} doesn't connect with the ${nameOf(lib, b)}, so they can't share a stack.` };
  return { ok: true };
}

export function emptyDesk(product = 'hil404') { return { devices: [product], cluster: false, boards: [] }; }

/** New stack; boards on rows that are gone (or no longer fit) go back to the parts area. */
export function setDevices(data, cfg, devices) { return normalizeDesk(data, { ...cfg, devices }); }

// ---------- boards ----------

/** The host anchor on the front of a pass-through board, or null. */
export const hostAnchor = (data, board) => data.pass[board]?.pass_through ? data.pass[board].host_anchor : null;
export function hostOf(anchor) { const i = anchor?.indexOf('>') ?? -1; return i < 0 ? null : { board: anchor.slice(0, i), name: anchor.slice(i + 1) }; }
export const placedBoard = (cfg, board) => cfg.boards.find(b => b.board === board) ?? null;

/** Mountings the board's description declares: ['plug'], ['desk'] or both. */
export function declared(lib, board) {
  const m = (lib.desc(board)?.mounting ?? 'plug-in').toLowerCase(), out = [];
  if (m.includes('plug')) out.push('plug');
  if (m.includes('desk')) out.push('desk');
  return out.length ? out : ['plug'];
}
/** How a board can reach a row: a plug-in board also by HIL IO cable (standing on the desk). */
export function mountings(lib, board) { const d = declared(lib, board); return d.includes('plug') && !d.includes('desk') ? ['plug', 'desk'] : d; }
/** A plug-in board on a HIL IO cable needs a DIN41612 gender changer set. */
export const needsGenderChanger = (lib, board) => !declared(lib, board).includes('desk');

/**
 * -> {ok, reason, anchor, mode} for putting `board` on a row. `target`: a row anchor the user chose,
 * else the first free row from the top that fits; when every fitting row is taken, the front of a
 * pass-through board in one of them.
 */
export function canPlug(data, cfg, board, mode = null, target = null) {
  const { lib } = data, bName = nameOf(lib, board);
  if (placedBoard(cfg, board)) return { ok: false, reason: `The ${bName} is already in use.` };
  const row = lib.products.get(board), hils = worksWith(lib, board);
  if (!row || !hils.length) return { ok: false, reason: `The ${bName} doesn't go on any HIL device yet.` };
  const all = rows(data, cfg);
  if (!all.length) return { ok: false, reason: `hil_front_row_anchors.json has no front row for the ${list([...new Set(cfg.devices.map(d => nameOf(lib, d)))])}.` };
  const fitsRow = (r) => { const h = lib.products.get(cfg.devices[r.device]); return !!h && hilOk(lib, row, h); };
  const used = (anchor) => cfg.boards.some(b => b.anchor === anchor);
  const hostFree = (anchor) => {
    const occ = cfg.boards.find(b => b.anchor === anchor);
    if (!occ || hostAnchor(data, board) || !hostAnchor(data, occ.board)) return null;
    const h = `${occ.board}>${hostAnchor(data, occ.board).name}`;
    return used(h) ? null : h;
  };
  const can = mountings(lib, board), m = mode && can.includes(mode) ? mode : can[0];
  const chainText = (anchor) => {
    const occ = cfg.boards.find(b => b.anchor === anchor), front = occ && cfg.boards.find(x => hostOf(x.anchor)?.board === occ.board);
    return front ? `the ${nameOf(lib, occ.board)}, with the ${nameOf(lib, front.board)} plugged into its front` : `the ${nameOf(lib, occ?.board)}`;
  };
  if (target && rowOf(target)) {
    const r = all.find(x => x.anchor === target);
    if (!r) return { ok: false, reason: 'That row is no longer on the desk.' };
    if (!fitsRow(r)) return { ok: false, reason: `The ${bName} doesn't fit the ${nameOf(lib, cfg.devices[r.device])}. It works with the ${list(hils)}.` };
    if (!used(target)) return { ok: true, anchor: target, mode: m };
    const h = hostFree(target);
    if (h) return { ok: true, anchor: h, mode: m };
    if (hostAnchor(data, board) && hostAnchor(data, cfg.boards.find(b => b.anchor === target).board)) return { ok: false, reason: `One ${bName} per row: ${rowLabel(data, cfg, target)} already has one.` };
    return { ok: false, reason: `${rowLabel(data, cfg, target)} is in use by ${chainText(target)}. Remove it first, or pick another row.` };
  }
  const fitting = all.filter(fitsRow);
  if (!fitting.length) return { ok: false, reason: `The ${bName} doesn't fit the ${list([...new Set(cfg.devices.map(d => nameOf(lib, d)))])}. It works with the ${list(hils)}.` };
  const free = fitting.find(r => !used(r.anchor));
  if (free) return { ok: true, anchor: free.anchor, mode: m };
  for (const r of fitting) { const h = hostFree(r.anchor); if (h) return { ok: true, anchor: h, mode: m }; }
  if (hostAnchor(data, board) && cfg.boards.some(b => hostAnchor(data, b.board))) return { ok: false, reason: `One ${bName} per row: every row that fits it is taken, and a ${bName} can't plug into another board.` };
  const last = cfg.boards[cfg.boards.length - 1];
  return { ok: false, reason: `Every row that fits the ${bName} is in use (${fitting.map(r => `${rowLabel(data, cfg, r.anchor)}: ${chainText(r.anchor)}`).join('; ')}). Remove the ${nameOf(lib, last.board)} first, or add a device.` };
}

export function plug(data, cfg, board, mode = null, target = null) {
  const r = canPlug(data, cfg, board, mode, target);
  if (!r.ok) return cfg;
  return { ...cfg, boards: [...cfg.boards, { board, anchor: r.anchor, mode: r.mode, seats: seatsOf(data.lib, board).map(() => null), partner: null }] };
}

/** Plugged <-> on the desk by cable (its controllers stay on it). */
export function setMounting(data, cfg, board, mode) {
  if (!mountings(data.lib, board).includes(mode)) return cfg;
  return { ...cfg, boards: cfg.boards.map(b => b.board === board ? { ...b, mode } : b) };
}

/** -> new cfg without the board; everything on it and every board in its front go back, in one step. */
export function unplug(cfg, board) {
  const gone = new Set([board]);
  for (let grew = true; grew;) {
    grew = false;
    for (const b of cfg.boards) { const h = hostOf(b.anchor); if (h && gone.has(h.board) && !gone.has(b.board)) { gone.add(b.board); grew = true; } }
  }
  return { ...cfg, boards: cfg.boards.filter(b => !gone.has(b.board)) };
}

export const frontOf = (cfg, board) => cfg.boards.filter(b => hostOf(b.anchor)?.board === board);

// ---------- controllers ----------

export function canSeat(data, cfg, controller) {
  const { lib } = data, cName = nameOf(lib, controller);
  const pairs = data.onBoard.filter(p => p.controller === controller);
  if (!cfg.boards.length) {
    const b = [...new Set(pairs.map(p => nameOf(lib, p.board)))];
    return { ok: false, reason: `No interface board is on the desk yet. ${b.length ? `Put the ${list(b)} on first, then add the ${cName}.` : `The ${cName} goes with no board yet.`}` };
  }
  let full = null;
  for (const b of cfg.boards) {
    const seats = seatsOf(lib, b.board);
    const i = seats.findIndex((s, k) => !b.seats[k] && accepts(data, s, controller, b.board));
    if (i >= 0) return { ok: true, board: b.board, seat: i };
    if (partnersOf(data, b.board).includes(controller)) {
      if (!b.partner) return { ok: true, board: b.board, partner: true };
      full = { b, n: 1, what: 'place for a controller beside it' };
    } else if (seats.some(s => accepts(data, s, controller, b.board))) {
      full = { b, n: seats.filter(s => accepts(data, s, controller, b.board)).length, what: `seat for the ${cName}` };
    }
  }
  if (full) {
    const bn = nameOf(lib, full.b.board);
    return { ok: false, reason: full.n > 1 ? `All ${full.n} seats for the ${cName} on the ${bn} are taken. Remove one first.` : `The ${bn} has one ${full.what}, and it is taken. Remove that first.` };
  }
  const boards = cfg.boards.map(b => nameOf(lib, b.board)), where = [...new Set(pairs.map(p => nameOf(lib, p.board)))];
  return { ok: false, reason: where.length ? `The ${cName} doesn't go with the ${list(boards)}. It goes with the ${list(where)}.` : `The ${cName} goes with no interface board yet.` };
}

export function seat(data, cfg, controller) {
  const r = canSeat(data, cfg, controller);
  if (!r.ok) return cfg;
  return { ...cfg, boards: cfg.boards.map(b => b.board !== r.board ? b : r.partner ? { ...b, partner: controller } : { ...b, seats: b.seats.map((c, i) => i === r.seat ? controller : c) }) };
}

export function unseat(cfg, board, seatIndex) {
  return { ...cfg, boards: cfg.boards.map(b => b.board !== board ? b : seatIndex === 'partner' ? { ...b, partner: null } : { ...b, seats: b.seats.map((c, i) => i === seatIndex ? null : c) }) };
}

export function fits(data, cfg, controller) { return canSeat(data, cfg, controller).ok; }

// ---------- whole configuration ----------

/** Untrusted desk configuration (saved, an older version with `hil`, or after a stack change) -> a valid one. */
export function normalizeDesk(data, cfg) {
  const W = data.lib.units?.withdrawn ?? {}, swap = (d) => W[d]?.replaced_by ?? d;      // no longer sold -> replacement
  let devices = Array.isArray(cfg?.devices) ? cfg.devices.map(swap).filter(d => data.deviceChoices.includes(d)) : [];
  if (!devices.length) devices = [data.deviceChoices.includes(swap(cfg?.hil)) ? swap(cfg.hil) : data.deviceChoices.includes('hil404') ? 'hil404' : data.deviceChoices[0]];
  devices = devices.slice(0, data.stack.max_devices).reduce((ok, d) => (ok.every(x => mixable(data, x, d)) ? [...ok, d] : ok), []);
  let out = { devices, cluster: !!cfg?.cluster && canCluster(data, devices), boards: [] };
  for (const b of cfg?.boards ?? []) {
    if (!data.boards.includes(b.board)) continue;
    const host = hostOf(b.anchor);
    const target = host ? cfg.boards.find(x => x.board === host.board)?.anchor ?? null : b.anchor;
    if (!canPlug(data, out, b.board, b.mode, target).ok) continue;
    out = plug(data, out, b.board, b.mode, target);
    for (const c of [...(b.seats ?? []), b.partner]) if (c && data.controllers.includes(c)) {
      const r = canSeat(data, out, c);
      if (r.ok && r.board === b.board) out = seat(data, out, c);
    }
  }
  return out;
}

/**
 * Parts-list lines for the desk (parts.partsList "extra"): boards in use, the controllers on them that
 * are catalogue products, and a gender changer set for each plug-in board on a HIL IO cable.
 * Items that only lie in the parts area are not listed.
 */
export function deskExtras(data, cfg) {
  const out = [], cat = (id) => data.lib.products.has(id), gc = data.stack.cabling?.gender_changer;
  for (const b of cfg.boards) {
    if (cat(b.board)) out.push({ group: 'Interface', id: b.board });
    for (const c of [...b.seats, b.partner]) if (c && cat(c)) out.push({ group: 'Rack and extras', id: c });
    if (b.mode === 'desk' && gc && cat(gc) && needsGenderChanger(data.lib, b.board)) out.push({ group: 'Cables and accessories', id: gc });
  }
  return out;
}
