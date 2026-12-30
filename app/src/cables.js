// Cables, planned from the connections the user made. Pure data, no three.js.
// Every cable runs between two port positions from the description files; the
// route is a list of waypoints in the rack's millimetre frame (x right, y back
// from the ear plane, z up), smoothed into a curve by the drawing code
// (cabledraw.js) and by `sampleRoute` here, which also gives the routed length.
//
//   planCables(lib, cfg, layout, desk) -> { cables, items, notes, network }
//   desk: where the things beside the rack take a cable (scenery.js): { pc: {x, y, z}, switchPort(i) -> [x, y, z] }
//   cables: [{ id, type: 'io'|'par'|'pc', from, to, ends: [itemId, itemId|null],
//              label, route: [{p:[x,y,z], w?:[x,y,z]}], cut?, radius?, lengthM, product, productName, setKey?,
//              plugs? (ribbons: [{p, face}], where a plug sits on a connector), heads? (round cables: draw a connector at both ends) }]
//           `cut`: only on a cable that leaves the rack (`to` is null): its route while the desk is hidden, down to the
//           bottom of the rack and no further. null: then there is nothing to draw.
//   items:  [{ product, name, qty, lengthM }]   cable products for the parts list
//   network: { switches, own, needed, available, overflow, message? }. `own`: how many ports the visitor's own switch needs, 0 for none
//   notes:  plain sentences (too long, ports guessed, ...)
import { roomBehind } from './racks.js';
import { deviceName, hostOf, itemName, isRing, chainLinks } from './rackmodel.js';

const RIBBON_W = 81;              // mm: 64 wires, 1.27 mm apart

/**
 * Where round cables may run in a rack, in mm. The detailed racks say it in their description file (cable_...); the numbers
 * here are for the older ones. Up and down go at the back, in the side channels. `forward`: the lane (|x|) from back to front,
 * outside the rails. `past`: just behind the rear rails. A cable goes straight back to there before it turns sideways,
 * so it never crosses a rail; 0 where the rear rails stand far behind the devices and the cable turns in front of them.
 */
function lanesOf(d) {
  const rails = d?.rear_rails?.y_mm ?? [454, 494], own = d?.cable_back_y_mm != null, loom = d?.cable_loom_x_mm ?? -276;
  return { channel: d?.cable_channel_x_mm ?? 288, loom, back: d?.cable_back_y_mm ?? 385,
    forward: d?.cable_forward_x_mm ?? Math.abs(loom), past: own ? rails[1] + 12 : 0 };
}
let L = lanesOf(null);            // the lanes of the rack being planned (planCables sets them)

// How far a ribbon's plug stands out from the connector's face. The ribbon leaves from the back of the plug.
const OUT = 36.3;
const exitF = (a) => [a[0], a[1] - OUT, a[2]];          // a front connector
const exitR = (b) => [b[0], b[1] + OUT, b[2]];          // a rear one
const STEP = 5;                   // mm, sampling

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const list = (xs) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

// ---------- ports ----------

/** The part of a layout item that carries `portName`: {desc, pos} */
function partWith(lib, item, portName) {
  for (const part of item.parts ?? []) {
    const d = lib.desc(part.model);
    const all = [...(d?.front_ports ?? []), ...(d?.back_ports ?? [])];
    if (all.some(p => p.name === portName)) return { desc: d, pos: part.pos };
  }
  return null;
}

/** Port centre in the rack frame and its face ('front' | 'rear'), or null. */
export function portPos(lib, item, portName) {
  const pw = partWith(lib, item, portName);
  if (!pw) return null;
  const p = [...pw.desc.front_ports ?? [], ...pw.desc.back_ports ?? []].find(q => q.name === portName);
  const c = p.center_mm;
  return { p: add(pw.pos, [c.x, c.y, c.z]), face: /back|rear/.test(p.face) ? 'rear' : 'front', size: p.size_mm };
}

function hasPort(lib, item, name) { return !!partWith(lib, item, name); }

/** The cards of a HIL Connect that have a network socket: [{ slot, p }], where that socket is. */
function networkCards(lib, item) {
  if (!item.cards) return [];
  return Object.keys(item.cards).flatMap((slot, i) => { const part = item.parts[i + 1], q = lib.desc(part?.model)?.back_ports?.find(x => x.name === 'Port_Ethernet'); return q ? [{ slot, p: add(part.pos, [q.center_mm.x, q.center_mm.y, q.center_mm.z]) }] : []; });
}

/** The IO cable sets for a HIL device (`key`: its name in the rules): { length in m: product id }. Nobody chooses: a HIL101 and a HIL404 take the ones without housing (rules.json). */
export const ioCableSets = (rules, key) => { const io = rules.io_connection; return io.cable_variants[io.variant_by_device?.[key] ?? io.default_variant]; };

/** HIL device connectors of IO row `row` (1 = lower, 2 = upper; rules.json row_order). */
function deviceIoPorts(lib, item, row) {
  if (hasPort(lib, item, 'Conn_Analog_Lower')) {
    const s = row === 1 ? 'Lower' : 'Upper';
    return { analog: `Conn_Analog_${s}`, digital: `Conn_Digital_${s}`, rowName: row === 1 ? 'lower row' : 'upper row' };
  }
  return { analog: 'Conn_Analog', digital: 'Conn_Digital', rowName: 'IO row' };
}

/** HSSL1 (lower cage) and HSSL2 (upper cage) from the one Port_HSSL entry. */
function hsslPorts(lib, item) {
  const h = portPos(lib, item, 'Port_HSSL');
  if (!h) return null;
  const dz = (h.size?.z ?? 25) / 4;
  return { hssl1: add(h.p, [0, 0, -dz]), hssl2: add(h.p, [0, 0, dz]) };
}

// ---------- routes ----------

const wp = (p, w) => (w ? { p, w } : { p });

// ---------- ribbons (HIL IO cables) ----------
//
// Nobody chooses how a ribbon runs: it always takes the shortest clean way. A connection is two ribbons side by side, analog and
// digital, and they go the same way. They never change sides: a unit with its connectors at the back has analog on the same side of the
// rack as the HIL device has it in front (seen from the front: analog left, digital right). A new model has to have them so too; its
// description file says where they are (Conn_Analog..., Conn_Digital...).
//   front plug to front plug   flat and straight along the front, over the panels in between (nothing on them sticks out as far as a plug)
//   front plug to rear plug    along the front to the gap right above or below the HIL device, through it to the back, and along the back.
//                              Of the two gaps it takes the one that gives the shorter cable and has nothing in the way.
// A gap is a free rack unit, or the seam between two units that touch: a ribbon is thin enough for it.
//
// Ribbons that pass each other lie in layers. A run is the stretch of a ribbon along the front or the back: [z, z], and at both ends it
// turns in, to a plug or a gap. Where a run passes the end of another it must be the outer one. When two runs each pass one end of
// the other, they have to change places on the way. In the same lane they would cut through each other there, so one of them steps
// aside: every run has a straight lane, in line with the plugs, and a side lane beside it, still in front of the panels. It is in the
// side lane by the time they change places, and comes back to its plug after that.
// All ribbons of a rack are planned together (planRibbons): which IO row of a HIL device goes to which unit, which gap, and which lane.
// It looks for no blocked way first, then no cut, then few ribbons in the side lane, then short cables. As a rule the unit above a HIL
// device then gets the upper row and the unit below it the lower one.

const LAYER = 6;                  // mm between two layers
const OFF_PLUG = 3;               // how far the innermost layer runs from the backs of the plugs
const BEHIND = 26;                // how far a ribbon runs behind the back of its plug: a loose turn, not a sharp fold
const PASS = 16;                  // how far it stays from what it passes at the back
const SIDE = 149;                 // the side lane: the middle of the ribbon, left or right of the middle of the rack. It ends before the rails
/** The ways a run can use the side lane: not at all, or [from, to] as shares of its length, and the height it takes to change lanes. The later ones cost more. */
const LANES = [null, [0, 1, 90], [0, 0.5, 90], [0.5, 1, 90], [0, 1, 50], [0, 0.5, 50], [0.5, 1, 50], [0, 1, 34]];
const inside = (run, z) => z > Math.min(...run) + 0.5 && z < Math.max(...run) - 0.5;

/** Do two runs change places on their way? Each of them has to pass outside one end of the other. */
const cross = (p, q) => q.some((e) => inside(p, e)) && p.some((e) => inside(q, e));

