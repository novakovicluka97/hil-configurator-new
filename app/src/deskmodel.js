// Desk mode rules: a stack of up to four HIL devices; which interface board goes on which device,
// which controller seats on which board, which desk device (dSPACE) goes with which board, and the
// plain reason when something doesn't fit. Pure data (no three.js, no DOM). Everything comes from the packed files:
//   interfaces/hil_front_row_anchors.json  front rows of each HIL device
//   interfaces/compatibility.json          board_on_hil, controller_on_board: read through fits.js, where an admin's switches count too
//   interfaces/passthrough.json            boards that pass a row through (host_anchor; one per row)
//   interfaces/desk-stack.json             devices offered, stack size, mixing, rows of the HIL506+
//   desc/<id>.json                         kind, mating_connectors, seat_anchors, ports, bbox_mm. An uploaded model has the same (partfit.js)
//
// Everything can be used as often as there is room for it: every board on the desk has an `id` of its own, next to the product it is.
//
// A device takes one board for each IO row it has. Which of two boards gets which row, and whether one of them has to stand on the
// table with an IO cable, is worked out from their real sizes (desk.js, _wire). It is never stored: the row in an anchor only keeps two boards apart.
//
// A controller_on_board pair with a seat (a name, or a list of names) seats the controller on
// the board; a pair without a seat makes it the board's desk partner (it stands beside the stack).
// An anchor is `<device index>:<row anchor name>` (devices counted from the desk up), or
// `<id of a board>><host anchor name>` on a pass-through board.
//
// Desk configuration: { devices: [product id, ...] bottom to top, ring: bool, name: text,
//   boards: [{ id, board, anchor, seats: [controller | null, ...], partner: controller | null }] }
// ring: the devices are paralleled; from three devices on, one more cable closes the ring.
// Setups from before had no `id`: each board was there only once, so its product id was enough (normalizeDesk).
//
// A spot is a place where something can go: { kind: 'board', anchor } or { kind: 'controller', id: of the board, seat: index | 'partner' }.

import { hilOk, worksWith, controllerOk, parallelOk, chainLimit, seatPairs, feetOf, tooFew } from './fits.js';

export const BOARD_KINDS = ['hil-interface-board'];
export const CONTROLLER_KINDS = ['controller'];

const nameOf = (lib, id) => lib.product(id)?.name ?? lib.desc(id)?.name ?? id;
const list = (a) => a.length <= 1 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

/** Everything desk mode needs from the library and the interface files. */
export function deskData(lib, anchors, compat, passthrough = {}, stack = {}) {
  // what an admin has hidden, or moved to another type, is not on the desk
  const offered = (id, kind) => { const p = lib.products?.get(id); return !p || (!p.hidden && p.kind === kind); };
  // (an uploaded model is on the desk only through the product that uses it: library.js, standIns)
  const kinds = [...lib.entries.values()].filter(e => !(e.uploaded && !e.src)).filter(e => offered(e.id, e.kind) || ![...BOARD_KINDS, ...CONTROLLER_KINDS].includes(e.kind)).map(e => ({ id: e.id, kind: e.kind }));
  // a board or controller an admin added fits where the model it copies fits
  const copies = [...lib.copies ?? []], same = (id) => [id, ...copies.filter(([, src]) => src === id).map(([c]) => c)];
  const pass = Object.fromEntries(Object.entries(passthrough.boards ?? {}).flatMap(([id, b]) => same(id).map(k => [k, b])));
  const boards = kinds.filter(d => BOARD_KINDS.includes(d.kind)).map(d => d.id);
  for (const b of boards) { const d = lib.desc(b); if (d?.uploaded) pass[b] = { pass_through: !!d.host_anchor, host_anchor: d.host_anchor }; }      // an uploaded board says it itself
  const controllers = kinds.filter(d => CONTROLLER_KINDS.includes(d.kind)).map(d => d.id);
  // which controller goes with which board. A pair without a packed seat (an admin allowed it): the controller stands beside the board
  const onBoard = boards.flatMap(b => controllers.flatMap(c => {
    const board = lib.products.get(b) ?? { id: b }, controller = lib.products.get(c) ?? { id: c };
    if (!controllerOk(lib, board, controller)) return [];
    const known = seatPairs(lib, board, controller);
    return known.length ? known.map(p => ({ ...p, board: b, controller: c })) : [{ board: b, controller: c }];
  }));
  const data = { lib, anchors, compat, boards, controllers, onBoard, pass, same, stack: { max_devices: 4, devices: ['hil404', 'hil101'], mix_groups: [], extra_anchors: {}, ...stack } };
  const usable = (id) => { const m = lib.product(id)?.model; return !!m && lib.entries.has(m) && hilAnchors(data, m).length > 0; };
  const added = [...lib.products?.values() ?? []].filter(p => p.added && p.kind === 'hil-device' && p.device).map(p => p.id);
  data.deviceChoices = [...data.stack.devices, ...added].filter(id => usable(id) && offered(id, 'hil-device'));
  if (!data.deviceChoices.length) data.deviceChoices = data.stack.devices.filter(usable);   // the desk needs at least one
  return data;
}

