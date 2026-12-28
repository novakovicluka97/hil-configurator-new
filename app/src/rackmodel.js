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
//   cables:      { ioVariant: 'with_housing' | 'without_housing', rings: [first itemId of a closed chain], routing: 'tidy' | 'shortest' }

export const SHELF = 'rack-shelf-1u';
const CHASSIS = 'HILConnect_chassis';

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
  c.cables = { ioVariant: c.cables?.ioVariant === 'without_housing' ? 'without_housing' : 'with_housing', rings: c.cables?.rings ?? [],
    routing: c.cables?.routing === 'shortest' ? 'shortest' : 'tidy' };
  return pruneRings(c);
}

/** A ring stays closed only while its chain still starts with the same device and has 3 or more. */
function pruneRings(c) {
  if (!c.cables) return c;
  c.cables.rings = [...new Set(c.cables.rings)].filter(id => c.parallel.some(ch => ch[0] === id && ch.length >= 3));
  return c;
}

/** IO cable sets with or without housing. */
export function setIoVariant(cfg, variant) {
  const c = clone(cfg);
  c.cables = { ...(c.cables ?? { rings: [] }), ioVariant: variant };
  return { cfg: c };
}

/** Ribbon routing: 'tidy' (through free rack units when clear) or 'shortest' (hanging in front). */
export function setRouting(cfg, routing) {
  const c = clone(cfg);
  c.cables = { ...(c.cables ?? { ioVariant: 'with_housing', rings: [] }), routing };
  return { cfg: c };
}

/** Close or open the ring of the chain that starts with `firstId` (3 or more devices). */
export function setRing(cfg, firstId, closed) {
  const ch = cfg.parallel.find(x => x[0] === firstId);
  if (!ch || ch.length < 3) return { error: 'Only a chain of three or more devices can be closed into a ring.' };
  const c = clone(cfg);
  c.cables = c.cables ?? { ioVariant: 'with_housing', rings: [] };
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

/** HIL device model name of an item ("HIL606"), or null; a shelf counts as what it carries. */
export function deviceName(lib, it) {
  const id = it.carries ?? it.product, p = lib.product(id);
  return p && lib.rules.hil_devices[p.name] ? p.name : null;
}

export function isDeskDevice(lib, name) { return lib.rules.hil_devices[name]?.mounting === 'desk'; }

export function deskDevices(lib) {
  return Object.keys(lib.rules.hil_devices).filter(n => isDeskDevice(lib, n));
}

/** Third-party unit drawn as a generic box, or null. */
export function genericBox(lib, productId) { return lib.units.third_party[productId] ?? null; }

/** Display name, as the rack list and the messages use it. */
export function itemName(lib, it) {
  const p = lib.product(it.product);
  if (!p) return it.product;
  if (it.system && lib.details?.systems[it.system]) return lib.details.systems[it.system].name;
  if (p.model === CHASSIS) {
    const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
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
    if (!isDeskDevice(lib, dn)) return `Only desk devices (${list(deskDevices(lib))}) go on a rack shelf; ${dn} mounts directly in the rack.`;
    if (notPlaceable(lib, cand.carries)) return `${dn} can't be placed yet: model not yet available.`;
  } else {
    const dn = deviceName(lib, cand);
    if (dn && isDeskDevice(lib, dn)) return `${dn} is a desk device. In a rack it needs a shelf: add ${dn} from the product list, it comes with one.`;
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
  if (sys) return { rows: 1, compat: { system: sys.name, hil_devices: sys.hil_devices } };   // negotiated: a Universal HIL Connect
  if (p?.model === CHASSIS) return { rows: 1, compat: null };
  if (p?.kind === 'hil-compatible') {
    const c = lib.units.compatibles[it.product];
    if (!c) return { reason: `${name} isn't in the list of HIL Compatible® devices, so how it connects isn't known.` };
    if (!c.takes_io) {
      if (c.io_requirements && /row/i.test(c.io_requirements)) {
        return { reason: `${name} takes no IO rows itself: it belongs to ${c.system}. Connect that system's IO unit instead.` };
      }
      return { reason: `${c.system} doesn't use HIL IO rows (${c.io_requirements === '-' ? 'no IO requirement listed' : c.io_requirements}).` };
    }
    return { rows: c.rows, compat: c };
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
  const cur = cfg.connections.find(k => k.from === fromId);
  if (cur) return cur.to === toId ? `${na} is already connected to ${nb}.` : `${na} is already connected to ${itemName(lib, find(cfg, cur.to))}. Remove that connection first.`;
  // a HIL device that counts as another for compatibility lists (units.json compatibility_aliases)
  const asName = lib.units.compatibility_aliases?.[dn] ?? dn;
  if (need.compat && !need.compat.hil_devices.includes(dn) && !need.compat.hil_devices.includes(asName)) {
    return `${need.compat.system} works only with ${list(need.compat.hil_devices)}, not with ${dn}.`;
  }
  const total = lib.rules.hil_devices[dn].io_rows;
  const used = rowsUsed(cfg, toId);
  if (used.length + need.rows > total) {
    const users = list([...new Set(used.map(u => itemName(lib, find(cfg, u.from))))]);
    if (need.rows === 2) return `${na} needs two IO rows. ${dn} has ${total}${used.length ? `, and ${users} already uses ${used.length === 1 ? 'one' : 'them'}` : ''}.`;
    if (total === 1) return `${dn} has one IO row, and ${users} already uses it.`;
    return `Both IO rows of this ${dn} are in use (${users}).`;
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
  const ca = chainOf(cfg, aId), cb = chainOf(cfg, bId);
  if (ca && ca === cb) return `These two ${da === db ? da : 'devices'} are already in the same chain.`;
  const H = lib.rules.hil_devices;
  if (H[da].paralleling_group !== H[db].paralleling_group) {
    return `${da} and ${db} can't be paralleled: only devices of the same model, or HIL506 and HIL606 mixed.`;
  }
  const members = [...(ca ?? [aId]), ...(cb ?? [bId])];
  const max = Math.min(...members.map(id => H[deviceName(lib, find(cfg, id))].max_in_chain));
  if (members.length > max) return `A ${H[da].paralleling_group} chain holds at most ${max} devices; joining these would make ${members.length}.`;
  return null;
}

// ---------- edits: each returns {cfg} or {error} ----------

export function addItem(lib, cfg, cand) {
  const why = checkPlace(lib, cfg, cand);
  if (why) return { error: why };
  const c = clone(cfg), it = { id: newId(c), ...clone(cand) };
  c.items.push(it);
  return { cfg: c, id: it.id };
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
