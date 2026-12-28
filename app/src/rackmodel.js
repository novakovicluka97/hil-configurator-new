// Rack configuration editing and its rules. Pure data, no three.js, no DOM.
// Every edit returns { cfg } (a new configuration) or { error } (a plain
// reason). Facts come from packed/rules.json (catalog/rules.json, trimmed),
// packed/units.json (hil-compatibles.json + rack-units.json) and the model
// description files, all reached through the Library (`lib`).
//
// Configuration (version 2): items carry an `id`; `connections` link a HIL
// Connect or a HIL compatible to a HIL device's IO rows; `parallel` lists
// chains of HIL devices in chain order (M3b draws the cables from these).
//   connections: [{ from: itemId, to: itemId, rows: [1] }]
//   parallel:    [[itemId, itemId, ...]]
//   cables:      { rings: [first itemId of a closed chain] }

import { CHASSIS, parallelOk, parallelNames, hilOk, worksWith, ioRows } from './fits.js';
import { deepEnough, roomBehind } from './racks.js';

export const SHELF = 'rack-shelf-1u';

const clone = (o) => JSON.parse(JSON.stringify(o));
const range = (a, b) => (a === b ? `U${a}` : `U${a}–U${b}`);
const list = (xs) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** Ids, connections and chains present; old (version 1) files upgrade. */
export function normalize(cfg) {
  const c = clone(cfg);
  c.version = 2;
  c.items = c.items ?? [];
  let n = 0;
  const used = new Set(c.items.map(i => i.id).filter(Boolean));
  for (const it of c.items) {
    if (it.id) continue;
    do n++; while (used.has(`i${n}`));
    it.id = `i${n}`; used.add(it.id);
  }
  const ids = new Set(c.items.map(i => i.id));
  c.connections = (c.connections ?? []).filter(k => ids.has(k.from) && ids.has(k.to));
  c.parallel = (c.parallel ?? []).map(ch => ch.filter(id => ids.has(id))).filter(ch => ch.length > 1);
  c.cables = { rings: c.cables?.rings ?? [] };
  for (const it of c.items) delete it.hilcore;       // older setups carry choices the app no longer has
  return pruneRings(c);
}

/** A ring stays closed only while its chain still starts with the same device and has 3 or more. */
function pruneRings(c) {
  if (!c.cables) return c;
  c.cables.rings = [...new Set(c.cables.rings)].filter(id => c.parallel.some(ch => ch[0] === id && ch.length >= 3));
  return c;
}

/** Close or open the ring of the chain that starts with `firstId` (3 or more devices). */
export function setRing(cfg, firstId, closed) {
  const ch = cfg.parallel.find(x => x[0] === firstId);
  if (!ch || ch.length < 3) return { error: 'Only a chain of three or more devices can be closed into a ring.' };
  const c = clone(cfg);
  c.cables = c.cables ?? { rings: [] };
  c.cables.rings = c.cables.rings.filter(id => id !== firstId);
  if (closed) c.cables.rings.push(firstId);
  return { cfg: c };
}

function newId(cfg) {
  const used = new Set(cfg.items.map(i => i.id));
  let n = cfg.items.length + 1;
  while (used.has(`i${n}`)) n++;
  return `i${n}`;
}

// ---------- facts about one item ----------

/**
 * The name the rules know a HIL device by ("HIL606"), or null when the product is not one.
 * Never the name on screen: an admin can change that one, and the rules must not notice (`device`, set in adapters/web.js).
 */
export function hilKey(lib, productId) {
  const p = lib.product(productId), key = p && (p.device === undefined ? p.name : p.device);
  return key && lib.rules.hil_devices[key] ? key : null;
}
/** The same for an item in the rack; a shelf counts as what it carries. */
export function deviceName(lib, it) { return hilKey(lib, it.carries ?? it.product); }

/** The name on screen of a HIL device the rules know as `key`. */
export function hilLabel(lib, key) {
  for (const p of lib.products?.values() ?? []) if (p.device === key && !p.added) return p.name;
  return key;
}