export function seatsOf(lib, board) { return lib.desc(board)?.seat_anchors ?? []; }

const seatMatch = (pairSeat, name) => Array.isArray(pairSeat) ? pairSeat.includes(name) : name === pairSeat || name.startsWith(pairSeat);

function accepts(data, seat, controller, board) {
  const feet = feetOf(data.lib, data.lib.products.get(controller)?.model), listed = !seat.accepts || seat.accepts.some(c => data.same(c).includes(controller) || feet.includes(c));
  return listed && data.onBoard.some(p => p.controller === controller && p.board === board && p.seat && seatMatch(p.seat, seat.name));
}

export function partnersOf(data, board) { return data.onBoard.filter(p => p.board === board && !p.seat).map(p => p.controller); }

// ---------- devices and rows ----------

export const modelOf = (lib, product) => lib.product(product)?.model ?? product;

/** Front-row anchors of a HIL model (follows "same_as"; the HIL506+ from desk-stack.json; an uploaded one brings its own, partfit.js), top row first. */
export function hilAnchors(data, model) {
  let d = data.anchors.devices?.[model], n = 0;
  while (d?.same_as && n++ < 4) d = data.anchors.devices[d.same_as];
  const a = d?.anchors ?? data.stack.extra_anchors?.[model] ?? data.lib.desc(model)?.front_rows ?? [];
  return [...a].sort((p, q) => q.position_mm[2] - p.position_mm[2]);
}

/** The rows of a device, the lower one first. */
export function boardRows(data, model) { return hilAnchors(data, model).reverse(); }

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

/** Which device this is, in words: "HIL606", and with more than one on the desk "HIL606 (ID 2)". The ID is its place in the stack, from the desk up. */
export const deviceLabel = (data, cfg, i) => `${nameOf(data.lib, cfg.devices[i])}${cfg.devices.length > 1 ? ` (ID ${i})` : ''}`;
/** Where an anchor is, in words. */
export function whereText(data, cfg, anchor) {
  const r = rowOf(anchor), h = hostOf(anchor);
  return r ? `the ${deviceLabel(data, cfg, r.device)}` : h ? `the front of the ${nameOf(data.lib, entryOf(cfg, h.id)?.board)}` : anchor;
}

/** Can these two devices stand in one stack? The same one twice, or two that can be paralleled. */
export function mixable(data, a, b) { return a === b || parallelOk(data.lib, a, b); }
/** Can this stack be paralleled? Every device must connect with every other one, and the chain must not be too long. */
export function canRing(data, devices) { return devices.length > 1 && devices.length <= chainLimit(data.lib, devices) && devices.every((a, i) => devices.every((b, k) => k <= i || parallelOk(data.lib, a, b))); }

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

export function emptyDesk(product = 'hil404') { return { devices: [product], ring: false, name: '', boards: [] }; }

/** New stack; boards on devices that are gone (or that they no longer fit) leave the desk. */
export function setDevices(data, cfg, devices) { return normalizeDesk(data, { ...cfg, devices }); }

