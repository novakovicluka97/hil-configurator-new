// Rack configuration editing and its rules. Pure data, no three.js, no DOM.
// Every edit returns { cfg } (a new configuration) or { error } (a plain
// reason). Facts come from packed/rules.json (catalog/rules.json, trimmed),
// packed/units.json (hil-compatibles.json + rack-units.json) and the model
// description files, all reached through the Library (`lib`).
//
// Configuration (version 2): items carry an `id`; `connections` link a HIL
// Connect or a HIL compatible to a HIL device's IO rows; `parallel` lists
// chains of HIL devices in chain order (M3b draws the cables from these).
//   connections: [{ from: itemId, to: itemId, rows: [1] }]   only the number of rows counts; which ones they are is
//                worked out from where the units stand (planRibbons in cables.js), so the ribbons never cross
//                `to` can also be a Remote IO: it has the same IO rows, and gets its own data over the network
//   parallel:    [[itemId, itemId, ...]]
//   cables:      { open: [first itemId of a chain whose ring the visitor opened] }   a chain of three or more is a ring unless it is named here.
//                Taking one paralleling cable off (cutParallel) names what is left here too, also a pair: a cable the visitor took off never comes back by itself.
//                Setups from before listed the closed ones (`rings`). That is no longer read: Typhoon HIL recommends the ring, so they get it too

import { CHASSIS, parallelOk, parallelNames, chainLimit, hilOk, hostsFor, worksWith, ioRows, ioOf, isHost, isRemoteIo, missing, tooFew } from './fits.js';
import { TYPES, TYPE_NAMES, cardsOf, reachOf } from './channels.js';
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
  c.parallel = c.parallel ?? [];
  c.cables = { open: c.cables?.open ?? [] };
  for (const it of c.items) delete it.hilcore;       // older setups carry choices the app no longer has
  return keepInChains(c, id => ids.has(id));
}

const isOpen = (cfg, chain) => !!cfg.cables?.open?.includes(chain[0]);
/** Is this chain closed into a ring? From three devices on it is, unless the visitor opened it. */
export const isRing = (cfg, chain) => chain.length >= 3 && !isOpen(cfg, chain);
/** The paralleling cables of a chain: [[from, to]], each from HSSL1 of the one to HSSL2 of the other. In a ring the last one closes it. */
export const chainLinks = (cfg, chain) => chain.map((id, i) => [id, chain[(i + 1) % chain.length]]).slice(0, isRing(cfg, chain) ? undefined : -1);

/** Give `c` these chains: [{ ids, open }]. One device alone is no chain. Changes `c` and returns it. */
function setChains(c, chains) {
  const all = chains.filter(x => x.ids.length > 1);
  c.parallel = all.map(x => x.ids);
  c.cables = { open: all.filter(x => x.open).map(x => x.ids[0]) };
  return c;
}
const chainsOf = (cfg) => cfg.parallel.map(ids => ({ ids, open: isOpen(cfg, ids) }));
/** Take the devices that fail `test` out of the chains. What was open stays open, also when its first device goes. */
const keepInChains = (c, test) => setChains(c, chainsOf(c).map(x => ({ ...x, ids: x.ids.filter(test) })));