/** Does this product stand on a rack shelf? The desk devices, and small panel controllers that have no rack ears (stands_on_shelf in their description). */
export function onShelf(lib, productId) {
  const p = lib.product(productId), d = p?.model ? lib.desc(p.model) : null;
  if (!d || (d.rack_units && !d.stands_on_shelf)) return false;      // no 3D model, or one with rack ears of its own
  return !!d.stands_on_shelf || lib.rules.hil_devices[hilKey(lib, productId)]?.mounting === 'desk' || lib.entries.get(p.model)?.kind === 'hil-device';
}

/** A unit without a 3D model that is drawn as a plain rack box, or null. */
export function genericBox(lib, productId) { return lib.product(productId)?.model ? null : lib.units.third_party[productId] ?? null; }

/** Can this unit be cabled to a HIL device's IO rows? A HIL Connect, a HIL Compatible device, or the Remote IO. */
export function takesIo(lib, it) {
  const p = lib.product(it.product);
  return p?.model === CHASSIS || p?.kind === 'hil-compatible' || (!it.carries && !!lib.units.compatibles[it.product]);
}

/** Display name, as the rack list and the messages use it. */
export function itemName(lib, it) {
  const p = lib.product(it.product);
  if (!p) return it.product;
  if (it.system && lib.details?.systems[it.system]) return lib.details.systems[it.system].name;
  if (p.model === CHASSIS) {
    const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
    if (it.product !== 'hil-connect-chassis') return p.name;       // a product an admin added, drawn with the empty chassis
    return it.label ? `HIL Connect, ${it.label}` : conf ? `HIL Connect, ${conf.name}` : 'HIL Connect';
  }
  if (it.carries) return `${lib.product(it.carries)?.name ?? it.carries} on a rack shelf`;
  return p.name;
}

/** Height in rack units, or null when the size isn't known. */
export function itemUnits(lib, it) {
  const p = lib.product(it.product);
  if (!p) return null;
  const g = genericBox(lib, it.product);
  if (g) return g.rack_units;
  const d = p.model ? lib.desc(p.model) : null;
  if (!d) return null;
  if (it.carries) {
    const c = lib.product(it.carries), cd = c?.model ? lib.desc(c.model) : null;
    const pitch = lib.desc(lib.rackId ?? 'rack-42u')?.units?.pitch_mm ?? 44.45;
    if (!cd || !d.anchor) return null;
    return Math.ceil((d.anchor.z + cd.dimensions_mm.height_overall) / pitch);
  }
  return d.rack_units ?? null;
}

/** Can this product be placed at all? -> null or the reason. */
export function notPlaceable(lib, productId) {
  const p = lib.product(productId);
  if (!p) return 'not in the catalogue';
  if (genericBox(lib, productId)) return null;
  if (!p.model || !lib.entries.has(p.model)) return 'model not yet available';
  return null;
}

// ---------- placement ----------

function rackUnits(lib, cfg) { return lib.desc(cfg.rack)?.rack_units ?? 42; }

/**
 * Placement rules for `cand` ({product, unit, carries?}) in `cfg`, ignoring the
 * item with id `ignoreId` (the one being moved). -> null or the reason.
 */
export function checkPlace(lib, cfg, cand, ignoreId = null) {
  const name = itemName(lib, cand);
  const np = notPlaceable(lib, cand.product);
  if (np) return `${name} can't be placed yet: ${np}.`;
  if (cand.carries) {
    const c = lib.product(cand.carries), dn = c?.name ?? cand.carries;
    if (!onShelf(lib, cand.carries)) return `${dn} does not go on a rack shelf; it mounts directly in the rack.`;
    if (notPlaceable(lib, cand.carries)) return `${dn} can't be placed yet: model not yet available.`;
  } else {
    if (onShelf(lib, cand.product)) return `${name} can't be screwed into a rack. It needs a shelf: add ${name} from the product list, it comes with one.`;
  }
  const u = itemUnits(lib, cand);
  if (!u) return `The height of ${name} isn't known.`;
  const nU = rackUnits(lib, cfg), lo = cand.unit, hi = cand.unit + u - 1;
  if (!Number.isInteger(lo) || lo < 1 || hi > nU) {
    return `${name} is ${u}U high: at U${lo} it would need ${range(lo, hi)}, and the rack has ${nU}U.`;
  }
  for (const o of cfg.items) {
    if (o.id === ignoreId) continue;
    const ou = itemUnits(lib, o);
    if (!ou) continue;
    const olo = o.unit, ohi = o.unit + ou - 1;
    if (lo <= ohi && hi >= olo) {
      return `${name} would overlap ${itemName(lib, o)} at ${range(Math.max(lo, olo), Math.min(hi, ohi))}. Choose free rack units.`;
    }
  }
  return null;
}