/** At height z, does run p pass outside run q? `swap`: where they change places, if they do. */
function outside(p, q, z, swap) {
  const mine = q.filter((e) => inside(p, e)), its = p.filter((e) => inside(q, e));
  if (!mine.length) return false;
  if (!its.length) return true;                                   // p reaches past q
  return (z - swap) * (mine[0] - swap) > 0;
}

/**
 * One side of the rack, front or back. `runs`: [[z, z], or null for a ribbon that is not there]. `lanes`: for each run a number of LANES.
 * `loose(i)`: which end of a run is a gap (0 or 1; null: none). A ribbon can change lanes inside the gap, on its way from front to back, so there it may start or end in the side lane.
 * -> { cuts: the pairs that cut through each other, outer(i, j, z): does i pass outside j there?, out(i, z): 0 in line with the plugs, 1 in the side lane, deepest: most layers }
 */
function side(runs, lanes, loose) {
  const swaps = new Map();
  const out = (i, z) => {
    const r = runs[i], way = r && LANES[lanes[i]];
    if (!way) return 0;
    const a = r[0] + (r[1] - r[0]) * way[0], b = r[0] + (r[1] - r[0]) * way[1], h = Math.min(way[2], Math.abs(b - a) * 0.45);
    const free = loose(i), da = free === 0 && way[0] === 0 ? Infinity : Math.abs(z - a), db = free === 1 && way[1] === 1 ? Infinity : Math.abs(z - b);
    const k = Math.min(1, Math.max(0, (Math.min(da, db) - 8) / Math.max(1, h - 8))) * ((z - a) * (z - b) <= 0);
    return k * k * (3 - 2 * k);
  };
  const beside = (i, j, z) => Math.abs(out(i, z) - out(j, z)) > 0.99;
  const cuts = [];
  runs.forEach((p, i) => runs.forEach((q, j) => {
    if (j <= i || !p || !q || !cross(p, q)) return;
    // they change places in the middle of the longest stretch where they lie beside each other, between the two ends that pass each other
    const e = p.find((z) => inside(q, z)), stop = q.find((z) => inside(p, z)), n = Math.max(2, Math.ceil(Math.abs(stop - e) / 6));
    let from = null, best = [0, 0.5];
    for (let k = 1; k <= n; k++) {
      const yes = k < n && beside(i, j, e + (stop - e) * k / n);
      if (yes) from ??= k; else if (from !== null) { if (k - from > best[0]) best = [k - from, (from + k - 1) / 2 / n]; from = null; }
    }
    if (best[0] < 2) cuts.push([i, j]);
    swaps.set(i * 100 + j, e + (stop - e) * best[1]);
  }));
  // two runs that lie fully beside each other need no layers, a little before and after as well
  const outer = (i, j, z) => i !== j && !!runs[i] && !!runs[j] && outside(runs[i], runs[j], z, swaps.get(Math.min(i, j) * 100 + Math.max(i, j))) && !(beside(i, j, z) && beside(i, j, z - 14) && beside(i, j, z + 14));
  const layer = (i, z, seen) => runs.reduce((d, _, j) => (seen.includes(j) || !outer(i, j, z) ? d : Math.max(d, 1 + layer(j, z, [...seen, j]))), 0);
  /** The most layers anywhere, looked for closely. */
  const most = () => Math.max(0, ...runs.flatMap((r, i) => (r ? Array.from({ length: Math.ceil(Math.abs(r[1] - r[0]) / 10) + 1 }, (_, n) => layer(i, r[0] + Math.sign(r[1] - r[0]) * Math.min(n * 10, Math.abs(r[1] - r[0])), [i])) : [])));
  return { cuts, outer, out, most, get deepest() { return Math.max(0, ...runs.flatMap((r, i) => (r ? runs.flatMap((q) => (q ? q.filter((z) => inside(r, z)).map((z) => layer(i, z, [i])) : [])) : []))); } };
}

/** The depth of every run at every height: (i, z) => mm. `own(i, z)`: the depth run i needs by itself; `step`: from a run to the one outside it. */
function depths(n, outer, own, step) {
  const at = (i, z, seen) => { let d = own(i, z); for (let j = 0; j < n; j++) if (!seen.includes(j) && outer(i, j, z)) d = Math.max(d, at(j, z, [...seen, j]) + step); return d; };
  return (i, z) => at(i, z, [i]);
}

/** Points from height z0 to z1, close enough together to keep the smoothed curve in line. `x(z)`, `y(z)`: where it is there. */
function upright(x, y, z0, z1) {
  const n = Math.max(1, Math.round(Math.abs(z1 - z0) / 14));
  return Array.from({ length: n + 1 }, (_, i) => { const z = z0 + (z1 - z0) * i / n; return wp([x(z), y(z), z], X); });
}
/** From x to the side lane on the same side of the rack. f: 0 not at all, 1 all the way. */
const aside = (x, f) => x + (Math.sign(x) * SIDE - x) * f;

/** Front plug to front plug: one turn, flat and straight, one turn. `f(z)`: how far it is in the side lane there. */
function alongFront(a, b, y, f) {
  const A = exitF(a), B = exitF(b), s = Math.sign(B[2] - A[2]) || -1, x = (z) => aside(A[0] + (B[0] - A[0]) * Math.min(1, Math.max(0, (z - A[2]) / ((B[2] - A[2]) || 1))), f(z));
  return [wp(A, X), ...upright(x, y, A[2] + s * 9, B[2] - s * 9), wp(B, X)];
}

/**
 * Front plug to rear plug through a gap at height z, straight from front to back. `y`, `yb`: the depths in front and behind; `f`, `fb`: how far it is in
 * the side lane there.
 */
function throughGap(a, b, z, seam, y, yb, f, fb) {
  const A = exitF(a), B = exitR(b), s = Math.sign(z - A[2]) || -1, z0 = A[2] + s * 9, z1 = z - s * (seam ? 8 : 14), t = Math.sign(B[2] - z) || -1, x = (h) => aside(A[0], f(h)), xb = (h) => aside(B[0], fb(h));
  const front = s * (z1 - z0) > 12 ? upright(x, y, z0, z1) : [wp([x(z1), y(z1), z1], X)], xf = x(z), xe = xb(z);
  const across = [[20, 0], [70, 0.1], [120, 0.35], [170, 0.65], [220, 0.9], [270, 1], [310, 1]].map(([d, k]) => wp([xf + (xe - xf) * k, d, z], X));
  const r = Math.min(26, Math.abs(B[2] - z) / 2), from = z + t * r, to = B[2] - t * r;       // the turns at the back: as wide as there is room for
  const turn = (h) => (yb(h) > B[1] + BEHIND + 8 ? 10 : r);           // behind a deep unit the corner is sharper, or it would cut through that unit
  const behind = t * (to - from) > 12 ? upright(xb, yb, from, to) : [wp([xb((from + to) / 2), yb((from + to) / 2), (from + to) / 2], X)];
  return [wp(A, X), ...front, wp([xf, -14, z - (seam ? s * 3 : 0)], X), ...across, wp([xe, Math.max(312, yb(from) - turn(from)), z], X), ...behind, wp([B[0], Math.max(B[1] + 6, yb(to) - turn(to)), B[2]], X), wp(B, X)];
}

/** The gaps right below and above a unit: [{ unit (the free rack unit) or null (a seam), z, side: -1|1 }] */
export function gapsNext(lib, cfg, layout, item) {
  const d = lib.desc(cfg.rack), { pitch_mm: pitch, unit1_lower_z_mm: z1 } = d.units, out = [];
  for (const [u, side] of [[item.unit - 1, -1], [item.top + 1, 1]]) {
    if (u < 1 || u > d.rack_units) continue;
    const free = !layout.items.some((it) => it.unit <= u && it.top >= u);
    out.push({ unit: free ? u : null, side, z: free ? z1 + (u - 0.5) * pitch : z1 + (side < 0 ? u : u - 1) * pitch - 0.4 });
  }
  return out;
}

/**
 * Plan every ribbon of the rack. `links`: the connections, [{ to, rows }]; `jobOf(link, row)`: { ends: [[port on the HIL device, port on the unit], ...] for
 * analog and digital, gaps: next to the HIL device }, or null. `behind(z, xs, y)`: the first depth from y on where a ribbon at these places (its middles)
 * meets nothing around height z. `past(jobs)`: how far in front of the rack the ribbons have to run to pass the network cables there. `clear(routes)`: nothing in the way? -> [{ link, row, job, routes, via }]
 * A unit that takes two rows gets lower to lower and upper to upper. One unit alone on a HIL device takes the lower row, as Typhoon does it. Two units share the
 * rows in the way that gives the cleaner picture.
 */
