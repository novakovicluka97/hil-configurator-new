// Cables, planned from the connections the user made. Pure data, no three.js.
// Every cable runs between two port positions from the description files; the
// route is a list of waypoints in the rack's millimetre frame (x right, y back
// from the ear plane, z up), smoothed into a curve by the drawing code
// (cabledraw.js) and by `sampleRoute` here, which also gives the routed length.
//
//   planCables(lib, cfg, layout, pcPort) -> { cables, items, notes }
//   cables: [{ id, type: 'io'|'par'|'pc', from, to, ends: [itemId, itemId|null],
//              label, route: [{p:[x,y,z], w?:[x,y,z]}], radius?, lengthM, product, productName, setKey?,
//              plugs? (ribbons: [{p, face}], where a plug sits on a connector), heads? (round cables: draw a connector at both ends) }]
//   items:  [{ product, name, qty, lengthM }]   cable products for the parts list
//   notes:  plain sentences (too long, ports guessed, ...)
import { deviceName, itemName } from './rackmodel.js';

const RIBBON_W = 81;              // mm: 64 wires, 1.27 mm apart

/**
 * Where round cables may run in a rack, in mm. The detailed racks say it in their description file (cable_...); the numbers
 * here are for the older ones. Up and down go at the back, in the side channels. `forward`: the lane (|x|) from back to front,
 * outside the rails. `past`: just behind the rear rails. A cable goes straight back to there before it turns sideways,
 * so it never crosses a rail; 0 where the rear rails stand far behind the devices and the cable turns in front of them.
 */