/** Can `cand` stand in a rack at all? Asked of an empty full-height rack. The product list offers only what can. */
export function fitsARack(lib, cand) { return checkPlace(lib, { items: [] }, { ...cand, unit: 1 }) == null; }

/** Lowest unit where `cand` fits, or null. */
export function lowestFree(lib, cfg, cand, ignoreId = null) {
  const nU = rackUnits(lib, cfg);
  for (let u = 1; u <= nU; u++) if (!checkPlace(lib, cfg, { ...cand, unit: u }, ignoreId)) return u;
  return null;
}

/** Occupied ranges and free gaps, top to bottom: [{lo, hi, item?}]. */
export function rackMap(lib, cfg) {
  const nU = rackUnits(lib, cfg), at = new Array(nU + 1).fill(null);
  for (const it of cfg.items) {
    const u = itemUnits(lib, it);
    if (!u) continue;
    for (let k = it.unit; k < it.unit + u; k++) if (k >= 1 && k <= nU && !at[k]) at[k] = it;
  }
  const rows = [];
  for (let k = nU; k >= 1;) {
    const it = at[k];
    let j = k;
    while (j - 1 >= 1 && at[j - 1] === it) j--;
    rows.push({ lo: j, hi: k, item: it });
    k = j - 1;
  }
  return rows;
}

// ---------- depth: a deep unit needs a deep rack ----------

/** How far a unit reaches behind the front of the rails, in mm. A size nobody knows counts as 0. */
export function reach(lib, it) {
  if (genericBox(lib, it.product)) return lib.units.generic_box.depth_mm;
  const p = lib.product(it.product), d = (p?.model ? lib.desc(p.model) : null)?.dimensions_mm;
  return d?.depth_overall ? d.depth_overall - (d.front_projection ?? d.handle_projection_front ?? d.pull_handle_projection_front ?? 0) : 0;
}

/** The unit that is too deep for rack `rack` (the deepest one), or null when all fit. */
export function tooDeep(lib, cfg, rack = cfg.rack) {
  const d = lib.desc(rack), deepest = cfg.items.reduce((a, it) => (a && reach(lib, a) >= reach(lib, it) ? a : it), null);
  return d && deepest && reach(lib, deepest) > roomBehind(d) ? deepest : null;
}

/** The same setup in a rack that is deep enough for it. -> {cfg, because: the unit that needed it, or null} or {error} */
export function inDeepRack(lib, cfg) {
  const because = tooDeep(lib, cfg);
  if (!because) return { cfg, because };
  const rack = deepEnough(lib, cfg.rack, reach(lib, because));
  return rack ? { cfg: { ...cfg, rack }, because } : { error: `${itemName(lib, because)} is too deep for every rack of this height or taller.` };
}

// ---------- connections ----------

function find(cfg, id) { return cfg.items.find(i => i.id === id) ?? null; }

/** IO rows of HIL device `toId` already used: [{row, from}] */
export function rowsUsed(cfg, toId, exceptFrom = null) {
  return cfg.connections.filter(k => k.to === toId && k.from !== exceptFrom).flatMap(k => (k.rows ?? [1]).map(row => ({ row, from: k.from })));
}