// ---------- boards ----------

/** The host anchor on the front of a pass-through board, or null. */
export const hostAnchor = (data, board) => data.pass[board]?.pass_through ? data.pass[board].host_anchor : null;
/** `<id>><name>` -> {id, name}, or null for a device row. */
export function hostOf(anchor) { const i = anchor?.indexOf('>') ?? -1; return i < 0 ? null : { id: anchor.slice(0, i), name: anchor.slice(i + 1) }; }
export const entryOf = (cfg, id) => cfg.boards.find((b) => b.id === id) ?? null;
const freshId = (boards) => { for (let n = 1; ; n++) if (!boards.some((b) => b.id === `b${n}`)) return `b${n}`; };

/** Does the board go on this device at all? */
function fitsDevice(data, cfg, board, i) {
  const row = data.lib.products.get(board), hil = data.lib.products.get(cfg.devices[i]);
  return !!row && !!hil && hilOk(data.lib, row, hil);
}

/** The device row a board hangs from in the end, following pass-through boards down to the stack: {device, name}, or null. */
export function rootOf(cfg, entry) {
  let a = entry?.anchor;
  for (let n = 0; n < 6; n++) { const r = rowOf(a); if (r) return r; a = entryOf(cfg, hostOf(a)?.id)?.anchor; }
  return null;
}
export const rootDevice = (cfg, entry) => rootOf(cfg, entry)?.device ?? -1;

/** Boards that use channels their HIL device does not have (a HIL101 or a HIL404 has 16 analog outputs in a row): one sentence for each kind, for the visitor. They still plug in. */
export function fewChannels(data, cfg) {
  const need = Object.entries(data.compat.board_channels ?? {}).filter(([, n]) => typeof n === 'object');
  return [...new Set(cfg.boards.map((e) => {
    const n = need.find(([id]) => data.same(id).includes(e.board))?.[1], dev = data.lib.products.get(cfg.devices[rootDevice(cfg, e)]);
    return n && dev ? tooFew(data.lib, n, dev, `the ${data.lib.products.get(e.board)?.name ?? 'board'} goes`) : null;
  }).filter(Boolean))];
}

/**
 * Every place `board` could go, top device first: [{ kind: 'board', anchor, device, swap: the id of the board that stands there, or null }].
 * `mine`: the id of a board that is on the desk already and wants to move; its own place is left out. The front of a pass-through board
 * counts as a free place.
 */
export function boardSpots(data, cfg, board, mine = null) {
  const me = entryOf(cfg, mine), home = rowOf(me?.anchor)?.device, out = [];
  for (const r of rows(data, cfg)) {
    if (r.device === home || !fitsDevice(data, cfg, board, r.device)) continue;       // from one row of a device to the other is no move
    const occ = cfg.boards.find((b) => b.anchor === r.anchor);
    if (!occ) { out.push({ kind: 'board', anchor: r.anchor, device: r.device, swap: null }); continue; }
    if (!hostAnchor(data, board) && hostAnchor(data, occ.board)) {
      const front = `${occ.id}>${hostAnchor(data, occ.board).name}`, there = cfg.boards.find((b) => b.anchor === front);
      if (!there || (there !== me && (me || there.board !== board))) out.push({ kind: 'board', anchor: front, device: r.device, swap: there?.id ?? null });
      continue;
    }
    if (me ? hostOf(me.anchor)?.id !== occ.id : occ.board !== board) out.push({ kind: 'board', anchor: r.anchor, device: r.device, swap: occ.id });
  }
  return out;
}

/** Why a board that is on the desk can move nowhere, or null when it can. */
export function whyNoSpot(data, cfg, board, mine = null) {
  const { lib } = data, bName = nameOf(lib, board), hils = worksWith(lib, board);
  if (boardSpots(data, cfg, board, mine).length) return null;
  if (mine) return `There is no other place for the ${bName}.`;
  if (!hils.length) return `The ${bName} doesn't go on any HIL device yet.`;
  return `The ${bName} doesn't fit the ${list([...new Set(cfg.devices.map((d) => nameOf(lib, d)))])}. It works with the ${list(hils)}.`;
}