function planRibbons(links, jobOf, behind, doorY, clear, past, farthest) {
  const jobs = new Map(), job = (k, row) => { const id = links.indexOf(k) * 10 + row; if (!jobs.has(id)) jobs.set(id, jobOf(k, row)); return jobs.get(id); };
  const hosts = [...new Set(links.map((k) => k.to))].map((to) => links.filter((k) => k.to === to));
  /** What is to be drawn: one entry per IO row in use. `turn`: do the two units of this host swap rows? */
  const list = hosts.flatMap((own, h) => {
    const count = own.map((k) => k.rows?.length ?? 1), two = own.length === 2 && count.every((n) => n === 1);
    let r = 1;
    return own.flatMap((k, i) => Array.from({ length: count[i] }, () => ({ k, h, row: r++, two })));
  });
  const pick = list.map(() => ({ way: 0, lane: 0, back: 0 })), turn = hosts.map(() => false);
  const rowOf = (e) => (e.two && turn[e.h] ? 3 - e.row : e.row), every = hosts.flatMap((own) => own.flatMap((k) => [1, 2].map((r) => job(k, r)))).filter(Boolean);
  const front = Math.max(frontDepth(every.filter((j) => !pulledOut(j))), past(every)), known = new Map();
  /** The ways of one job, each by itself: { front: run, back: run|null, gap, ok, length } */
  const waysOf = (j) => {
    if (known.has(j)) return known.get(j);
    const [a, b] = j.ends[0], za = exitF(a.p)[2], zb = b.p[2], ways = (b.face === 'front' ? [null] : j.gaps).map((gap) => {
      const w = { gap, front: [za, gap ? gap.z : zb], back: gap ? [gap.z, zb] : null }, routes = draw(j, w, () => -front, (z) => ownBack(j, 0, z), () => 0, () => 0);
      return { ...w, ok: clear(routes), length: Math.max(...routes.map(routeLength)) };
    });
    known.set(j, ways);
    return ways;
  };
  const ownBack = (j, lane, z) => behind(z, j.ends.map(([, q]) => aside(q.p[0], lane)), exitR(j.ends[0][1].p)[1] + BEHIND);
  const draw = (j, w, y, yb, f, fb) => j.ends.map(([p, q]) => (w.gap ? throughGap(p.p, q.p, w.front[1], !w.gap.unit, y, yb, f, fb) : pulledOut(j) ? slanted(p.p, q.p) : alongFront(p.p, q.p, y, f)));
  /** The setup as `pick` and `turn` say it now. */
  const now = () => {
    const all = list.map((e, i) => { const row = rowOf(e), j = job(e.k, row), ways = j && waysOf(j); return { ...e, row, j, i, lane: pick[i].lane, side: pick[i].back, w: ways?.length ? { ...ways[pick[i].way % ways.length] } : null }; }).filter((e) => e.w);
    // Ribbons that share a gap lie above each other in it. From the device above, the lower plug goes on top; from the device below, the upper plug goes lowest.
    for (const z of new Set(all.filter((e) => e.w.gap).map((e) => e.w.gap.z))) {
      const here = all.filter((e) => e.w.gap?.z === z).sort((p, q) => p.w.gap.side - q.w.gap.side || p.w.front[0] - q.w.front[0]), n = here.length, step = here[0].w.gap.unit ? Math.min(16, 30 / Math.max(1, n - 1)) : 1.4;
      here.forEach((e, i) => { const at = z + step * ((n - 1) / 2 - i); e.w.front = [e.w.front[0], at]; e.w.back = [at, e.w.back[1]]; });
    }
    const F = side(all.map((e) => (pulledOut(e.j) ? null : e.w.front)), all.map((e) => e.lane), (i) => (all[i].w.gap ? 1 : null)), B = side(all.map((e) => e.w.back), all.map((e) => e.side), () => 0);
    return { all, F, B };
  };
  const room = -doorY - 3 - front, laneCost = (lane) => (lane ? 1000 + lane * 100 : 0);
  /** How far a ribbon goes back and forth on its way along the back, in mm. */
  const detour = (e, B, i) => { const [a, b] = e.w.back, n = Math.max(1, Math.round(Math.abs(b - a) / 20)); let was = null, sum = 0; for (let k = 0; k <= n; k++) { const z = a + (b - a) * k / n, y = ownBack(e.j, B.out(i, z), z); if (was !== null) sum += Math.abs(y - was); was = y; } return sum; };
  /** How many times two ribbons of the same HIL device pass over each other in front of it. */
  const overlaps = (all) => { let n = 0; all.forEach((p, i) => all.slice(i + 1).forEach((q) => { if (p.h === q.h && Math.min(Math.max(...p.w.front), Math.max(...q.w.front)) - Math.max(Math.min(...p.w.front), Math.min(...q.w.front)) > 2) n++; })); return n; };
  const cost = () => {
    const { all, F, B } = now();
    return all.reduce((n, e, i) => n + (e.w.ok ? 0 : 1e6) + laneCost(e.lane) + laneCost(e.side) + e.w.length + (e.w.back ? 6 * detour(e, B, i) : 0), 0) + (F.cuts.length + B.cuts.length) * 1e5
      + Math.max(0, F.deepest * 4 - room) * 4000 + (F.deepest + B.deepest) * 30 + overlaps(all) * 800;
  };
  // Try one change at a time and keep what is better, until nothing is: first the rows and the gaps, then the lanes as well.
  let best = cost();
  const attempt = (set, undo) => { set(); const c = cost(); if (c < best - 1e-6) { best = c; return true; } undo(); return false; };
  const swapRows = (h) => attempt(() => { turn[h] = !turn[h]; }, () => { turn[h] = !turn[h]; });
  const change = (i, to) => { const was = { ...pick[i] }; return attempt(() => Object.assign(pick[i], to), () => Object.assign(pick[i], was)); };
  /** Swap the rows of a device, and let its ribbons take another gap at the same time: often only the two together are better. */
  const swapBoth = (h) => { const own = list.map((e, i) => i).filter((i) => list[i].h === h), was = own.map((i) => pick[i].way);
    return [1, 2, 3].some((n) => attempt(() => { turn[h] = !turn[h]; own.forEach((i, m) => { if (n >> m & 1) pick[i].way = 1 - was[m]; }); }, () => { turn[h] = !turn[h]; own.forEach((i, m) => { pick[i].way = was[m]; }); })); };
  const twoRows = hosts.map((_, h) => h).filter((h) => list.some((e) => e.h === h && e.two)), rear = list.map((e, i) => i).filter((i) => job(list[i].k, rowOf(list[i]))?.ends[0][1].face === 'rear');
  for (const lanes of [false, true]) {
    for (let pass = 0; pass < 5; pass++) {
      let better = false;
      for (const h of twoRows) better = swapRows(h) || swapBoth(h) || better;
      for (const i of rear) better = change(i, { way: 1 - pick[i].way }) || better;
      if (lanes) for (let i = 0; i < list.length; i++) {
        for (let n = 0; n < LANES.length; n++) {
          if (n !== pick[i].lane) better = change(i, { lane: n }) || better;
          if (rear.includes(i) && n !== pick[i].back) better = change(i, { back: n }) || better;
        }
      }
      if (!better) break;
    }
  }
  // Two that still cut through each other: change both at once, and if that is not enough, a third one with them that crosses either.
  for (const [where, key] of [['F', 'lane'], ['B', 'back']]) for (const third of [false, true]) {
    const { all, [where]: S } = now(), run = (e) => (key === 'lane' ? e.w.front : e.w.back);
    for (const [p, q] of S.cuts) {
      const more = third ? all.filter((e, i) => i !== p && i !== q && run(e) && [p, q].some((k) => cross(run(e), run(all[k])))) : [null];
      for (const e of more) {
        const who = [all[p].i, all[q].i, ...(e ? [e.i] : [])], was = who.map((k) => pick[k][key]);
        let found = null;
        for (let n = 0; n < LANES.length ** who.length; n++) {
          who.forEach((k, m) => { pick[k][key] = Math.floor(n / LANES.length ** m) % LANES.length; });
          const c = cost();
          if (c < best - 1e-6) { best = c; found = who.map((k) => pick[k][key]); }
        }
        who.forEach((k, m) => { pick[k][key] = (found ?? was)[m]; });
        if (found) break;
      }
    }
    if (!now()[where].cuts.length) break;
  }
  const { all, F, B } = now();
  // in front there is only so much room before the door: many layers lie closer together
  const inFront = depths(all.length, F.outer, (i) => (pulledOut(all[i].j) ? frontDepth([all[i].j]) : front), Math.min(LAYER, room / Math.max(1, F.most())));
  const atBack = depths(all.length, B.outer, (i, z) => ownBack(all[i].j, B.out(i, z), z), LAYER);
  return all.map((e, i) => ({ link: e.k, row: e.row, job: e.j, via: e.w.gap?.unit ? [e.w.gap.unit] : null,
    routes: draw(e.j, e.w, (z) => -inFront(i, z), (z) => Math.min(atBack(i, z), farthest), (z) => F.out(i, z), (z) => B.out(i, z)) }));
}