/** What a unit needs to connect: {rows, compat} or {reason}. */
function ioNeed(lib, it) {
  const p = lib.product(it.product), name = itemName(lib, it);
  const sys = it.system ? lib.details?.systems[it.system] : null;
  if (sys) return { rows: 1, rule: it.system };                    // negotiated: a Universal HIL Connect
  if (p?.model === CHASSIS) return { rows: 1, rule: it.product };
  if (takesIo(lib, it)) {
    const row = lib.products.get(it.product), c = lib.units.compatibles[it.product] ?? { system: name, io_requirements: '-' }, rows = ioRows(lib, row);
    if (rows == null) return { reason: `How many IO rows ${name} needs isn't known yet, so it can't be connected.` };
    if (!rows) {
      if (row.specs?.rows == null && c.io_requirements && /row/i.test(c.io_requirements)) {
        return { reason: `${name} takes no IO rows itself: it belongs to ${c.system}. Connect that system's IO unit instead.` };
      }
      return { reason: `${c.system} doesn't use HIL IO rows (${c.io_requirements === '-' ? 'no IO requirement listed' : c.io_requirements}).` };
    }
    return { rows, rule: it.product };
  }
  return { reason: `Only a HIL Connect or a HIL Compatible® device can be connected to a HIL device; ${name} can't.` };
}

/** Connection rules: may unit `fromId` connect to HIL device `toId`? -> null or the reason. */
export function checkConnect(lib, cfg, fromId, toId) {
  const a = find(cfg, fromId), b = find(cfg, toId);
  if (!a || !b) return 'Pick two units in the rack.';
  const na = itemName(lib, a), nb = itemName(lib, b);
  const need = ioNeed(lib, a);
  if (need.reason) return need.reason;
  const dn = deviceName(lib, b);
  if (!dn) return `${nb} is not a HIL device. Connect ${na} to a HIL simulator such as a HIL606.`;
  const label = lib.product(b.carries ?? b.product).name;
  const cur = cfg.connections.find(k => k.from === fromId);
  if (cur) return cur.to === toId ? `${na} is already connected to ${nb}.` : `${na} is already connected to ${itemName(lib, find(cfg, cur.to))}. Remove that connection first.`;
  const rule = lib.products.get(need.rule), hil = lib.products.get(b.carries ?? b.product);
  if (rule && !hilOk(lib, rule, hil)) {
    const with_ = worksWith(lib, need.rule);
    return with_.length ? `${rule.name} works only with ${list(with_)}, not with ${label}.` : `${rule.name} can't be connected to a HIL device.`;
  }
  const total = lib.rules.hil_devices[dn].io_rows;
  const used = rowsUsed(cfg, toId);
  if (used.length + need.rows > total) {
    const users = list([...new Set(used.map(u => itemName(lib, find(cfg, u.from))))]);
    if (need.rows === 2) return `${na} needs two IO rows. ${label} has ${total}${used.length ? `, and ${users} already uses ${used.length === 1 ? 'one' : 'them'}` : ''}.`;
    if (total === 1) return `${label} has one IO row, and ${users} already uses it.`;
    return `Both IO rows of this ${label} are in use (${users}).`;
  }
  return null;
}

// ---------- paralleling ----------

export function chainOf(cfg, id) { return cfg.parallel.find(ch => ch.includes(id)) ?? null; }

/** Paralleling rules for devices `aId` and `bId`. -> null or the reason. */
export function checkParallel(lib, cfg, aId, bId) {
  const a = find(cfg, aId), b = find(cfg, bId);
  if (!a || !b) return 'Pick two HIL devices in the rack.';
  if (aId === bId) return "A device can't be paralleled with itself.";
  const da = deviceName(lib, a), db = deviceName(lib, b);
  if (!da || !db) return `Only HIL devices can be paralleled; ${itemName(lib, da ? b : a)} is not one.`;
  const la = lib.product(a.carries ?? a.product).name, lb = lib.product(b.carries ?? b.product).name;
  const ca = chainOf(cfg, aId), cb = chainOf(cfg, bId);
  if (ca && ca === cb) return `These two ${la === lb ? la : 'devices'} are already in the same chain.`;
  const H = lib.rules.hil_devices;
  // everyone in the first chain must go with everyone in the second
  const productOf = (id) => { const it = find(cfg, id); return it.carries ?? it.product; };
  for (const x of ca ?? [aId]) for (const y of cb ?? [bId]) {
    const px = productOf(x), py = productOf(y);
    if (parallelOk(lib, px, py)) continue;
    const nx = lib.product(px).name, can = parallelNames(lib, px);
    return `${nx} and ${px === py ? `another ${nx}` : lib.product(py).name} can't be paralleled. ${can.length ? `${nx} connects with ${list(can)}.` : `${nx} doesn't connect with other HIL devices.`}`;
  }
  const members = [...(ca ?? [aId]), ...(cb ?? [bId])];
  const max = Math.min(...members.map(id => H[deviceName(lib, find(cfg, id))].max_in_chain));
  if (members.length > max) return `This chain holds at most ${max} devices; joining these would make ${members.length}.`;
  return null;
}