/** Close or open the ring of the chain that starts with `firstId` (3 or more devices). */
export function setRing(cfg, firstId, closed) {
  const ch = cfg.parallel.find(x => x[0] === firstId);
  if (!ch || ch.length < 3) return { error: 'Only a chain of three or more devices can be closed into a ring.' };
  const c = clone(cfg);
  c.cables = { open: (c.cables?.open ?? []).filter(id => id !== firstId) };
  if (!closed) c.cables.open.push(firstId);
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

/** The catalogue row of an item in the rack; a shelf counts as what it carries. */
const rowOf = (lib, it) => lib.products.get(it.carries ?? it.product) ?? null;
/** The catalogue row of the HIL device or Remote IO that `it` is, or null when nothing can plug into it. */
export function hostOf(lib, it) { const p = rowOf(lib, it); return isHost(lib, p) ? p : null; }
/** The product an item stands for in "Needs this too". */
export const productOf = (it) => it.system ?? it.carries ?? it.product;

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

/**
 * The product a HIL Connect with these cards ({ A..H: card id }) is sold as in one piece: a ready-made one that has a part number of
 * its own (the Universal). -> { id, name: of the configuration }, or null: the chassis and its cards, one by one.
 */
export function wholeConnect(lib, cards) {
  const conf = lib.hc.configurations.find((c) => Object.keys(c.slots).every((s) => c.slots[s] === cards[s])), id = conf && `hil-connect-${conf.id}-configuration-with-8-modules`;
  return id && lib.product(id) ? { id, name: conf.name } : null;
}

/** Can this unit be cabled to a HIL device's IO rows? A HIL Connect or a HIL Compatible device. */
function takesIo(lib, it) {
  const id = it.carries ?? it.product, p = lib.product(id);
  return p?.model === CHASSIS || p?.kind === 'hil-compatible' || !!lib.units.compatibles[id];
}

/**
 * The name of a HIL Connect: the kind comes first, "e-Drive HIL Connect". A ready-made one keeps that name only while its
 * cards are unchanged; after any change it is a "Custom HIL Connect". A name the visitor gave is shown exactly as typed.
 * In a setup, `label` holds that own name, or one of the app's words below. Older saved setups and links also say "Universal, changed".
 */
export function hcName(lib, it) {
  const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
  if (it.label === 'empty') return 'Empty HIL Connect';
  if (it.label) return madeUpName(it.label) ? 'Custom HIL Connect' : it.label;
  return conf ? `${conf.name} HIL Connect` : 'HIL Connect';
}
/** Is this label a word of the app's own, and not a name the visitor gave? */
export const madeUpName = (label) => /^(custom|empty)$|, changed$/.test(label ?? '');

/** Display name, as the rack list and the messages use it. */
export function itemName(lib, it) {
  const p = lib.product(it.product);
  if (!p) return it.product;
  if (it.system && lib.details?.systems[it.system]) return lib.details.systems[it.system].name;
  if (p.model === CHASSIS) {
    if (it.product !== 'hil-connect-chassis') return p.name;       // a product an admin added, drawn with the empty chassis
    return hcName(lib, it);
  }
  if (it.carries) return `${lib.product(it.carries)?.name ?? it.carries} on a rack shelf`;
  return p.name;
}

/**
 * Can the height of this product be set by an admin? Only of a unit with rack ears of its own.
 * Not the HIL Connect, whose cards are built around its height, and not what stands on a shelf, whose height is worked out.
 */
export function heightIsFree(lib, productId) {
  const p = lib.product(productId), d = p?.model && p.model !== CHASSIS && p.kind !== 'rack' ? lib.desc(p.model) : null;
  return !!d?.rack_units && !onShelf(lib, productId);
}

/**
 * Height in rack units, or null when the size isn't known.
 * A plain box has its own height. A 3D model brings one in its description file, and an admin can make the product taller
 * (`specs.units`), never shorter: the model would stand in the unit above.
 */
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
  if (!d.rack_units) return null;
  const set = p.model === CHASSIS ? null : lib.products?.get(it.product)?.specs?.units;
  return Math.max(d.rack_units, set ?? 0);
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
  const id = it.carries ?? it.product, p = lib.product(id), name = itemName(lib, it);
  const sys = it.system ? lib.details?.systems[it.system] : null;
  if (sys) return { rows: 1, rule: it.system };                    // negotiated: a Universal HIL Connect
  if (p?.model === CHASSIS) return { rows: 1, rule: id };
  if (isRemoteIo(lib, lib.products.get(id))) return { reason: `${name} brings IO rows of its own. It connects to the HIL device over the network, through a network switch.` };
  if (takesIo(lib, it)) {
    const row = lib.products.get(id), c = lib.units.compatibles[id] ?? { system: name, io_requirements: '-' }, rows = ioRows(lib, row);
    if (rows == null) return { reason: `How many IO rows ${name} needs isn't known yet, so it can't be connected.` };
    if (!rows) {
      if (row.specs?.rows == null && c.io_requirements && /row/i.test(c.io_requirements)) {
        return { reason: `${name} takes no IO rows itself: it belongs to ${c.system}. Connect that system's IO unit instead.` };
      }
      return { reason: `${c.system} doesn't use HIL IO rows (${c.io_requirements === '-' ? 'no IO requirement listed' : c.io_requirements}).` };
    }
    return { rows, rule: id };
  }
  return { reason: `Only a HIL Connect or a HIL Compatible® device can be connected to a HIL device; ${name} can't.` };
}