/** How far in front of the rack the innermost ribbon runs. Depths count outwards: in front of the rack that is -y. */
const frontDepth = (jobs) => OFF_PLUG - Math.min(0, ...jobs.flatMap((j) => j.ends.flat()).filter((e) => e.face === 'front').map((e) => exitF(e.p)[1]));

/** Is one end of this connection on a shelf that is pulled out, in front of the rack? */
const pulledOut = (j) => j.ends.flat().some((e) => e.face === 'front' && e.p[1] < -100);

/** Front plug to front plug, one of them far in front of the other: a loose curve, steep at both ends, so it stays clear of the shelf's edge. */
function slanted(a, b) {
  const A = exitF(a), B = exitF(b), s = Math.sign(B[2] - A[2]) || -1, z0 = A[2] + s * 9, z1 = B[2] - s * 9, n = Math.max(6, Math.round(Math.abs(z1 - z0) / 40));
  return [wp(A, X), ...Array.from({ length: n + 1 }, (_, i) => { const f = i / n, e = f * f * (3 - 2 * f); return wp([A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * e - OFF_PLUG, z0 + (z1 - z0) * f], X); }), wp(B, X)];
}

// ---------- round cables ----------

/**
 * From a rear port into an upright channel at x = xc, depth yb: straight back past the rear rails, sideways to the channel and a
 * short bend up or down (s) into it. `inward`: the side the unit is on, seen from the channel. A unit deeper than the channel is
 * left behind its own back, and the cable comes forward into the channel from there, never through the unit.
 */
function leadIn(a, xc, yb, inward, s) {
  const y1 = Math.max(a[1] + 40, L.past);
  if (yb >= y1 - 5) return [wp(add(a, [0, 4, 0])), wp([a[0], y1, a[2]]), wp([a[0], yb, a[2]]), wp([xc + inward * 60, yb, a[2]]),
    wp([xc + inward * 16, yb, a[2] + s * 6]), wp([xc + inward * 2, yb, a[2] + s * 24]), wp([xc, yb, a[2] + s * 45]), wp([xc, yb, a[2] + s * 60])];
  return [wp(add(a, [0, 4, 0])), wp([a[0], y1, a[2]]), wp([xc + inward * 60, y1, a[2]]), wp([xc, y1, a[2] + s * 8]), wp([xc, yb + (y1 - yb) * 0.55, a[2] + s * 24]),
    wp([xc, yb + (y1 - yb) * 0.14, a[2] + s * 44]), wp([xc, yb, a[2] + s * 62]), wp([xc, yb, a[2] + s * 75])];
}

// Network cables run as one loom in the left side channel. Each has a place of its own there: four rows from front to back, and as many
// columns as it takes, from the outside of the rack inward (loomPlaces).
const LOOM = 6.4;                 // mm from one cable to the next
const loomX = (k) => L.loom - 8 + (Math.floor(k / 4) % 5) * LOOM;
const loomY = (k) => L.back + (k % 4) * LOOM;
/**
 * The place in the loom for every plug, so that a cable never has to pass through another one to get in: they all come from the inside, so the first one
 * on the way gets the outermost column. Two on the same height get rows one behind the other, the one nearer to the channel in front.
 * `plugs`: [{ p }]; `way`: which way each runs in the channel, 1 up, -1 down. -> [place]
 */
function loomPlaces(plugs, way) {
  const order = plugs.map((_, i) => i).sort((a, b) => way[a] - way[b] || way[a] * (plugs[a].p[2] - plugs[b].p[2]) || plugs[a].p[0] - plugs[b].p[0]), out = [];
  let k = 0;
  order.forEach((i, n) => {
    const same = order.slice(n).filter((j) => Math.abs(plugs[j].p[2] - plugs[i].p[2]) < 8).length, first = !n || Math.abs(plugs[order[n - 1]].p[2] - plugs[i].p[2]) >= 8;
    if (first && same > 1 && same <= 4 && (k % 4) + same > 4) k += 4 - (k % 4);
    out[i] = k++;
  });
  return out;
}

/** PC ports: spread over the PC's rear face (200 mm wide), rows of 8. */
function pcPortAt(pc, k) { return [pc.x - 110 + (k % 8) * 14, pc.y, pc.z - Math.floor(k / 8) * 22]; }

/** Points along the floor from x0 to x1, one every 80 mm, so the smoothed curve can't sag below the floor between them. */
function alongFloor(x0, x1, at) {
  const n = Math.max(1, Math.round(Math.abs(x1 - x0) / 80));
  return Array.from({ length: n + 1 }, (_, i) => wp(at(x0 + (x1 - x0) * i / n, i / n)));
}

// A cable that leaves the rack comes down the left side channel. Out of the rack it has a fixed place in the bundle: `a` beside
// the others, `b` on top of them.
const inBundle = (k) => ({ a: (k % 4) * 5.4, b: (Math.floor(k / 4) % 6) * 5.4 });
const FLOOR = 3.5;                // a cable that lies on the floor: its middle
const RACK_FLOOR = 100;           // the bottom of a rack inside, just above its base
const PAST_FOOT = 26;             // under the rack the bundle keeps this far inward, beside the rack's foot

/** From the bottom of the side channel down through the floor of the rack and out under its back, to where the cable lies on the ground. */
function underRack(xc, yb, k) {
  const { a, b } = inBundle(k);
  const x = xc + PAST_FOOT;
  return [wp([xc, yb, 170]), wp([xc + PAST_FOOT / 2, yb + a / 2, 70]), wp([x, yb + 14 + a, 22 + b]), wp([x, yb + 60 + a, FLOOR + b]), wp([x, (yb + 645) / 2 + a, FLOOR + b]), wp([x, 620 + a, FLOOR + b])];
}

/** On to the PC's rear, along the floor. */
function toPc(xc, yb, pc, k) {
  const { a, b } = inBundle(k), p = pcPortAt(pc, k), yf = 645 + a, f = FLOOR + b;
  return [...underRack(xc, yb, k), ...alongFloor(xc - 50, p[0] + 40, (x, g) => [x, yf + (p[1] + 70 - yf) * g, f]),
    wp([p[0] + 10, p[1] + 45, f + 15]), wp([p[0], p[1] + 25, p[2] - 120]), wp([p[0], p[1] + 12, p[2] - 30]), wp(p)];
}

/** On to the switch on the desk: along the floor, up behind the desk and over its back edge as one bundle, then each to its own port. */
function toDeskSwitch(xc, yb, desk, port, k) {
  const { a, b } = inBundle(k), p = desk.switchPort(port), { x: bx, y: edge, z: top } = desk.over, y = edge + 18 + a, x = bx + b, f = FLOOR + b;
  return [...underRack(xc, yb, k), ...alongFloor(xc - 50, bx + 70, (q, g) => [q, 645 + a + (y - 645 - a) * g, f]),
    wp([x + 14, y, f + 14]), ...[70, 0.33, 0.66].map((h) => wp([x, y, h < 1 ? h * top : h])), wp([x, y, top - 40]),
    wp([x, edge + 8 + a / 2, top + 6 + a]), wp([x, edge - 22, top + FLOOR + a]), wp([x + (p[0] - x) * 0.6, (edge + p[1]) / 2 + 10, top + FLOOR + a]), wp([p[0], p[1] + 45, p[2]]), wp(p)];
}

/** With no desk in the picture: down the side channel, and it ends at the bottom inside the rack. */
const cutShort = (xc, yb) => [170, 135, RACK_FLOOR].map((z) => wp([xc, yb, z]));

/** The switch on the desk to the PC beside it: back over the edge of the desk and down. */
function deskSwitchToPc(desk) {
  const a = desk.switchPort(0), p = pcPortAt(desk.pc, 6), x = a[0] + 6, { y: edge, z: top } = desk.over, y = edge + 14;
  return [wp(a), wp([a[0], a[1] + 45, a[2]]), wp([x, (edge + a[1]) / 2 + 10, top + FLOOR]), wp([x, edge - 20, top + FLOOR]), wp([x, y - 4, top + 2]),
    wp([x, y, top - 40]), wp([(x + p[0]) / 2, y, (top + p[2]) / 2]), wp([p[0], y - 10, p[2] + 40]), wp([p[0], p[1] + 45, p[2]]), wp(p)];
}