// ---------- edits: each returns {cfg} or {error} ----------

export function addItem(lib, cfg, cand) {
  const why = checkPlace(lib, cfg, cand);
  if (why) return { error: why };
  const c = clone(cfg), it = { id: newId(c), ...clone(cand) };
  c.items.push(it);
  const r = tooDeep(lib, { rack: c.rack, items: [it] }) ? inDeepRack(lib, c) : { cfg: c, because: null };
  return r.error ? r : { cfg: r.cfg, id: it.id, because: r.because };
}

export function moveItem(lib, cfg, id, unit) {
  const it = find(cfg, id);
  if (!it) return { error: 'That item is no longer in the rack.' };
  const why = checkPlace(lib, cfg, { ...it, unit }, id);
  if (why) return { error: why };
  const c = clone(cfg);
  find(c, id).unit = unit;
  return { cfg: c };
}

/**
 * Move item `id` into the free gap lo..hi, counting its own units as free.
 * Moving up, its top meets the gap's top (snug under the unit above); moving
 * down, its bottom meets the gap's bottom. The other alignment is the fallback.
 * -> {cfg, unit} or {error}
 */
export function moveIntoGap(lib, cfg, id, lo, hi) {
  const it = find(cfg, id);
  if (!it) return { error: 'That item is no longer in the rack.' };
  const u = itemUnits(lib, it) ?? 1, top = hi - u + 1;
  const tries = [...new Set(lo > it.unit ? [top, lo] : [lo, top])];
  let first = null;
  for (const unit of tries) {
    const r = moveItem(lib, cfg, id, unit);
    if (!r.error) return { ...r, unit };
    first ??= r;
  }
  return first;
}

export function removeItem(cfg, id) {
  const c = clone(cfg);
  c.items = c.items.filter(i => i.id !== id);
  c.connections = c.connections.filter(k => k.from !== id && k.to !== id);
  c.parallel = c.parallel.map(ch => ch.filter(x => x !== id)).filter(ch => ch.length > 1);
  return { cfg: pruneRings(c) };
}

/** Replace an item's fields (HIL Connect configuration), keeping its id and place. */
export function replaceItem(cfg, id, fields) {
  const c = clone(cfg), i = c.items.findIndex(x => x.id === id);
  if (i < 0) return { error: 'That item is no longer in the rack.' };
  c.items[i] = { id, product: c.items[i].product, unit: c.items[i].unit, ...clone(fields) };
  return { cfg: c };
}

export function connect(lib, cfg, fromId, toId) {
  const why = checkConnect(lib, cfg, fromId, toId);
  if (why) return { error: why };
  const need = ioNeed(lib, find(cfg, fromId)).rows;
  const taken = new Set(rowsUsed(cfg, toId).map(u => u.row)), rows = [];
  for (let r = 1; rows.length < need; r++) if (!taken.has(r)) rows.push(r);
  const c = clone(cfg);
  c.connections.push({ from: fromId, to: toId, rows });
  return { cfg: c };
}

export function disconnect(cfg, fromId) {
  const c = clone(cfg);
  c.connections = c.connections.filter(k => k.from !== fromId);
  return { cfg: c };
}

export function parallel(lib, cfg, aId, bId) {
  const why = checkParallel(lib, cfg, aId, bId);
  if (why) return { error: why };
  const c = clone(cfg), ca = chainOf(c, aId), cb = chainOf(c, bId);
  const joined = [...(ca ?? [aId]), ...(cb ?? [bId])];
  c.parallel = c.parallel.filter(ch => ch !== ca && ch !== cb);
  c.parallel.push(joined);
  return { cfg: pruneRings(c) };
}

export function unparallel(cfg, id) {
  const c = clone(cfg);
  c.parallel = c.parallel.map(ch => ch.filter(x => x !== id)).filter(ch => ch.length > 1);
  return { cfg: pruneRings(c) };
}