/**
 * Do the cards of HIL Connect `it` reach further than an IO row of `host` does? -> null, or what to tell the visitor.
 * It never forbids the cable: Typhoon connects a HIL Connect to a HIL101 or HIL404 too, and only a part of its channels is used.
 */
export function fewChannels(lib, it, host) {
  if (it.system || lib.product(it.product)?.model !== CHASSIS || !lib.channels) return null;      // a negotiated system is checked by its maker
  return tooFew(lib, reachOf(cardsOf(it, lib), lib.channels), host, 'the cards go');
}

/** Connection rules: may unit `fromId` connect to HIL device or Remote IO `toId`? -> null or the reason. */
export function checkConnect(lib, cfg, fromId, toId) {
  const a = find(cfg, fromId), b = find(cfg, toId);
  if (!a || !b) return 'Pick two units in the rack.';
  const na = itemName(lib, a), nb = itemName(lib, b);
  const need = ioNeed(lib, a);
  if (need.reason) return need.reason;
  const hil = hostOf(lib, b);
  if (!hil) return `${nb} is not a HIL device. Connect ${na} to a HIL simulator such as a HIL606.`;
  const label = hil.name;
  const cur = cfg.connections.find(k => k.from === fromId);
  if (cur) return cur.to === toId ? `${na} is already connected to ${nb}.` : `${na} is already connected to ${itemName(lib, find(cfg, cur.to))}. Remove that connection first.`;
  const rule = lib.products.get(need.rule);
  if (rule && !hilOk(lib, rule, hil)) {
    const with_ = worksWith(lib, need.rule);
    return with_.length ? `${rule.name} works only with ${list(with_)}, not with ${label}.` : `${rule.name} can't be connected to a HIL device.`;
  }
  const total = ioOf(lib, hil).rows;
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
  if (ca && ca === cb) {
    // the two ends of an open chain: one more cable closes the ring
    if (ca.length >= 3 && isOpen(cfg, ca) && [aId, bId].every(id => id === ca[0] || id === ca.at(-1))) return null;
    return `These two ${la === lb ? la : 'devices'} are already in the same chain.`;
  }
  // everyone in the first chain must go with everyone in the second
  const productOf = (id) => { const it = find(cfg, id); return it.carries ?? it.product; };
  for (const x of ca ?? [aId]) for (const y of cb ?? [bId]) {
    const px = productOf(x), py = productOf(y);
    if (parallelOk(lib, px, py)) continue;
    const nx = lib.product(px).name, can = parallelNames(lib, px);
    return `${nx} and ${px === py ? `another ${nx}` : lib.product(py).name} can't be paralleled. ${can.length ? `${nx} connects with ${list(can)}.` : `${nx} doesn't connect with other HIL devices.`}`;
  }
  const members = [...(ca ?? [aId]), ...(cb ?? [bId])];
  const max = chainLimit(lib, members.map(productOf));
  if (members.length > max) return `This chain holds at most ${max} devices; joining these would make ${members.length}.`;
  // In an open chain the visitor decides about every cable, so a device in its middle has no plug left. A ring makes room by itself.
  for (const [id, ch] of [[aId, ca], [bId, cb]]) {
    if (ch && isOpen(cfg, ch) && id !== ch[0] && id !== ch.at(-1)) return `Both paralleling plugs of ${itemName(lib, find(cfg, id))} (U${find(cfg, id).unit}) are in use. Take one of its cables off first.`;
  }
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
  return { cfg: keepInChains(c, x => x !== id) };
}