/** Rear port of a device, back into the left channel. `s`: up (1) or down (-1) in it. */
const rearOut = (a, k, s = -1) => leadIn(a, loomX(k), loomY(k), 1, s);

/** Rear port of a device to the rear port of another, through the left channel. */
function rearToRear(a, b, k) {
  const s = Math.sign(b[2] - a[2]) || -1;
  return [...rearOut(a, k, s), ...rearOut(b, k, -s).reverse()];
}

/**
 * From place k of the loom to a front port `b` of the switch. `at`: its place at the front, { z: the height at which it leaves the loom and runs forward beside the
 * rails, y: how far in front of the ports it runs across }. Every cable of a switch has its own of both, so they fan out without touching (switchFront).
 * `s`: does it come from below in the loom (1) or from above (-1)?
 */
function loomToFront(b, k, at, s) {
  const xf = -L.forward, x = loomX(k), y = loomY(k);
  return [wp([x, y, at.z - s * 16]), wp([x, y - 5, at.z - s * 4]), wp([x - 2, y - 18, at.z]), wp([xf, y - 60, at.z]), wp([xf, 60, at.z]), wp([xf + 1, at.y + 28, at.z]), wp([xf + 8, at.y + 9, at.z]), wp([xf + 40, at.y, at.z]), wp([xf + 100, at.y, b[2]]), wp([b[0], at.y, b[2]]), wp(add(b, [0, -4, 0]))];
}

/** Rear port of a device to a front port of the switch, through the left channel. */
function rearToFront(a, b, k, at) {
  const s = Math.sign(at.z - a[2]) || -1, x = loomX(k), back = Math.max(a[1] + 40, L.past, loomY(k));
  // hardly any way up or down: around the corner at once, without going into the loom
  if (Math.abs(at.z - a[2]) < 90) return [wp(add(a, [0, 4, 0])), wp([a[0], back - 10, a[2]]), wp([a[0] + Math.sign(x - a[0]) * 14, back, a[2]]), wp([x + 90, back, a[2]]), wp([x + 55, back, (a[2] + at.z) / 2]), wp([x + 20, back, at.z + (a[2] - at.z) * 0.08]), wp([x - 1, back - 5, at.z]), wp([Math.min(x - 5, loomX(0)), back - 26, at.z]), ...loomToFront(b, k, at, s).slice(3)];
  const up = [wp([loomX(k), loomY(k), at.z - s * 40])];   // a point just before the corner, or the curve swings out there
  return [...[...leadIn(a, loomX(k), loomY(k), 1, s), ...(Math.abs(at.z - a[2]) > 150 ? up : [])].filter((w) => w.p[0] > loomX(k) + 1 || s * (at.z - w.p[2]) > 30), ...loomToFront(b, k, at, s)];
}

/**
 * The places at the front of a switch for its cables. `cables`: [{ k, way, port }], k the place in the loom, way 1 for one that is below the switch.
 * The first to leave the loom is the one that is outermost in it, so none passes through another. Then the one with the farthest port runs furthest out.
 */
function switchFront(cables) {
  const order = [...cables.filter((c) => c.way < 0).sort((a, b) => a.k - b.k), ...cables.filter((c) => c.way > 0).sort((a, b) => b.k - a.k)];
  const middle = cables.reduce((n, c) => n + c.port[2], 0) / (cables.length || 1);
  order.forEach((c, m) => { c.z = middle + ((order.length - 1) / 2 - m) * 6.5; });
  // From the nearest port on: further out than every cable it would touch, those in the same row of ports and those it changes places with on the way.
  const near = [...cables].sort((a, b) => a.port[0] - b.port[0]);
  near.forEach((c, i) => { c.layer = Math.max(-1, ...near.slice(0, i).filter((o) => Math.abs(o.port[2] - c.port[2]) < 6 || (o.z - c.z) * (o.port[2] - c.port[2]) < 0).map((o) => o.layer)) + 1; });
  const step = Math.min(5.6, 34 / Math.max(1, ...cables.map((c) => c.layer)));
  for (const c of cables) c.y = c.port[1] - 8 - c.layer * step;
}

/** Front port of one switch to a front port of another, through the left channel. */
function frontToFront(a, b, k) {
  const xf = -L.forward - 6 * k, y0 = Math.min(a[1], b[1]) - 60;
  return [wp(add(a, [0, -4, 0])), wp([a[0], y0, a[2]]), wp([xf + 40, y0, a[2]]), wp([xf + 8, 0, a[2]]), wp([xf, 40, a[2]]),
    wp([xf, 40, b[2]]), wp([xf + 8, 0, b[2]]), wp([xf + 40, y0, b[2]]), wp([b[0], y0, b[2]]), wp(add(b, [0, -4, 0]))];
}

/** Front port of the switch in the rack, into the left channel and down. */
function frontOut(a, k, at) {
  const x = loomX(k), y = loomY(k);
  return [...loomToFront(a, k, at, 1).reverse(), wp([x, y, at.z - 40]), ...[0.25, 0.5, 0.75].map((f) => wp([x, y, at.z - 40 - (at.z - 210) * f]))];
}

/**
 * HSSL1 of one device to HSSL2 of the next: back from the port, straight up or down behind the units, and into the other port.
 * `x`: where it runs. `y`: how far back, behind everything it passes.
 */
function hsslRoute(a, b, x, y) {
  const s = Math.sign(b[2] - a[2]) || -1, z0 = a[2] + s * 28, z1 = b[2] - s * 28, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
  const end = (p) => [wp(add(p, [0, 4, 0])), wp([p[0], p[1] + HEAD, p[2]]), wp([p[0] + (x - p[0]) * 0.8, y - 6, p[2] + (p === a ? s : -s) * 4])];
  return [...end(a), ...Array.from({ length: n + 1 }, (_, i) => wp([x, y, z0 + (z1 - z0) * i / n])), ...end(b).reverse()];
}
const HEAD = 60;                  // the connector of a paralleling cable, with its boot
const HSSL_LANE = 10;             // mm between two paralleling cables beside each other
const MIDDLE = -12;               // the free lane between the analog and the digital ribbons: up to 16 mm on each side of the middle

// ---------- sampling: centripetal Catmull-Rom, as three.js draws it ----------

/** The curve from p1 to p2, as numbers to fill in: [c0, c1, c2, c3] for x, y and z. Worked out once for a stretch, because it is used for every point on it. */
function catmull(p0, p1, p2, p3) {
  // centripetal parametrisation (alpha 0.5), evaluated as in THREE.CatmullRomCurve3
  const d = (a, b) => Math.max(Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), 1e-4);
  let dt0 = d(p0, p1), dt1 = d(p1, p2), dt2 = d(p2, p3);
  if (dt1 < 1e-4) dt1 = 1;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;
  return [0, 1, 2].map(i => {
    const t1 = ((p1[i] - p0[i]) / dt0 - (p2[i] - p0[i]) / (dt0 + dt1) + (p2[i] - p1[i]) / dt1) * dt1;
    const t2 = ((p2[i] - p1[i]) / dt1 - (p3[i] - p1[i]) / (dt1 + dt2) + (p3[i] - p2[i]) / dt2) * dt1;
    return [p1[i], t1, -3 * p1[i] + 3 * p2[i] - 2 * t1 - t2, 2 * p1[i] - 2 * p2[i] + t1 + t2];
  });
}

/** Points along the route (mm), dense enough for length and clearance checks. */
export function sampleRoute(route) {
  const P = route.map(r => r.p), n = P.length, out = [P[0]];
  for (let i = 0; i < n - 1; i++) {
    const p0 = i === 0 ? sub(add(P[0], P[0]), P[1]) : P[i - 1];
    const p3 = i + 2 < n ? P[i + 2] : sub(add(P[n - 1], P[n - 1]), P[n - 2]);
    const steps = Math.max(2, Math.ceil(len(sub(P[i + 1], P[i])) / STEP));
    const c = catmull(p0, P[i], P[i + 1], p3), at = (q, u) => q[0] + (q[1] + (q[2] + q[3] * u) * u) * u;
    for (let k = 1; k <= steps; k++) out.push([at(c[0], k / steps), at(c[1], k / steps), at(c[2], k / steps)]);
  }
  return out;
}