// ---------- cables: by themselves, and with the cable button ----------

/** Does this unit need an IO cable to a HIL device, and do we know how it connects? */
export function needsIo(lib, it) { return !ioNeed(lib, it).reason; }

/** Can anything be cabled to this unit at all? Such units get the cable button. */
export function canCable(lib, it) { return !!deviceName(lib, it) || needsIo(lib, it); }

/** Units that need an IO cable and have none. */
export function waiting(lib, cfg) { return cfg.items.filter(it => needsIo(lib, it) && !cfg.connections.some(k => k.from === it.id)); }

/**
 * Join two units, picked in any order: two HIL devices are paralleled, any other unit gets an IO cable to the HIL device.
 * A unit that already has its cable elsewhere takes it along. -> {cfg, from?} or {error}
 */
export function join(lib, cfg, aId, bId) {
  const a = find(cfg, aId), b = find(cfg, bId);
  if (!a || !b) return { error: 'Pick two units in the rack.' };
  const da = deviceName(lib, a), db = deviceName(lib, b);
  if (da && db) return parallel(lib, cfg, aId, bId);
  const [from, to] = da ? [bId, aId] : [aId, bId];
  const here = cfg.connections.some(k => k.from === from && k.to === to);
  const r = connect(lib, here ? cfg : disconnect(cfg, from).cfg, from, to);
  return r.error ? r : { ...r, from };
}

/** The units that `id` can be cabled to right now: [id]. */
export function cableTargets(lib, cfg, id) { return cfg.items.filter(o => o.id !== id && !join(lib, cfg, id, o.id).error).map(o => o.id); }

/** Free rack units between two units (0: they touch). */
function gapBetween(lib, a, b) {
  const [lo, hi] = a.unit < b.unit ? [a, b] : [b, a];
  return Math.max(0, hi.unit - lo.unit - (itemUnits(lib, lo) ?? 1));
}

/**
 * Add a unit together with its IO cables. A unit that needs one goes to the nearest HIL device with a free row; a new
 * HIL device takes the units that still wait, the nearest first. `leave`: ids of units whose cable the visitor took off,
 * so they stay without one. -> {cfg, id, cabled: [ids of the units at the other end], because: the unit that needed a deeper rack, or null} or {error}
 */
export function addCabled(lib, cfg, cand, leave = new Set()) {
  const r = addItem(lib, cfg, cand);
  if (r.error) return r;
  let c = r.cfg;
  const it = find(c, r.id), cabled = [];
  const nearest = (units) => [...units].sort((a, b) => gapBetween(lib, it, a) - gapBetween(lib, it, b) || a.unit - b.unit);
  if (deviceName(lib, it)) {
    for (const u of nearest(waiting(lib, c))) {
      if (leave.has(u.id)) continue;
      const k = connect(lib, c, u.id, it.id);
      if (!k.error) { c = k.cfg; cabled.push(u.id); }
    }
  } else if (needsIo(lib, it)) {
    for (const h of nearest(c.items.filter(o => deviceName(lib, o)))) {
      const k = connect(lib, c, it.id, h.id);
      if (!k.error) { c = k.cfg; cabled.push(h.id); break; }
    }
  }
  return { cfg: c, id: r.id, cabled, because: r.because };
}

/** Problems of a loaded configuration (connections and chains re-checked). */
export function validate(lib, cfg) {
  const out = [];
  let c = { ...cfg, connections: [], parallel: [] };
  for (const k of cfg.connections) {
    const why = checkConnect(lib, c, k.from, k.to);
    if (why) out.push(`Connection left out: ${why}`);
    else c = { ...c, connections: [...c.connections, k] };
  }
  for (const ch of cfg.parallel) {
    for (let i = 1; i < ch.length; i++) {
      const why = checkParallel(lib, c, ch[0], ch[i]);
      if (why) out.push(`Paralleling left out: ${why}`);
      else c = parallel(lib, c, ch[0], ch[i]).cfg;
    }
  }
  return { cfg: pruneRings({ ...cfg, connections: c.connections, parallel: c.parallel }), problems: out };
}