/** Replace an item's fields (HIL Connect configuration), keeping its id and place. When its HIL device does not go with the new content, the cable comes off. -> {cfg, off?: why} or {error} */
export function replaceItem(lib, cfg, id, fields) {
  const c = clone(cfg), i = c.items.findIndex(x => x.id === id);
  if (i < 0) return { error: 'That item is no longer in the rack.' };
  c.items[i] = { id, product: c.items[i].product, unit: c.items[i].unit, ...clone(fields) };
  const k = c.connections.find(x => x.from === id);
  if (!k) return { cfg: c };
  const free = disconnect(c, id).cfg, off = checkConnect(lib, free, id, k.to);
  return off ? { cfg: free, off } : { cfg: c };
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

/**
 * Join two HIL devices, with all that is paralleled with them already. Three or more become a ring. Where the visitor took a cable off before, only the
 * one cable between these two is added; between the two ends of such a chain it closes the ring.
 */
export function parallel(lib, cfg, aId, bId) {
  const why = checkParallel(lib, cfg, aId, bId);
  if (why) return { error: why };
  const ca = chainOf(cfg, aId) ?? [aId], cb = chainOf(cfg, bId) ?? [bId];
  if (ca.includes(bId)) return setRing(cfg, ca[0], true);
  const open = isOpen(cfg, ca) || isOpen(cfg, cb), rest = chainsOf(cfg).filter(x => x.ids !== ca && x.ids !== cb);
  let ids = [...ca, ...cb];
  if (open) {
    // a ring that joins an open chain opens beside the device that was picked
    const from = (ch, id) => { const i = ch.indexOf(id); return i === ch.length - 1 ? [...ch].reverse() : [...ch.slice(i), ...ch.slice(0, i)]; };
    ids = ca.at(-1) === aId ? [...ca, ...from(cb, bId)] : [...from(cb, bId).reverse(), ...from(ca, aId)];
  }
  return { cfg: setChains(clone(cfg), [...rest, { ids, open }]) };
}

/** Take one paralleling cable off, the one between these two. A ring becomes an open chain; an open chain falls into two parts. */
export function cutParallel(cfg, aId, bId) {
  const ch = chainOf(cfg, aId), i = ch ? chainLinks(cfg, ch).findIndex(([a, b]) => (a === aId && b === bId) || (a === bId && b === aId)) : -1;
  if (i < 0) return { error: 'That cable is no longer in the rack.' };
  const head = ch.slice(0, i + 1), tail = ch.slice(i + 1);
  const parts = isRing(cfg, ch) ? [[...tail, ...head]] : [head, tail];
  return { cfg: setChains(clone(cfg), chainsOf(cfg).flatMap(x => (x.ids === ch ? parts.map(ids => ({ ids, open: true })) : [x]))) };
}

// ---------- cables: by themselves, and with the cable button ----------

/** Does this unit need an IO cable to a HIL device, and do we know how it connects? */
export function needsIo(lib, it) { return !ioNeed(lib, it).reason; }

/** Can anything be cabled to this unit at all? Such units get the cable button. */
export function canCable(lib, it) { return !!hostOf(lib, it) || needsIo(lib, it); }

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
  const ha = hostOf(lib, a), hb = hostOf(lib, b);
  if (ha && hb) return { error: `${itemName(lib, da ? b : a)} connects over the network, through a network switch. It takes no IO cable.` };
  const [from, to] = ha ? [bId, aId] : [aId, bId];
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
 * Add a unit together with its IO cables. A unit that needs one goes to the nearest HIL device with a free row, and to a
 * Remote IO only when no HIL device has one. Where every channel works goes before what is nearest. A new HIL device or Remote IO takes the units that still wait, the nearest first. `leave`: ids of units whose cable the visitor took off,
 * so they stay without one. -> {cfg, id, cabled: [ids of the units at the other end], because: the unit that needed a deeper rack, or null} or {error}
 */
export function addCabled(lib, cfg, cand, leave = new Set()) {
  const r = addItem(lib, cfg, cand);
  if (r.error) return r;
  let c = r.cfg;
  const it = find(c, r.id), cabled = [];
  const best = (units, few) => { const all = nearest(units); return [...all.filter(o => !few(o)), ...all.filter(few)]; };
  const nearest = (units) => [...units].sort((a, b) => gapBetween(lib, it, a) - gapBetween(lib, it, b) || a.unit - b.unit);
  if (hostOf(lib, it)) {
    for (const u of best(waiting(lib, c), o => fewChannels(lib, o, hostOf(lib, it)))) {
      if (leave.has(u.id)) continue;
      const k = connect(lib, c, u.id, it.id);
      if (!k.error) { c = k.cfg; cabled.push(u.id); }
    }
  } else if (needsIo(lib, it)) {
    const near = best(c.items.filter(o => hostOf(lib, o)), o => fewChannels(lib, it, hostOf(lib, o)));
    for (const h of [...near.filter(o => deviceName(lib, o)), ...near.filter(o => !deviceName(lib, o))]) {
      const k = connect(lib, c, it.id, h.id);
      if (!k.error) { c = k.cfg; cabled.push(h.id); break; }
    }
  }
  return { cfg: c, id: r.id, cabled, because: r.because };
}

/**
 * What a setup still misses, in words: [{ text, add?: product id }]. `add`: it can be put in the rack.
 * A rack that somebody saved, or that an admin's new rule catches, keeps its units; the visitor is told.
 */
export function advice(lib, cfg) {
  const ids = [...new Set(cfg.items.map(productOf))], name = (id) => lib.product(id)?.name ?? id, out = [];
  for (const { id, needs } of missing(lib, ids)) {
    const p = lib.products.get(needs), can = !p.hidden && fitsARack(lib, asCandidate(lib, needs));
    out.push({ text: `${name(id)} also needs ${name(needs)}.${can ? '' : ' Mention it in your quote request.'}`, ...(can ? { add: needs } : {}) });
  }
  return out;
}
/** A product as it goes into the rack: a desk device brings its shelf. */
export const asCandidate = (lib, id) => (onShelf(lib, id) ? { product: SHELF, carries: id } : { product: id });

/** Problems of a loaded configuration (connections and chains re-checked). */
export function validate(lib, cfg) {
  const out = [];
  let c = { ...cfg, connections: [], parallel: [], cables: { open: [] } };
  for (const k of cfg.connections) {
    const why = checkConnect(lib, c, k.from, k.to);
    if (why) out.push(`Connection left out: ${why}`);
    else c = { ...c, connections: [...c.connections, k] };
  }
  for (const ch of cfg.parallel) {
    let last = ch[0];                    // each device goes behind the last one that fits, so the order stays
    for (const id of ch.slice(1)) {
      const why = checkParallel(lib, c, last, id);
      if (why) { out.push(`Paralleling left out: ${why}`); continue; }
      c = parallel(lib, c, last, id).cfg;
      last = id;
    }
  }
  const chains = c.parallel.map(ids => ({ ids, open: isOpen(cfg, ids) }));
  return { cfg: setChains({ ...cfg, connections: c.connections }, chains), problems: out };
}