/**
 * Put `board` on the place `anchor`: a new one, or the one with the id `mine`, which moves there with everything on it. When another
 * board stands there: `mine` trades places with it (if both fit); a new one takes its place.
 * -> { cfg, id, out: the board that left, or null, traded: bool } or { error }
 */
export function putBoard(data, cfg, board, anchor, mine = null) {
  const spot = boardSpots(data, cfg, board, mine).find((s) => s.anchor === anchor), me = entryOf(cfg, mine);
  if (!spot) return { error: whyNoSpot(data, cfg, board, mine) ?? `The ${nameOf(data.lib, board)} doesn't fit there.` };
  const other = entryOf(cfg, spot.swap);
  if (me) {
    const dev = rowOf(me.anchor)?.device;
    if (other && dev != null && !fitsDevice(data, cfg, other.board, dev)) return { error: `The ${nameOf(data.lib, other.board)} can't trade places: it doesn't fit ${whereText(data, cfg, me.anchor)}.` };
    return { cfg: { ...cfg, boards: cfg.boards.map((b) => (b === me ? { ...b, anchor } : b === other ? { ...b, anchor: me.anchor } : b)) }, id: mine, out: null, traded: !!other };
  }
  const base = other ? unplug(cfg, other.id) : cfg, id = freshId(cfg.boards);
  return { cfg: { ...base, boards: [...base.boards, { id, board, anchor, seats: seatsOf(data.lib, board).map(() => null), partner: null }] }, id, out: other?.board ?? null, traded: false };
}

/** The place of a board one device up (+1) or down (-1), over devices it doesn't fit, or null. A free place comes first. */
export function nextSpot(data, cfg, id, step) {
  const e = entryOf(cfg, id), at = rootDevice(cfg, e), all = e ? boardSpots(data, cfg, e.board, id).filter((s) => (s.device - at) * step > 0) : [];
  return all.sort((a, b) => (a.device - b.device) * step || !!a.swap - !!b.swap)[0] ?? null;
}

/** The same board again, with the controllers that are on it, on the nearest free place. -> { cfg, id }, or null when there is none. */
export function copyBoard(data, cfg, id) {
  const e = entryOf(cfg, id), at = rootDevice(cfg, e);
  const spot = e && boardSpots(data, cfg, e.board).filter((s) => !s.swap).sort((a, b) => Math.abs(a.device - at) - Math.abs(b.device - at) || b.device - a.device)[0];
  if (!spot) return null;
  const r = putBoard(data, cfg, e.board, spot.anchor);
  return { id: r.id, cfg: { ...r.cfg, boards: r.cfg.boards.map((b) => (b.id === r.id ? { ...b, seats: [...e.seats], partner: e.partner } : b)) } };
}

/** -> new cfg without the board; everything on it and every board in its front goes too, in one step. */
export function unplug(cfg, id) {
  const gone = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const b of cfg.boards) { const h = hostOf(b.anchor); if (h && gone.has(h.id) && !gone.has(b.id)) { gone.add(b.id); grew = true; } }
  }
  return { ...cfg, boards: cfg.boards.filter((b) => !gone.has(b.id)) };
}

// ---------- controllers ----------

/** Every free place for a controller, in the order of the boards: [{ kind: 'controller', id, seat: index | 'partner' }]. */
export function controllerSpots(data, cfg, controller) {
  return cfg.boards.flatMap((b) => {
    const seats = seatsOf(data.lib, b.board).flatMap((s, i) => (!b.seats[i] && accepts(data, s, controller, b.board) ? [{ kind: 'controller', id: b.id, seat: i }] : []));
    return seats.length || b.partner || !partnersOf(data, b.board).includes(controller) ? seats : [{ kind: 'controller', id: b.id, seat: 'partner' }];
  });
}

/** The controllers that can go on this place of a board. */
export function controllersFor(data, board, seat) {
  if (seat === 'partner') return partnersOf(data, board);
  const s = seatsOf(data.lib, board)[seat];
  return s ? data.controllers.filter((c) => accepts(data, s, c, board)) : [];
}