export function routeLength(route) {
  const s = sampleRoute(route);
  let L = 0;
  for (let i = 1; i < s.length; i++) L += len(sub(s[i], s[i - 1]));
  return L;
}

/** The points of a line, by height, so that near ones are found fast. */
function byHeight(line) { const m = new Map(); for (const p of line) { const k = Math.floor(p[2] / 10); if (m.has(k)) m.get(k).push(p); else m.set(k, [p]); } return m; }
/** How many of these lines come nearer than `mm` to this one? */
const meets = (line, others, mm) => others.filter((o) => line.some((p) => [-1, 0, 1].some((s) => o.get(Math.floor(p[2] / 10) + s)?.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < mm)))).length;

// ---------- plan ----------

const name = (lib, item) => `${itemName(lib, item)} (U${item.unit})`;

export function planCables(lib, cfg, layout, desk) {
  const R = lib.rules, cables = [], notes = [];
  const byId = new Map(cfg.items.map(i => [i.id, i]));
  const placed = new Map(layout.items.map(li => [li.id, li]));
  L = lanesOf(lib.desc(cfg.rack));

  const solid = bodies(lib, layout);
  // 1. The network: every HIL device to the PC, through a switch as soon as there is more than one thing to connect.
  // The switch is the visitor's own, unless they put one in the rack: nobody has to spend a rack unit on it. It then stands on the
  // desk, and all network cables of the rack go there as one bundle. A PC in the rack joins them. One HIL device alone needs no
  // switch: its cable goes straight to the PC, the one in the rack if there is one.
  // Switch port rule (rack-units.json network_ports): switch 0 has one uplink to the PC, switches are
  // chained (one port at each end of a link), the HIL devices take the remaining ports in order, then the Remote IOs; any
  // device left over is cabled straight to the PC and reported. A PC in the rack takes the uplink instead of the PC on the desk.
  // A Remote IO has two sockets, and both go to a switch. A HIL Connect card with a network socket of its own (Port_Ethernet in the card's
  // description: the Automotive Communications Extender) talks to the HIL device over the network, so it is a plug here as well.
  const devices = layout.items.filter(li => deviceName(lib, byId.get(li.id)));
  const remotes = layout.items.filter(li => !deviceName(lib, byId.get(li.id)) && hostOf(lib, byId.get(li.id)));
  const cards = !devices.length ? [] : layout.items.flatMap(li => networkCards(lib, li).map((c, i) => ({ d: li, at: c.p, card: true, nth: i + 1, socket: ` slot ${c.slot}` })));
  const plugs = [...devices.map(d => ({ d, socket: 'Port_Ethernet' })), ...remotes.flatMap(d => ['Port_Ethernet', 'Port_Ethernet_2'].map((socket, i) => ({ d, socket, remote: true, nth: i + 1 }))), ...cards];
  const switches = layout.items.filter(li => lib.units.third_party[li.product]?.network_ports).sort((a, b) => b.unit - a.unit);
  const portsOf = (s) => lib.units.third_party[s.product].network_ports;
  // port i, counted from the last one: the model's own sockets, or places spread along a plain box
  const port = (s, i) => portPos(lib, s, `Port_${portsOf(s) - i}`)?.p ?? [170 - 20 * i, -1, s.generic ? s.generic.z0 + (s.generic.units * s.generic.pitch) / 2 : (s.parts[0]?.pos[2] ?? 0) + 22];
  // the socket of a PC in the rack: the model's own, or a place on the back of a plain box that units.json calls a PC
  const pcSocket = (li) => deviceName(lib, byId.get(li.id)) ? null : portPos(lib, li, 'Port_ETH1')?.p
    ?? (li.generic && lib.units.third_party[li.product]?.pc ? [-60, li.generic.depth, li.generic.z0 + (li.generic.units * li.generic.pitch) / 2] : null);
  const rackPc = layout.items.find(pcSocket);
  const n = switches.length;
  const free = switches.map((s, j) => portsOf(s) - 1 - (j < n - 1 ? 1 : 0));   // one "up" port each, one "down" port if chained on
  const used = switches.map(() => 0), overflow = [];
  const netCable = (id, from, to, label, route, cut = null) => cables.push({ id, type: 'pc', from, to, ends: [from, to], radius: 2.5, heads: true, label, route,
    ...(to ? {} : { cut }), lengthM: routeLength(route) / 1000, product: null, productName: 'not a catalogue item' });
  /** A cable that leaves the rack. `inside`: its way down in the side channel. `on`: the rest of the way, on from there. */
  const leaving = (id, from, label, inside, k, on) => { const xc = loomX(k), yb = loomY(k), low = inside.at(-1).p[2], below = (way) => way.filter((w) => w.p[2] < low - 12 || w.p[1] > yb + 30); netCable(id, from, null, label, [...inside, ...below(on(xc, yb))], [...inside, ...below(cutShort(xc, yb))]); };
  const rackPcPort = rackPc && pcSocket(rackPc), ownSwitch = !n && plugs.length > 1;
  if (ownSwitch && rackPc) plugs.push({ d: rackPc, at: rackPcPort });
  const own = ownSwitch ? plugs.length + (rackPc ? 0 : 1) : 0;   // port 0 is for the PC on the desk
  const sockets = plugs.map(({ d, socket, at }) => (at ? { p: at } : portPos(lib, d, socket)));
  const target = switches.length ? placed.get(switches[0].id) && port(switches[0], 0)[2] : -Infinity;
  const upTo = n ? [rackPc ? { p: rackPcPort } : { p: [0, 0, -1000] }] : [];                          // the cable from the switch on to the PC: in the rack, or out at the bottom
  const inLoom = [...sockets, ...upTo].map((s) => s ?? { p: [0, 0, 0] }), ways = inLoom.map((s) => (s.p[2] < target ? 1 : -1)), places = loomPlaces(inLoom, ways), last = plugs.length;
  // which cable goes into which port of which switch, and its place at the front of it
  const ported = plugs.map((_, i) => { const j = sockets[i] ? switches.findIndex((s, q) => used[q] < free[q]) : -1; if (j >= 0) used[j]++; return { i, j, k: places[i], way: ways[i] }; });
  switches.forEach((s, j) => {
    const mine = ported.filter((c) => c.j === j).sort((a, b) => a.k - b.k);
    mine.forEach((c, i) => { c.port = port(s, i); });
    if (j === 0) mine.push(ported[last] = { i: last, j, k: places[last], way: ways[last], port: port(s, portsOf(s) - 1) });
    switchFront(mine);
  });
  plugs.forEach(({ d, socket, remote, card, nth }, index) => {
    const eth = sockets[index], k = places[index];
    if (!eth) return;
    const { j, port: to } = ported[index], id = nth > 1 ? `pc:${d.id}:${nth}` : `pc:${d.id}`, from = card ? socket : ` Ethernet${nth ? ` ${nth}` : ''}`;
    if (ownSwitch) {
      leaving(id, d.id, `Network cable: ${name(lib, byId.get(d.id))}${from} → your own network switch`, rearOut(eth.p, k), k,
        (xc, yb) => toDeskSwitch(xc, yb, desk, own - plugs.length + [...places].sort((a, b) => a - b).indexOf(k), k));
      return;
    }
    if (!n && rackPc) {
      netCable(id, d.id, rackPc.id, `Network cable: ${name(lib, byId.get(d.id))} → ${name(lib, byId.get(rackPc.id))} Ethernet`, rearToRear(eth.p, rackPcPort, k));
      return;
    }
    if (j < 0) {
      if (n && !overflow.includes(d)) overflow.push(d);
      if (remote || card) return;
      leaving(id, d.id, `Network cable: ${name(lib, byId.get(d.id))} Ethernet → PC on the desk${n ? ' (no free switch port)' : ''}`, rearOut(eth.p, k), k, (xc, yb) => toPc(xc, yb, desk.pc, k));
      return;
    }
    const s = switches[j];
    netCable(id, d.id, s.id, `Network cable: ${name(lib, byId.get(d.id))}${from} → ${name(lib, byId.get(s.id))}`, rearToFront(eth.p, to, k, ported[index]));
  });
  if (ownSwitch && !rackPc) netCable('pc:own', null, null, 'Network cable: your own network switch → PC on the desk', deskSwitchToPc(desk));
  switches.forEach((s, j) => {
    const up = port(s, portsOf(s) - 1);
    if (j === 0 && rackPc) netCable(`pc:${s.id}:${rackPc.id}`, s.id, rackPc.id, `Network cable: ${name(lib, byId.get(s.id))} → ${name(lib, byId.get(rackPc.id))} Ethernet`,
      rearToFront(rackPcPort, up, places[last], ported[last]).reverse());
    else if (j === 0) leaving(`pc:${s.id}`, s.id, `Network cable: ${name(lib, byId.get(s.id))} → PC on the desk`, frontOut(up, places[last], ported[last]), places[last], (xc, yb) => toPc(xc, yb, desk.pc, places[last]));
    else {
      const prev = switches[j - 1];
      netCable(`pc:${prev.id}:${s.id}`, prev.id, s.id, `Network cable: ${name(lib, byId.get(prev.id))} → ${name(lib, byId.get(s.id))} (switch link)`,
        frontToFront(port(prev, portsOf(prev) - 2), up, j));
    }
  });
  const needed = plugs.length + (n ? 1 + 2 * (n - 1) : 0), available = switches.reduce((a, s) => a + portsOf(s), 0);
  const network = { switches: n, own, needed, available, overflow: overflow.map(d => d.id) };
  if (overflow.length) {
    const sw = n === 1 ? `The ${name(lib, byId.get(switches[0].id))} has ${available} ports` : `The ${n} switches have ${available} ports between them`;
    const units = [devices.length ? `${devices.length} HIL device${devices.length > 1 ? 's' : ''}` : '', remotes.length ? `${remotes.length} Remote IO${remotes.length > 1 ? 's' : ''} (two cables each)` : '', cards.length ? `${cards.length} Automotive Communications Extender card${cards.length > 1 ? 's' : ''}` : ''].filter(Boolean);
    const what = `${[...units, 'the uplink to the PC'].join(units.length > 1 ? ', ' : ' and ')}${n > 1 ? ', plus the links between the switches,' : ''} need ${needed}`;
    const who = overflow.filter(d => devices.includes(d)).map(d => name(lib, byId.get(d.id))), short = overflow.filter(d => !devices.includes(d)).map(d => name(lib, byId.get(d.id)));
    network.message = [`${sw}: ${what}.`, who.length ? `${list(who)} ${who.length > 1 ? 'are' : 'is'} cabled straight to the PC for now.` : '',
      short.length ? `${list(short)} ${short.length > 1 ? 'miss' : 'misses'} a network cable.` : '', 'Add another switch.'].filter(Boolean).join(' ');
    notes.unshift(network.message);
  }

  // 2. Paralleling: HSSL1 of device n to HSSL2 of device n+1 (chain order = device ID). From three devices on it is a ring, unless the visitor opened it.
  // The cable runs in line with the ports. Where a ribbon comes through to the back on the way, or is plugged in there, it takes the
  // lane in the middle instead. `ribbonsAt`: the heights at which that can happen.
  const ribbonsAt = cfg.connections.flatMap((k) => {
    const dev = placed.get(k.to), unit = placed.get(k.from), plugs = dev && unit ? ['Conn_Analog_IO', 'Conn_Analog_Lower', 'Conn_Analog_Upper'].map((p) => portPos(lib, unit, p)).filter((p) => p?.face === 'rear') : [];
    return plugs.length ? [...plugs.map((p) => p.p[2]), ...gapsNext(lib, cfg, layout, dev).map((g) => g.z)] : [];
  });
  const parallels = [], strands = [], lines = cables.map((c) => byHeight(sampleRoute(c.cut ?? c.route)));
  cfg.parallel.forEach((chain, ci) => {
    const devs = chain.map(id => placed.get(id)).filter(Boolean);
    if (devs.length < 2) return;
    const pairs = chainLinks(cfg, chain).map((ids) => ids.map((id) => placed.get(id))).filter(([a, b]) => a && b);
    pairs.forEach(([a, b], i) => {
      const ha = hsslPorts(lib, a), hb = hsslPorts(lib, b);
      if (!ha || !hb) { notes.push(`${name(lib, byId.get(a.id))}: no HSSL port position, so its paralleling cable isn't drawn.`); return; }
      const p = ha.hssl1, q = hb.hssl2, lo = Math.min(p[2], q[2]), hi = Math.max(p[2], q[2]);
      const x = ribbonsAt.some((z) => z > lo - 60 && z < hi + 60) ? MIDDLE : p[0];
      const passed = Math.max(0, ...solid.filter((s) => s.lo[2] < hi && s.hi[2] > lo).map((s) => s.hi[1]));     // also the shelf a device stands on
      const near = Math.max(p[1] + HEAD + 18, q[1] + HEAD + 18, passed + 20), last = roomBehind(lib.desc(cfg.rack)) - 6;
      strands.push({ chain, ci, i, a, b, line: null, ways: [i % 2, 1 - (i % 2), 2, ...(x === MIDDLE ? [] : [3, -1])].flatMap((lane) => [12, 0, 24, 36, 48].map((back) => () => hsslRoute(p, q, x + lane * HSSL_LANE, Math.max(Math.min(near + back, last), passed + 5)))) });
    });
  });
  // Each has a few lanes beside each other, and some more behind them, but never as far back as the door. It takes the first one where it touches no other round
  // cable. Once all have a place they look again, because the first ones could not know the later ones.
  for (let round = 0; round < 5; round++) {
    let moved = false;
    for (const s of strands) {
      const others = [...lines, ...strands.filter((o) => o !== s && o.line).map((o) => o.line)];
      if (s.line && !meets(s.points, others, 7.5)) continue;
      let fewest = Infinity;
      for (const way of s.ways) {
        const route = way(), points = sampleRoute(route), n = meets(points, others, 7.5);
        if (n < fewest) { fewest = n; moved = true; Object.assign(s, { route, points, line: byHeight(points) }); }
        if (!n) break;
      }
    }
    if (!moved) break;
  }
  strands.forEach(({ chain, ci, i, a, b, route }) => {
    const m = routeLength(route) / 1000;
    const [hssl, other] = [a, b].map((d) => R.hil_devices[deviceName(lib, byId.get(d.id))]?.hssl), same = hssl === other;   // an admin may allow a pair with two sorts of plug
    const opts = (same && R.paralleling.cable_products[hssl]) || {};
    const fit = [1, 2].find(x => x >= m && opts[String(x)]);
    const product = fit ? opts[String(fit)] : null;
    const ring = isRing(cfg, chain) && a.id === chain.at(-1);
    parallels.push({ id: `par:${ci}:${i}`, type: 'par', from: a.id, to: b.id, ends: [a.id, b.id], radius: 3.5,
      label: `Paralleling cable${ring ? ' (closes the ring)' : ''}: ${name(lib, byId.get(a.id))} HSSL1 → ${name(lib, byId.get(b.id))} HSSL2`,
      route, heads: true, lengthM: m, product, productName: product ? lib.product(product)?.name ?? product : same ? `no ${hssl} cable is that long` : `no catalogue cable joins ${hssl} and ${other}`, cableLengthM: fit ?? null });
    if (!same) notes.push(`${name(lib, byId.get(a.id))} has ${hssl} plugs and ${name(lib, byId.get(b.id))} has ${other}. The catalogue has no cable for that pair, so it is not in the parts list.`);
    else if (!fit) notes.push(`The paralleling cable from ${name(lib, byId.get(a.id))} to ${name(lib, byId.get(b.id))} needs ${m.toFixed(2)} m; the cables come in 1 m and 2 m. Move the devices closer together.`);
  });
  cables.unshift(...parallels);

  // 3. HIL IO cables: two per connected row (analog, digital). Planned last, because they keep clear of the round cables behind the devices.
  const io = [], ioSets = [];
  /** One IO row of one connection, for planRibbons, or null when neither of its cables has both ends. `tell`: note what is missing. */
  const jobOf = (k, row, tell = false) => {
    const dev = placed.get(k.to), unit = placed.get(k.from), dp = deviceIoPorts(lib, dev, row);
    // a unit with two IO rows of its own: lower row to lower row, upper to upper. Typhoon's app has it so and the owner agreed, although the
    // two rows then pass over each other. Each ribbon stays on its side.
    const up = hasPort(lib, unit, 'Conn_Analog_Lower') ? deviceIoPorts(lib, unit, row) : { analog: 'Conn_Analog_IO', digital: 'Conn_Digital_IO' };
    const kinds = [], ends = [];
    for (const [kind, dName, uName] of [['Analog', dp.analog, up.analog], ['Digital', dp.digital, up.digital]]) {
      const a = portPos(lib, dev, dName), b = portPos(lib, unit, uName);
      if (a && b) { kinds.push(kind); ends.push([a, b]); }
      else if (tell) notes.push(`${name(lib, byId.get(k.from))}: no ${kind} I/O port position in its description file, so its cable isn't drawn.`);
    }
    return ends.length ? { k, row, dp, kinds, ends, gaps: gapsNext(lib, cfg, layout, dev) } : null;
  };
  const rackDesc = lib.desc(cfg.rack);
  // Behind the units a ribbon stays as close as it can. It goes around a unit that is deeper, and around a round cable only where the two would really
  // meet: not where that one runs beside it, or further back.
  const round = cables.flatMap((c) => sampleRoute(c.cut ?? c.route)).filter((p) => p[1] > 200 && Math.abs(p[0]) < SIDE + RIBBON_W), seen = new Map();
  const doorAt = roomBehind(rackDesc) - 4;            // never as far back as the door
  const behind = (z, xs, want) => {
    const at = Math.round(z / 4) * 4, key = [at, ...xs, want].map(Math.round).join();
    if (!seen.has(key)) {
      const near = round.filter((p) => Math.abs(p[2] - at) < 15 && xs.some((x) => Math.abs(p[0] - x) < RIBBON_W / 2 + 6)).map((p) => p[1]).sort((a, b) => a - b);
      let y = Math.max(want, ...solid.filter((b) => b.lo[2] < at + 34 && b.hi[2] > at - 34).map((b) => b.hi[1] + PASS));
      for (const p of near) if (Math.abs(p - y) < PASS) y = p + PASS;
      seen.set(key, Math.min(y, doorAt));
    }
    return seen.get(key);
  };
  const clear = (routes) => !checkClearance(lib, layout, rackDesc, routes.map((route) => ({ id: 't', route, width: RIBBON_W, lengthM: routeLength(route) / 1000 }))).length;
  const across = cables.flatMap((c) => sampleRoute(c.cut ?? c.route)).filter((p) => p[1] < -4 && p[1] > -70 && Math.abs(p[0]) < SIDE);       // network cables in front of a switch
  const past = (jobs) => Math.max(0, ...jobs.flatMap((j) => { const [p, q] = j.ends[0], z = [p.p[2], q.p[2]]; return across.filter((w) => w[2] > Math.min(...z) - 40 && w[2] < Math.max(...z) + 40).map((w) => OFF_PLUG + 2 - w[1]); }));
  const wired = cfg.connections.filter((k) => placed.has(k.to) && placed.has(k.from));
  const planned = planRibbons(wired, jobOf, behind, rackDesc.door_frame_back_face_y_mm ?? -58, clear, past, doorAt);
  for (const k of wired) for (const row of k.rows ?? [1]) jobOf(k, row, true);          // says which cables have no place in the description files
  planned.forEach(({ link: k, row, job: { dp, kinds, ends }, routes, via }) => {
    const pair = kinds.map((kind, i) => ({ id: `io:${k.from}:${row}:${kind}`, type: 'io', from: k.to, to: k.from, ends: [k.to, k.from], kind, row,
      label: `HIL IO cable, ${kind} I/O: ${name(lib, byId.get(k.to))} ${dp.rowName} → ${name(lib, byId.get(k.from))}`,
      route: routes[i], width: RIBBON_W, lengthM: routeLength(routes[i]) / 1000, rearEnd: ends[i][1].face === 'rear', via,
      plugs: ends[i].map((e) => ({ p: e.p, face: e.face })) }));
    io.push(...pair);
    const need = Math.max(...pair.map(c => c.lengthM)), sets = ioCableSets(R, deviceName(lib, byId.get(k.to)));
    const fit = Object.keys(sets).map(Number).sort((a, b) => a - b).find(l => l >= need);
    const product = fit ? sets[String(fit)] ?? sets[fit.toFixed(1)] : 'hil-io-cable-set';
    const set = { product, lengthM: fit ?? need, need, too: !fit, cables: pair };
    for (const c of pair) { c.product = product; c.productName = lib.product(product)?.name ?? product; c.set = set; }
    ioSets.push(set);
    if (!fit) notes.push(`${name(lib, byId.get(k.from))} is ${need.toFixed(2)} m of cable away from ${name(lib, byId.get(k.to))}; the IO cable sets go up to 1 m. Move the two units closer together.`);
  });
  cables.unshift(...io);

  // cable products for the parts list (aggregated)
  const items = new Map();
  const count = (product, lengthM) => {
    if (!product) return;
    const key = `${product}@${lengthM}`;                   // the over-length set comes in any length: one line per length
    const e = items.get(key) ?? { product, name: lib.product(product)?.name ?? product, qty: 0, lengthM };
    if (product === 'hil-io-cable-set') e.name = `${e.name}, ${lengthM.toFixed(1)} m`;
    e.qty++; items.set(key, e);
  };
  for (const s of ioSets) count(s.product, s.too ? Math.ceil(s.need * 10) / 10 : s.lengthM);
  for (const c of cables) if (c.type === 'par') count(c.product, c.cableLengthM);
  return { cables, items: [...items.values()], notes, network };
}