function lanesOf(d) {
  const rails = d?.rear_rails?.y_mm ?? [454, 494], own = d?.cable_back_y_mm != null, loom = d?.cable_loom_x_mm ?? -276;
  return { channel: d?.cable_channel_x_mm ?? 288, loom, loomStep: d?.cable_loom_step_mm ?? 3, back: d?.cable_back_y_mm ?? 385,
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
// digital, and they go the same way.
//   front plug to front plug   flat and straight along the front, over the panels in between (nothing on them sticks out as far as a plug)
//   front plug to rear plug    along the front to the gap right above or below the HIL device, through it to the back, and along the back.
//                              Of the two gaps it takes the one that gives the shorter cable and has nothing in the way.
// A gap is a free rack unit, or the seam between two units that touch: a ribbon is thin enough for it.
//
// Ribbons that pass each other lie in layers. A run is the stretch of a ribbon along the front or the back: [z, z], and at both ends it
// turns in, to a plug or a gap. Where a run passes the end of another it must be the outer one. When two runs each pass one end of
// the other, they change places halfway: same column, same width, same red edge, so from the front nobody sees it.

const LAYER = 6;                  // mm between two layers
const OFF_PLUG = 4;               // how far the innermost layer runs from the backs of the plugs
const inside = (run, z) => z > Math.min(...run) + 1 && z < Math.max(...run) - 1;

/** At height z, does run p pass outside run q? */
function outside(p, q, z) {
  const mine = q.filter((e) => inside(p, e)), its = p.filter((e) => inside(q, e));
  if (!mine.length) return false;
  if (!its.length) return true;                                   // p reaches past q
  return mine.length > 1 ? true : its.length > 1 ? false : Math.abs(z - mine[0]) < Math.abs(z - its[0]);
}

/** The depth of every run at every height: (i, z) => mm. `own[i]`: the depth run i needs by itself; `step`: from a run to the one outside it. */
function depths(runs, own, step) {
  const at = (i, z, seen) => runs.reduce((d, q, j) => (seen.includes(j) || !outside(runs[i], q, z) ? d : Math.max(d, at(j, z, [...seen, j]) + step)), own[i]);
  return (i, z) => at(i, z, [i]);
}

/** Points straight from height z0 to z1, close enough together to keep the smoothed curve straight. `y(z)`: the depth there. */
function straight(x0, x1, y, z0, z1) {
  const n = Math.max(1, Math.round(Math.abs(z1 - z0) / 40));
  return Array.from({ length: n + 1 }, (_, i) => { const z = z0 + (z1 - z0) * i / n; return wp([x0 + (x1 - x0) * i / n, y(z), z], X); });
}

/** Front plug to front plug: one turn, flat and straight, one turn. */
function alongFront(a, b, y) {
  const A = exitF(a), B = exitF(b), s = Math.sign(B[2] - A[2]) || -1;
  return [wp(A, X), ...straight(A[0], B[0], y, A[2] + s * 9, B[2] - s * 9), wp(B, X)];
}

/**
 * Front plug to rear plug through a gap at height z. On the back of a unit analog and digital sit the other way round, so the two cross
 * over inside the rack, one above the other: there they have the whole depth for it. `y`, `yb`: the depths in front and behind.
 */
function throughGap(a, b, z, seam, y, yb) {
  const A = exitF(a), B = exitR(b), s = Math.sign(z - A[2]) || -1, z0 = A[2] + s * 9, z1 = z - s * (seam ? 8 : 20), t = Math.sign(B[2] - z) || -1;
  const front = s * (z1 - z0) > 20 ? straight(A[0], A[0], y, z0, z1) : [wp([A[0], y(z1), z1], X)];
  const across = [[20, 0], [70, 0.1], [120, 0.35], [170, 0.65], [220, 0.9], [270, 1], [310, 1]].map(([d, f]) => wp([A[0] + (B[0] - A[0]) * f, d, z], X));
  const mid = (z + B[2]) / 2, behind = Math.abs(B[2] - z) < 110 ? [wp([B[0], yb(mid), mid], X)] : straight(B[0], B[0], yb, z + t * 28, B[2] - t * 40);
  return [wp(A, X), ...front, wp([A[0], -14, z - (seam ? s * 3 : 0)], X), ...across, wp([B[0], yb(z) - 22, z], X), ...behind, wp([B[0], B[1] + 10, B[2]], X), wp(B, X)];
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
 * Choose a way for every connection and draw it. `jobs`: [{ ends: [[port on the HIL device, port on the unit], ...] for analog and digital,
 * gaps: next to the HIL device, far: the side (-1|1) on which this row has the device's other row in front of it }].
 * `behind(z0, z1)`: how far back the things reach that a ribbon would pass there. `clear(routes)`: nothing in the way? -> per job { routes, via }
 */
function planRibbons(jobs, behind, doorY, clear) {
  const plugs = jobs.flatMap((j) => j.ends.flat()).filter((e) => e.face === 'front').map((e) => exitF(e.p)[1]);
  const front = OFF_PLUG - Math.min(0, ...plugs);                 // depths count outwards: in front of the rack that is -y
  /** The ways of one connection: { front: run, back: run|null, own: depth behind, via, draw(y, yb) } */
  const waysOf = ({ ends, gaps, far }) => {
    const [a, b] = ends[0], za = a.p[2], zb = b.p[2];
    if (b.face === 'front') return [{ front: [za, zb], back: null, via: null, draw: (y) => ends.map(([p, q]) => alongFront(p.p, q.p, y)) }];
    return gaps.map((g) => {
      // inside a free unit there are four levels: two rows, and analog over digital. The row that comes from further away takes the far level.
      const z = g.z + (g.unit ? (far === g.side ? 9 : -9) * g.side : 0), off = g.unit ? 4 : 0.2;
      return { front: [za, z], back: [z, zb], own: Math.max(exitR(b.p)[1] + 28, behind(Math.min(z, zb), Math.max(z, zb)) + 22), via: g.unit ? [g.unit] : null,
        draw: (y, yb) => ends.map(([p, q], i) => throughGap(p.p, q.p, z + (i ? off : -off), !g.unit, y, yb)) };
    });
  };
  const ways = jobs.map((job) => waysOf(job).map((w) => { const routes = w.draw(() => -front, () => w.own); return { ...w, ok: clear(routes), length: Math.max(...routes.map(routeLength)) }; })
    .sort((p, q) => q.ok - p.ok || p.length - q.length)[0]);
  const fronts = ways.map((w) => w.front), backs = ways.map((w) => w.back ?? [0, 0]);
  // in front there is only so much room before the door: many layers lie closer together
  const deepest = Math.max(0, ...fronts.map((r, i) => Math.max(...r.map((z) => depths(fronts, fronts.map(() => 0), 1)(i, z)))));
  const inFront = depths(fronts, fronts.map(() => front), Math.min(LAYER, (-doorY - 5 - front) / Math.max(1, deepest)));
  const atBack = depths(backs, ways.map((w) => w.own ?? 0), LAYER);
  return ways.map((w, i) => ({ routes: w.draw((z) => -inFront(i, z), (z) => atBack(i, z)), via: w.via }));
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
    wp([xc + inward * 12, yb, a[2] + s * 10]), wp([xc, yb, a[2] + s * 45])];
  return [wp(add(a, [0, 4, 0])), wp([a[0], y1, a[2]]), wp([xc + inward * 60, y1, a[2]]), wp([xc, y1, a[2] + s * 10]), wp([xc, (y1 + yb) / 2, a[2] + s * 30]),
    wp([xc, yb, a[2] + s * 50]), wp([xc, yb, a[2] + s * 75])];
}

// Network cables run as one loom in the left side channel: each cable gets a small, bounded offset
// (a few millimetres), so 16 or more devices still keep every cable inside the channel.
const loomX = (k) => L.loom + ((k % 5) - 2) * L.loomStep;
const loomY = (k) => L.back + (k % 4) * 6;
const frontLane = (k) => -L.forward - (k % 3) * 3;                 // from the back to the front, outside the rails

/** PC ports: spread over the PC's rear face (200 mm wide), rows of 8. */
function pcPortAt(pc, k) { return [pc.x - 110 + (k % 8) * 14, pc.y, pc.z - Math.floor(k / 8) * 22]; }

/**
 * From the bottom of the side channel out under the rack and along the floor to
 * the PC. The floor stretch has a waypoint every 80 mm, so the smoothed curve
 * can't sag below the floor between them.
 */
function underRackToPc(xc, yb, pc, k) {
  const f = 5 + (k % 4) * 2.5;                                     // lies on the floor, cables side by side
  const yf = 640 + (k % 6) * 5, p = pcPortAt(pc, k);
  const r = [wp([xc, yb, 170]), wp([xc, 590, 90]), wp([xc, 625, 30]), wp([xc - 20, yf, f])];
  const x0 = xc - 50, x1 = p[0] + 40, n = Math.max(1, Math.round(Math.abs(x1 - x0) / 80));
  for (let i = 0; i <= n; i++) {
    const g = i / n;
    r.push(wp([x0 + (x1 - x0) * g, yf + (p[1] + 70 - yf) * g, f]));
  }
  r.push(wp([p[0] + 10, p[1] + 45, f + 15]), wp([p[0], p[1] + 25, p[2] - 120]), wp([p[0], p[1] + 12, p[2] - 30]), wp(p));
  return r;
}

/** Rear port of a device, back into the left channel, down and out under the rack to the PC. */
function rearToPc(a, pc, k) {
  const xc = loomX(k), yb = loomY(k);
  return [...leadIn(a, xc, yb, 1, -1), ...underRackToPc(xc, yb, pc, k)];
}

/** Rear port of a device to a front port of the switch, through the left channel. */
function rearToFront(a, b, k) {
  const xc = loomX(k), yb = loomY(k), zb = b[2] + ((k % 3) - 1) * 4, xf = frontLane(k), yf = b[1] - 8 - (k % 4) * 2;
  return [...leadIn(a, xc, yb, 1, Math.sign(zb - a[2]) || -1), wp([xc, yb, zb]), wp([xf, yb - 40, zb]), wp([xf, 60, zb]), wp([xf + 8, 0, zb]),
    wp([xf + 40, yf, zb]), wp([b[0], yf, b[2]]), wp(add(b, [0, -4, 0]))];
}

/** Front port of one switch to a front port of another, through the left channel. */
function frontToFront(a, b, k) {
  const xf = frontLane(k), y0 = Math.min(a[1], b[1]) - 8 - (k % 3) * 3;
  return [wp(add(a, [0, -4, 0])), wp([a[0], y0, a[2]]), wp([xf + 40, y0, a[2]]), wp([xf + 8, 0, a[2]]), wp([xf, 40, a[2]]),
    wp([xf, 40, b[2]]), wp([xf + 8, 0, b[2]]), wp([xf + 40, y0, b[2]]), wp([b[0], y0, b[2]]), wp(add(b, [0, -4, 0]))];
}

/** Front port of the switch to the PC: into the left channel, down, out under the rack. */
function frontToPc(a, pc, k) {
  const xc = loomX(k), yb = loomY(k) + 12, xf = frontLane(k), y0 = a[1] - 8, z0 = a[2] - 20;
  return [wp(add(a, [0, -4, 0])), wp([a[0], y0, a[2]]), wp([xf + 40, y0, a[2]]), wp([xf + 8, 0, a[2]]), wp([xf, 40, a[2]]), wp([xf, yb - 40, a[2]]),
    wp([xc, yb, z0]), ...[0.25, 0.5, 0.75].map((f) => wp([xc, yb, z0 - (z0 - 170) * f])), ...underRackToPc(xc, yb, pc, k)];
}

/**
 * HSSL1 of one device to HSSL2 of the next: back from the port, sideways into the side channel nearer the ports, up or down in it,
 * and in from the side to the other port. Never across the backs of the units between them.
 */
function hsslRoute(a, b, off, k) {
  const side = Math.sign(a[0] + b[0]) || 1, xc = side < 0 ? L.loom + 8 + (k % 3) * 3 : L.channel - 6 - (k % 3) * 3;
  const yb = L.back + 12 + (k % 4) * 5 + off / 3, s = Math.sign(b[2] - a[2]) || -1;
  const r = leadIn(a, xc, yb, -side, s), z0 = a[2] + s * 45, z1 = b[2] - s * 45, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
  if (Math.sign(z1 - z0) === s) for (let i = 1; i < n; i++) r.push(wp([xc, yb, z0 + (z1 - z0) * i / n]));
  r.push(wp([xc, yb, z1]), ...leadIn(b, xc, yb, -side, -s).reverse().slice(1));
  return r;
}

// ---------- sampling: centripetal Catmull-Rom, as three.js draws it ----------

function catmull(p0, p1, p2, p3, t) {
  // centripetal parametrisation (alpha 0.5), evaluated as in THREE.CatmullRomCurve3
  const d = (a, b) => Math.max(Math.pow(len(sub(b, a)) ** 2, 0.25), 1e-4);
  let dt0 = d(p0, p1), dt1 = d(p1, p2), dt2 = d(p2, p3);
  if (dt1 < 1e-4) dt1 = 1;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;
  return [0, 1, 2].map(i => {
    let t1 = (p1[i] - p0[i]) / dt0 - (p2[i] - p0[i]) / (dt0 + dt1) + (p2[i] - p1[i]) / dt1;
    let t2 = (p2[i] - p1[i]) / dt1 - (p3[i] - p1[i]) / (dt1 + dt2) + (p3[i] - p2[i]) / dt2;
    t1 *= dt1; t2 *= dt1;
    const c0 = p1[i], c1 = t1, c2 = -3 * p1[i] + 3 * p2[i] - 2 * t1 - t2, c3 = 2 * p1[i] - 2 * p2[i] + t1 + t2;
    return c0 + c1 * t + c2 * t * t + c3 * t * t * t;
  });
}

/** Points along the route (mm), dense enough for length and clearance checks. */
export function sampleRoute(route) {
  const P = route.map(r => r.p), n = P.length, out = [P[0]];
  for (let i = 0; i < n - 1; i++) {
    const p0 = i === 0 ? sub(add(P[0], P[0]), P[1]) : P[i - 1];
    const p3 = i + 2 < n ? P[i + 2] : sub(add(P[n - 1], P[n - 1]), P[n - 2]);
    const steps = Math.max(2, Math.ceil(len(sub(P[i + 1], P[i])) / STEP));
    for (let k = 1; k <= steps; k++) out.push(catmull(p0, P[i], P[i + 1], p3, k / steps));
  }
  return out;
}

export function routeLength(route) {
  const s = sampleRoute(route);
  let L = 0;
  for (let i = 1; i < s.length; i++) L += len(sub(s[i], s[i - 1]));
  return L;
}

// ---------- plan ----------

const name = (lib, item) => `${itemName(lib, item)} (U${item.unit})`;

export function planCables(lib, cfg, layout, pcPort) {
  const R = lib.rules, cables = [], notes = [];
  const byId = new Map(cfg.items.map(i => [i.id, i]));
  const placed = new Map(layout.items.map(li => [li.id, li]));
  const sets = R.io_connection.cable_variants[R.io_connection.default_variant];
  const lengths = Object.keys(sets).map(Number).sort((a, b) => a - b);
  L = lanesOf(lib.desc(cfg.rack));

  // 1. Paralleling: HSSL1 of device n to HSSL2 of device n+1 (chain order = device ID); optional ring
  const rings = new Set(cfg.cables?.rings ?? []);
  cfg.parallel.forEach((chain, ci) => {
    const devs = chain.map(id => placed.get(id)).filter(Boolean);
    if (devs.length < 2) return;
    const pairs = devs.slice(0, -1).map((d, i) => [d, devs[i + 1], 0]);
    if (devs.length >= 3 && rings.has(chain[0])) pairs.push([devs[devs.length - 1], devs[0], 18]);
    pairs.forEach(([a, b, off], i) => {
      const ha = hsslPorts(lib, a), hb = hsslPorts(lib, b);
      if (!ha || !hb) { notes.push(`${name(lib, byId.get(a.id))}: no HSSL port position, so its paralleling cable isn't drawn.`); return; }
      const route = hsslRoute(ha.hssl1, hb.hssl2, off, ci * 7 + i);
      const m = routeLength(route) / 1000;
      const [hssl, other] = [a, b].map((d) => R.hil_devices[deviceName(lib, byId.get(d.id))]?.hssl), same = hssl === other;   // an admin may allow a pair with two sorts of plug
      const opts = (same && R.paralleling.cable_products[hssl]) || {};
      const fit = [1, 2].find(x => x >= m && opts[String(x)]);
      const product = fit ? opts[String(fit)] : null;
      const ring = off !== 0;
      cables.push({ id: `par:${ci}:${i}`, type: 'par', from: a.id, to: b.id, ends: [a.id, b.id], radius: 3.5,
        label: `Paralleling cable${ring ? ' (closes the ring)' : ''}: ${name(lib, byId.get(a.id))} HSSL1 → ${name(lib, byId.get(b.id))} HSSL2`,
        route, heads: true, lengthM: m, product, productName: product ? lib.product(product)?.name ?? product : same ? `no ${hssl} cable is that long` : `no catalogue cable joins ${hssl} and ${other}`, cableLengthM: fit ?? null });
      if (!same) notes.push(`${name(lib, byId.get(a.id))} has ${hssl} plugs and ${name(lib, byId.get(b.id))} has ${other}. The catalogue has no cable for that pair, so it is not in the parts list.`);
      else if (!fit) notes.push(`The paralleling cable from ${name(lib, byId.get(a.id))} to ${name(lib, byId.get(b.id))} needs ${m.toFixed(2)} m; the cables come in 1 m and 2 m. Move the devices closer together.`);
    });
  });

  // 2. PC connection: every HIL device to the PC, or through the rack's network switches.
  // Switch port rule (rack-units.json network_ports): switch 0 has one uplink to the PC, switches are
  // chained (one port at each end of a link), the HIL devices take the remaining ports in order; any
  // device left over is cabled straight to the PC and reported. A PC in the rack takes the uplink instead of the PC on the desk.
  const devices = layout.items.filter(li => deviceName(lib, byId.get(li.id)));
  const switches = layout.items.filter(li => lib.units.third_party[li.product]?.network_ports).sort((a, b) => b.unit - a.unit);
  const portsOf = (s) => lib.units.third_party[s.product].network_ports;
  // port i, counted from the last one: the model's own sockets, or places spread along a plain box
  const port = (s, i) => portPos(lib, s, `Port_${portsOf(s) - i}`)?.p ?? [170 - 20 * i, -1, s.generic ? s.generic.z0 + (s.generic.units * s.generic.pitch) / 2 : (s.parts[0]?.pos[2] ?? 0) + 22];
  const rackPc = layout.items.find(li => !deviceName(lib, byId.get(li.id)) && portPos(lib, li, 'Port_ETH1'));
  const n = switches.length;
  const free = switches.map((s, j) => portsOf(s) - 1 - (j < n - 1 ? 1 : 0));   // one "up" port each, one "down" port if chained on
  const used = switches.map(() => 0), overflow = [];
  const netCable = (id, from, to, label, route) => cables.push({ id, type: 'pc', from, to, ends: [from, to], radius: 2.5, heads: true, label, route,
    lengthM: routeLength(route) / 1000, product: null, productName: 'not a catalogue item' });
  devices.forEach((d, k) => {
    const eth = portPos(lib, d, 'Port_Ethernet');
    if (!eth) return;
    const j = switches.findIndex((s, i) => used[i] < free[i]);
    if (j < 0) {
      if (n) overflow.push(d);
      netCable(`pc:${d.id}`, d.id, null, `Network cable: ${name(lib, byId.get(d.id))} Ethernet → PC on the desk${n ? ' (no free switch port)' : ''}`, rearToPc(eth.p, pcPort, k));
      return;
    }
    const s = switches[j];
    netCable(`pc:${d.id}`, d.id, s.id, `Network cable: ${name(lib, byId.get(d.id))} Ethernet → ${name(lib, byId.get(s.id))}`, rearToFront(eth.p, port(s, used[j]++), k));
  });
  switches.forEach((s, j) => {
    const up = port(s, portsOf(s) - 1);
    if (j === 0 && rackPc) netCable(`pc:${s.id}:${rackPc.id}`, s.id, rackPc.id, `Network cable: ${name(lib, byId.get(s.id))} → ${name(lib, byId.get(rackPc.id))} Ethernet`,
      rearToFront(portPos(lib, rackPc, 'Port_ETH1').p, up, devices.length).reverse());
    else if (j === 0) netCable(`pc:${s.id}`, s.id, null, `Network cable: ${name(lib, byId.get(s.id))} → PC on the desk`, frontToPc(up, pcPort, devices.length));
    else {
      const prev = switches[j - 1];
      netCable(`pc:${prev.id}:${s.id}`, prev.id, s.id, `Network cable: ${name(lib, byId.get(prev.id))} → ${name(lib, byId.get(s.id))} (switch link)`,
        frontToFront(port(prev, portsOf(prev) - 2), up, j));
    }
  });
  const needed = devices.length + (n ? 1 + 2 * (n - 1) : 0), available = switches.reduce((a, s) => a + portsOf(s), 0);
  const network = { switches: n, needed, available, overflow: overflow.map(d => d.id) };
  if (overflow.length) {
    const sw = n === 1 ? `The ${name(lib, byId.get(switches[0].id))} has ${available} ports` : `The ${n} switches have ${available} ports between them`;
    const what = `${devices.length} HIL devices and the uplink to the PC${n > 1 ? ', plus the links between the switches,' : ''} need ${needed}`;
    const who = overflow.map(d => name(lib, byId.get(d.id)));
    network.message = `${sw}: ${what}. ${list(who)} ${who.length > 1 ? 'are' : 'is'} cabled straight to the PC for now; add another switch.`;
    notes.unshift(network.message);
  }

  // 3. HIL IO cables: two per connected row (analog, digital). Planned last, because they keep clear of the round cables behind the devices.
  const jobs = [], io = [], ioSets = [];
  for (const k of cfg.connections) {
    const dev = placed.get(k.to), unit = placed.get(k.from);
    if (!dev || !unit) continue;
    for (const row of k.rows ?? [1]) {
      const dp = deviceIoPorts(lib, dev, row);
      // a unit with two IO rows of its own: lower row to lower row, upper to upper
      const up = hasPort(lib, unit, 'Conn_Analog_Lower') ? deviceIoPorts(lib, unit, row) : { analog: 'Conn_Analog_IO', digital: 'Conn_Digital_IO' };
      const kinds = [], ends = [];
      for (const [kind, dName, uName] of [['Analog', dp.analog, up.analog], ['Digital', dp.digital, up.digital]]) {
        const a = portPos(lib, dev, dName), b = portPos(lib, unit, uName);
        if (!a || !b) { notes.push(`${name(lib, byId.get(k.from))}: no ${kind} I/O port position in its description file, so its cable isn't drawn.`); continue; }
        kinds.push(kind); ends.push([a, b]);
      }
      if (ends.length) jobs.push({ k, row, dp, kinds, ends, gaps: gapsNext(lib, cfg, layout, dev),
        far: dp.rowName === 'IO row' ? 0 : row === 1 ? 1 : -1 });
    }
  }
  const rackDesc = lib.desc(cfg.rack), solid = bodies(lib, layout);
  // the round cables behind the devices, where a ribbon could meet them
  const round = cables.flatMap((c) => sampleRoute(c.route)).filter((p) => p[1] > 200 && Math.abs(p[0]) < 64.5 + RIBBON_W / 2 + 10);
  const behind = (z0, z1) => Math.max(0, ...solid.filter((b) => b.lo[2] < z1 - 1 && b.hi[2] > z0 + 1).map((b) => b.hi[1]), ...round.filter((p) => p[2] > z0 - 8 && p[2] < z1 + 8).map((p) => p[1]));
  const clear = (routes) => !checkClearance(lib, layout, rackDesc, routes.map((route) => ({ id: 't', route, width: RIBBON_W, lengthM: routeLength(route) / 1000 }))).length;
  const planned = planRibbons(jobs, behind, rackDesc.door_frame_back_face_y_mm ?? -58, clear);
  jobs.forEach(({ k, row, dp, kinds, ends }, j) => {
    const pair = kinds.map((kind, i) => ({ id: `io:${k.from}:${row}:${kind}`, type: 'io', from: k.to, to: k.from, ends: [k.to, k.from], kind, row,
      label: `HIL IO cable, ${kind} I/O: ${name(lib, byId.get(k.to))} ${dp.rowName} → ${name(lib, byId.get(k.from))}`,
      route: planned[j].routes[i], width: RIBBON_W, lengthM: routeLength(planned[j].routes[i]) / 1000, rearEnd: ends[i][1].face === 'rear', via: planned[j].via,
      plugs: ends[i].map((e) => ({ p: e.p, face: e.face })) }));
    io.push(...pair);
    const need = Math.max(...pair.map(c => c.lengthM));
    const fit = lengths.find(l => l >= need);
    const product = fit ? sets[String(fit)] ?? sets[fit.toFixed(1)] : 'hil-io-cable-set';
    const set = { product, lengthM: fit ?? need, need, too: !fit, cables: pair };
    for (const c of pair) { c.product = product; c.productName = lib.product(product)?.name ?? product; c.set = set; }
    ioSets.push(set);
    if (!fit) notes.push(`${name(lib, byId.get(k.from))} is ${need.toFixed(2)} m of cable away from ${name(lib, byId.get(k.to))}; the IO cable sets go up to 1 m. Move the two units closer together.`);
    // The rear connector positions of the EPC Power and ABB DriveLab units are guesses until Typhoon sends rear photos
    // (guessed_ports in rules.json). The visitor is not told: it is nothing they can act on.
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
function bodies(lib, layout) {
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
      const w = d.width_body ?? d.width_panel ?? d.tray_width, dep = d.depth_body ?? d.depth_panel_to_panel ?? d.depth, h = d.height_body ?? d.side_wall_height;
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