/** Put a controller on a place of a board, whatever was there. */
export function seatAt(cfg, controller, { id, seat }) {
  return { ...cfg, boards: cfg.boards.map((b) => (b.id !== id ? b : seat === 'partner' ? { ...b, partner: controller } : { ...b, seats: b.seats.map((c, i) => (i === seat ? controller : c)) })) };
}
export const unseat = (cfg, id, seat) => seatAt(cfg, null, { id, seat });

// ---------- whole configuration ----------

/** Untrusted desk configuration (saved, from a link, an older version with `hil`, or after a stack change) -> a valid one. */
export function normalizeDesk(data, cfg) {
  const W = data.lib.units?.withdrawn ?? {}, swap = (d) => W[d]?.replaced_by ?? d;      // no longer sold -> replacement
  let devices = Array.isArray(cfg?.devices) ? cfg.devices.map(swap).filter(d => data.deviceChoices.includes(d)) : [];
  if (!devices.length) devices = [data.deviceChoices.includes(swap(cfg?.hil)) ? swap(cfg.hil) : data.deviceChoices.includes('hil404') ? 'hil404' : data.deviceChoices[0]];
  devices = devices.slice(0, data.stack.max_devices).reduce((ok, d) => (ok.every(x => mixable(data, x, d)) ? [...ok, d] : ok), []);
  let out = { devices, ring: !!(cfg?.ring ?? cfg?.cluster) && canRing(data, devices), name: typeof cfg?.name === 'string' ? cfg.name.trim().slice(0, 60) : '', boards: [] };      // cluster: its earlier name
  // every board keeps its own id; before there were ids, a board was known by its product
  const all = [], ids = new Set();
  for (const b of Array.isArray(cfg?.boards) ? cfg.boards : []) {
    if (!data.boards.includes(b?.board)) continue;
    let id = b.id ?? b.board;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || ids.has(id)) id = freshId([...all, ...cfg.boards]);
    ids.add(id);
    all.push({ ...b, id });
  }
  const add = (b, anchor) => {
    const spot = !entryOf(out, b.id) && boardSpots(data, out, b.board).find((s) => !s.swap && (anchor == null || s.anchor === anchor));
    if (!spot) return false;
    const seats = Array.isArray(b.seats) ? b.seats : [];
    out = { ...out, boards: [...out.boards, { id: b.id, board: b.board, anchor: spot.anchor, seats: seatsOf(data.lib, b.board).map((_, i) => (seats[i] && controllersFor(data, b.board, i).includes(seats[i]) ? seats[i] : null)),
      partner: b.partner && partnersOf(data, b.board).includes(b.partner) ? b.partner : null }] };
    return true;
  };
  // Boards on a device first, then those in the front of another board. The row of an anchor may be gone (another model stands there now,
  // or the setup used a row that is not offered): the board then takes a row its device has, and if that is taken, any free place.
  const homeless = [];
  for (const b of all) {
    const r = rowOf(b.anchor);
    if (r && !add(b, b.anchor)) homeless.push(b);
  }
  for (const b of homeless) {
    const { device } = rowOf(b.anchor), own = devices[device] ? boardRows(data, modelOf(data.lib, devices[device])) : [];
    if (!own.some((a) => add(b, `${device}:${a.name}`))) add(b, null);
  }
  for (const b of all) if (!rowOf(b.anchor) && !add(b, b.anchor) && b.mode === 'desk') add(b, null);
  return out;
}

/**
 * Parts-list lines for the desk (parts.partsList "extra"): the boards in use and the controllers on them that
 * are catalogue products. The same one twice gives two entries; the parts list adds them up.
 */
export function deskExtras(data, cfg) {
  const out = [], cat = (id) => data.lib.products.has(id);
  for (const b of cfg.boards) {
    if (cat(b.board)) out.push({ group: 'Interface', id: b.board });
    for (const c of [...b.seats, b.partner]) if (c && cat(c)) out.push({ group: 'Rack and extras', id: c });
  }
  return out;
}