// ---------- clearance ----------

/** The bodies of the units in the rack as boxes, in mm: [{ what, id, lo: [x, y, z], hi }] */
export function bodies(lib, layout) {
  const boxes = [];
  for (const it of layout.items) {
    if (it.generic) {
      const g = it.generic, h = g.units * g.pitch - 0.8;
      boxes.push({ what: it.name, id: it.id, lo: [-220, 3, g.z0 + 0.4], hi: [220, g.depth, g.z0 + 0.4 + h] });
      continue;
    }
    for (const part of it.parts) {
      const d = lib.desc(part.model)?.dimensions_mm;
      if (!d) continue;
      // some files give only the outer size: then the rack ears (17 mm a side) and what sticks out in front come off
      const w = d.width_body ?? d.width_panel ?? d.tray_width ?? (d.width_overall ? d.width_overall - 34 : 0), h = d.height_body ?? d.front_lip_height;       // a shelf is open between its side walls
      const dep = d.depth_body ?? d.depth_panel_to_panel ?? d.depth ?? (d.depth_overall ? d.depth_overall - (d.front_projection ?? d.handle_projection_front ?? d.pull_handle_projection_front ?? 0) : 0);
      if (!w || !dep || !h) continue;
      boxes.push({ what: it.name, id: it.id, lo: [part.pos[0] - w / 2, part.pos[1], part.pos[2]], hi: [part.pos[0] + w / 2, part.pos[1] + dep, part.pos[2] + h] });
    }
  }
  return boxes;
}

/**
 * Points of each cable that pass through a device body, a rail or the closed
 * door. The first and last 35 mm of a cable (the plugs at the connectors) are skipped.
 * -> [{cable, what, at:[x,y,z]}]
 */
export function checkClearance(lib, layout, rackDesc, cables, door = 'closed') {
  const boxes = bodies(lib, layout);
  const zLow = rackDesc.units.unit1_lower_z_mm, zTop = zLow + rackDesc.rack_units * rackDesc.units.pitch_mm;
  const flanges = rackDesc.front_rails.flange_x_mm ?? [[-250, -225], [225, 250]];
  for (const rails of [rackDesc.front_rails, rackDesc.rear_rails]) {
    for (const [x0, x1] of flanges) boxes.push({ what: 'a rack rail', lo: [x0, rails.y_mm[0], zLow], hi: [x1, rails.y_mm[1], zTop] });
  }
  const doorY = rackDesc.door_frame_back_face_y_mm ?? -58, half = (rackDesc.outer_mm?.width ?? 634) / 2;
  const hits = [];
  for (const c of cables) {
    const s = sampleRoute(c.route);
    let along = 0;
    const total = c.lengthM * 1000;
    const r = (c.width ? 1 : c.radius ?? 2), rz = c.width ? -0.5 : r;     // a ribbon in the seam between two units lies on them
    for (let i = 0; i < s.length; i++) {
      if (i) along += len(sub(s[i], s[i - 1]));
      if (along < 35 || total - along < 35) continue;
      const p = s[i];
      if (door === 'closed' && Math.abs(p[0]) < half && p[1] < doorY + r && p[2] > 100) { hits.push({ cable: c.id, what: 'the closed door', at: p }); break; }
      const b = boxes.find(b => p[0] > b.lo[0] + 1 - r && p[0] < b.hi[0] - 1 + r && p[1] > b.lo[1] + 1 - r && p[1] < b.hi[1] - 1 + r && p[2] > b.lo[2] + 1 - rz && p[2] < b.hi[2] - 1 + rz);
      if (b) { hits.push({ cable: c.id, what: b.what, at: p }); break; }
    }
  }
  return hits;
}
