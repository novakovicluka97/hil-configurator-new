// Cables, planned from the connections the user made. Pure data, no three.js.
// Every cable runs between two port positions from the description files; the
// route is a list of waypoints in the rack's millimetre frame (x right, y back
// from the ear plane, z up), smoothed into a curve by the drawing code
// (cabledraw.js) and by `sampleRoute` here, which also gives the routed length.
//
//   planCables(lib, cfg, layout, pcPort) -> { cables, items, notes }
//   cables: [{ id, type: 'io'|'par'|'pc', from, to, ends: [itemId, itemId|null],
//              label, route: [{p:[x,y,z], w?:[x,y,z]}], radius?, lengthM, product, productName, setKey? }]
//   items:  [{ product, name, qty, lengthM }]   cable products for the parts list (no prices)
//   notes:  plain sentences (too long, ports guessed, ...)
import { deviceName, itemName } from './rackmodel.js';

const RIBBON_W = 61;              // mm
// The curve overshoots its waypoints by up to about 5 mm, so runs keep that much from their limits.
const Y_RIB = [-37, -46];         // front ribbon runs, lower and upper row (door frame at y = -58, glass -67)
const Y_FRONT_SIDE = -50;         // sideways run in front of the handles (they reach y = -46)
const X_CHANNEL = 288;            // side channel between rails (|x| <= 250) and side panel (317)
const Y_BACK = 385;               // behind every device (deepest 357), in front of the rear rails (454)
const Y_HSSL = 372;
const Y_BACK_RIB = 418;           // ribbons behind the devices: clear of the HSSL cables (up to ~381) and the rear rails (454)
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

/** Both connectors on the front: a ribbon hanging in front of the panels. */
function frontLoop(a, b, yRun) {
  const A = add(a, [0, -6, 0]), B = add(b, [0, -6, 0]);
  const dz = B[2] - A[2], s = Math.sign(dz) || -1;
  const r = [wp(A, X), wp([A[0], -24, A[2]], X)];
  if (Math.abs(dz) > 140) {
    // straight run at yRun; a waypoint every 120 mm keeps the smoothed curve from bulging toward the door
    const z0 = A[2] + s * 55, z1 = B[2] - s * 55, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      r.push(wp([A[0] + (B[0] - A[0]) * (0.2 + 0.6 * f), yRun, z0 + (z1 - z0) * f], X));
    }
  } else {
    r.push(wp([(A[0] + B[0]) / 2, yRun, (A[2] + B[2]) / 2 - 30], X));     // gentle sag
  }
  r.push(wp([B[0], -24, B[2]], X), wp(B, X));
  return r;
}

/**
 * From a front connector to a rear one: down (or up) the front like the other
 * ribbons to the unit's height, sideways in front of that unit only, back
 * through the side channel, and in to the rear connector from behind.
 */
function frontToRear(a, b, side, yRun) {
  const xc = side * X_CHANNEL, A = add(a, [0, -6, 0]), B = add(b, [0, 6, 0]);
  const zt = B[2], s = Math.sign(zt - A[2]) || -1;
  const r = [wp(A, X), wp([A[0], -24, A[2]], X)];
  const z0 = A[2] + s * 55, z1 = zt - s * 80, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
  if (Math.abs(zt - A[2]) > 200) for (let i = 0; i <= n; i++) r.push(wp([A[0], yRun, z0 + (z1 - z0) * i / n], X));
  r.push(wp([A[0] + side * 40, Y_FRONT_SIDE, zt], Z), wp([side * 240, Y_FRONT_SIDE, zt], Z), wp([xc, -24, zt], Z), wp([xc, 60, zt], Z),
    wp([xc, Y_BACK - 40, zt], Z), wp([side * 200, Y_BACK - 30, zt], Z), wp([B[0], B[1] + 34, zt], X), wp(B, X));
  return r;
}

/**
 * Tidy route to a rear connector through a free rack unit next to the HIL
 * device: into the empty unit, straight through it to the back, then up or
 * down behind the devices and in to the rear connector. The ribbon lies flat
 * (width across the rack) all the way. Analog and digital cross over at the
 * back on two depths, so they never touch.
 */
function throughFreeUnit(a, b, zGap, row, kind) {
  const A = add(a, [0, -6, 0]), B = add(b, [0, 6, 0]);
  const zg = zGap + (row === 2 ? 7 : -7);                       // two rows share a free unit on two levels
  const s = Math.sign(zg - A[2]) || -1;                         // into the gap: down (-1) or up (+1)
  const yb = backLane(row, kind);
  const t = Math.sign(B[2] - zg) || -1;                         // behind the devices: down or up to the unit
  const r = [wp(A, X), wp([A[0], -24, A[2]], X), wp([A[0], -30, zg - s * 22], X),
    wp([A[0], -12, zg], X), wp([A[0], 60, zg], X), wp([A[0], 180, zg], X), wp([A[0], 300, zg], X),
    wp([A[0], yb - 20, zg], X), wp([A[0], yb, zg + t * 30], X)];
  // straight down (or up) at its own x, crossing to the rear connector's side only in the last 160 mm
  const z0 = zg + t * 30, z1 = B[2] - t * 160, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
  if (Math.sign(z1 - z0) === t) for (let i = 1; i <= n; i++) r.push(wp([A[0], yb, z0 + (z1 - z0) * i / n], X));
  r.push(wp([B[0], yb, B[2] - t * 45], X), wp([B[0], B[1] + 40, B[2]], X), wp(B, X));
  return r;
}

/** Depth of a ribbon's run behind the devices: rows and analog/digital each get their own lane. */
const backLane = (row, kind) => Y_BACK_RIB + (row === 2 ? 16 : 0) + (kind === 'Digital' ? 8 : 0);

/**
 * Front connector to front connector the tidy way: into a free rack unit next
 * to the HIL device, along the back of the rack, and forward through a free
 * rack unit next to the other unit into its connector. Flat all the way.
 */
export function throughTwoFreeUnits(a, b, zGapA, zGapB, row, kind) {
  const A = add(a, [0, -6, 0]), B = add(b, [0, -6, 0]);
  const dz = row === 2 ? 7 : -7, za = zGapA + dz, zb = zGapB + dz;
  const sa = Math.sign(za - A[2]) || -1, sb = Math.sign(zb - B[2]) || -1;
  const yb = backLane(row, kind), t = Math.sign(zb - za) || -1;
  const r = [wp(A, X), wp([A[0], -24, A[2]], X), wp([A[0], -30, za - sa * 22], X),
    wp([A[0], -12, za], X), wp([A[0], 120, za], X), wp([A[0], 300, za], X), wp([A[0], yb - 20, za], X), wp([A[0], yb, za + t * 30], X)];
  const z0 = za + t * 30, z1 = zb - t * 30, n = Math.max(1, Math.round(Math.abs(z1 - z0) / 120));
  for (let i = 1; i < n; i++) r.push(wp([A[0] + (B[0] - A[0]) * i / n, yb, z0 + (z1 - z0) * i / n], X));
  r.push(wp([B[0], yb, z1], X), wp([B[0], yb - 20, zb], X), wp([B[0], 300, zb], X), wp([B[0], 120, zb], X), wp([B[0], -12, zb], X),
    wp([B[0], -30, zb - sb * 22], X), wp([B[0], -24, B[2]], X), wp(B, X));
  return r;
}

/** Is any other unit placed between two items (so a ribbon in front would cross its panel)? */
function unitsBetween(layout, p, q) {
  const lo = Math.min(p.top, q.top) + 1, hi = Math.max(p.unit, q.unit) - 1;
  return lo <= hi && layout.items.some(it => it !== p && it !== q && it.unit <= hi && it.top >= lo);
}

/** Free rack units directly below and above a device: [{unit, z (centre, mm), side: -1|1}] */
export function freeUnitsNext(lib, cfg, layout, dev) {
  const d = lib.desc(cfg.rack), nU = d.rack_units, pitch = d.units.pitch_mm, z1 = d.units.unit1_lower_z_mm;
  const taken = new Set();
  for (const it of layout.items) for (let u = it.unit; u <= it.top; u++) taken.add(u);
  const out = [];
  for (const [u, side] of [[dev.unit - 1, -1], [dev.top + 1, 1]]) {
    if (u >= 1 && u <= nU && !taken.has(u)) out.push({ unit: u, z: z1 + (u - 1) * pitch + pitch / 2, side });
  }
  return out;
}

// Network cables run as one loom in the left side channel: each cable gets a small, bounded offset
// (a few millimetres), so 16 or more devices still keep every cable between the rails and the side panel.
const loomX = (k) => -276 + ((k % 5) - 2) * 3;                   // x in -282 .. -270 (rails end at -250, side panel at -317)
const loomY = (k) => Y_BACK + (k % 4) * 6;                         // behind the devices, in front of the rear rails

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
  return [wp(add(a, [0, 4, 0])), wp([a[0], a[1] + 40, a[2]]), wp([xc + 60, yb, a[2]]), wp([xc + 12, yb, a[2] - 10]), wp([xc, yb, a[2] - 45]), ...underRackToPc(xc, yb, pc, k)];
}

/** Rear port of a device to a front port of the switch, through the left channel. */
function rearToFront(a, b, k) {
  const xc = loomX(k), yb = loomY(k), zb = b[2] + ((k % 3) - 1) * 4;
  return [
    wp(add(a, [0, 4, 0])), wp([a[0], a[1] + 40, a[2]]), wp([xc + 60, yb, a[2]]), wp([xc + 12, yb, a[2] + Math.sign(zb - a[2]) * 10]),
    wp([xc, yb, a[2] + Math.sign(zb - a[2]) * 45]), wp([xc, yb - 30, zb]), wp([xc, 60, zb]), wp([xc + 8, 0, zb]), wp([xc + 40, -22 - (k % 4) * 2, zb]),
    wp([b[0], -22 - (k % 4) * 2, b[2]]), wp(add(b, [0, -4, 0])),
  ];
}

/** Front port of one switch to a front port of another, through the left channel. */
function frontToFront(a, b, k) {
  const xc = loomX(k), y0 = -24 - (k % 3) * 3;
  return [wp(add(a, [0, -4, 0])), wp([a[0], y0, a[2]]), wp([xc + 40, y0, a[2]]), wp([xc + 8, 0, a[2]]), wp([xc, 40, a[2]]),
    wp([xc, 40, b[2]]), wp([xc + 8, 0, b[2]]), wp([xc + 40, y0, b[2]]), wp([b[0], y0, b[2]]), wp(add(b, [0, -4, 0]))];
}

/** Front port of the switch to the PC: into the left channel, down, out under the rack. */
function frontToPc(a, pc, k) {
  const xc = loomX(k), yb = loomY(k) + 20;
  return [wp(add(a, [0, -4, 0])), wp([a[0], -24, a[2]]), wp([xc + 40, -24, a[2]]), wp([xc + 8, 0, a[2]]), wp([xc, 40, a[2]]), wp([xc, yb, a[2]]),
    ...underRackToPc(xc, yb, pc, k)];
}

/** HSSL1 of one device to HSSL2 of the next, behind the devices. */
function hsslRoute(a, b, off) {
  const ya = a[1] + 30, yb = b[1] + 30;
  return [wp(add(a, [0, 4, 0])), wp([a[0], ya, a[2]]), wp([(a[0] + b[0]) / 2 + off, Y_HSSL + off / 2, (a[2] + b[2]) / 2]),
    wp([b[0], yb, b[2]]), wp(add(b, [0, 4, 0]))];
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
  const variant = cfg.cables?.ioVariant ?? R.io_connection.default_variant ?? 'with_housing';
  const sets = R.io_connection.cable_variants[variant];
  const lengths = Object.keys(sets).map(Number).sort((a, b) => a - b);
  const routing = cfg.cables?.routing === 'shortest' ? 'shortest' : 'tidy';

  // 1. HIL IO cables: two per connected row (analog, digital)
  const ioSets = [];
  for (const k of cfg.connections) {
    const dev = placed.get(k.to), unit = placed.get(k.from);
    if (!dev || !unit) continue;
    for (const row of k.rows ?? [1]) {
      const dp = deviceIoPorts(lib, dev, row);
      const pair = [];
      for (const [kind, dName, uName] of [['Analog', dp.analog, 'Conn_Analog_IO'], ['Digital', dp.digital, 'Conn_Digital_IO']]) {
        const a = portPos(lib, dev, dName), b = portPos(lib, unit, uName);
        if (!a || !b) { notes.push(`${name(lib, byId.get(k.from))}: no ${kind} I/O port position in its description file, so its cable isn't drawn.`); continue; }
        const yRun = Y_RIB[row === 2 ? 1 : 0];
        let route, via = null, frontM = null;
        const clear = (r) => !checkClearance(lib, layout, lib.desc(cfg.rack), [{ id: 't', route: r, width: RIBBON_W, lengthM: routeLength(r) / 1000 }]).length;
        if (b.face === 'front') {
          // other units in between: tidy route through free units at both ends, when there are such units and it is clear
          // ('tidy' routing; 'shortest' always hangs the ribbon in front, which keeps the standard sets)
          const loop = frontLoop(a.p, b.p, yRun);
          if (routing === 'tidy' && unitsBetween(layout, dev, unit)) {
            const towardB = Math.sign(b.p[2] - a.p[2]) || -1;
            const pref = (side) => (g, h) => (h.side === side) - (g.side === side);
            const ga = freeUnitsNext(lib, cfg, layout, dev).sort(pref(towardB)), gb = freeUnitsNext(lib, cfg, layout, unit).sort(pref(-towardB));
            outer: for (const g of ga) for (const h of gb) {
              if (g.unit === h.unit) continue;
              const r = throughTwoFreeUnits(a.p, b.p, g.z, h.z, row, kind);
              if (clear(r)) { route = r; via = [g.unit, h.unit]; frontM = routeLength(loop) / 1000; break outer; }
            }
          }
          route ??= loop;
        } else {
          // a rear connector: through a free rack unit next to the HIL device when that route is clear;
          // else round the side (leaving on the front connector's side, so the long sideways run is at the back)
          const toward = Math.sign(b.p[2] - a.p[2]) || -1;
          const gaps = freeUnitsNext(lib, cfg, layout, dev).sort((g, h) => (h.side === toward) - (g.side === toward));
          for (const g of gaps) {
            const r = throughFreeUnit(a.p, b.p, g.z, row, kind);
            if (clear(r)) { route = r; via = [g.unit]; break; }
          }
          route ??= frontToRear(a.p, b.p, Math.sign(a.p[0]) || 1, yRun);
        }
        const c = { id: `io:${k.from}:${row}:${kind}`, type: 'io', from: k.to, to: k.from, ends: [k.to, k.from], kind, row,
          label: `HIL IO cable, ${kind} I/O: ${name(lib, byId.get(k.to))} ${dp.rowName} → ${name(lib, byId.get(k.from))}`,
          route, width: RIBBON_W, lengthM: routeLength(route) / 1000, rearEnd: b.face === 'rear', via, frontM };
        cables.push(c); pair.push(c);
      }
      if (!pair.length) continue;
      const need = Math.max(...pair.map(c => c.lengthM));
      const fit = lengths.find(l => l >= need);
      const product = fit ? sets[String(fit)] ?? sets[fit.toFixed(1)] : 'hil-io-cable-set';
      const set = { product, lengthM: fit ?? need, need, too: !fit, cables: pair };
      for (const c of pair) { c.product = product; c.productName = lib.product(product)?.name ?? product; c.set = set; }
      ioSets.push(set);
      if (!fit) {
        const how = !pair[0].rearEnd ? '' : pair[0].via ? ` (its IO connectors are on the rear panel; the cable goes through the free U${pair[0].via.join(' and U')} to the back)`
          : ' (its IO connectors are on the rear panel, so the cable runs round the side; a free rack unit right next to the HIL device gives a shorter route through the rack)';
        const front = pair[0].frontM != null && Math.max(...pair.map(c => c.frontM)) <= lengths[lengths.length - 1];
        notes.push(front
          ? `${name(lib, byId.get(k.from))}: the tidy route through the free U${pair[0].via.join(' and U')} needs ${need.toFixed(2)} m, more than the 1 m IO cable sets; hanging in front, a ${lengths.find(l => l >= Math.max(...pair.map(c => c.frontM)))} m set would reach (Routing: Shortest).`
          : `${name(lib, byId.get(k.from))} is ${need.toFixed(2)} m of cable away from ${name(lib, byId.get(k.to))}; the IO cable sets go up to 1 m. Move the two units closer together${how}.`);
      }
      if (pair.some(c => c.rearEnd) && R.io_connection.guessed_ports) {
        const g = `Cable end points on the rear of ${itemName(lib, byId.get(k.from))} are assumed until rear photos exist.`;
        if (!notes.includes(g)) notes.push(g);
      }
    }
  }

  // 2. Paralleling: HSSL1 of device n to HSSL2 of device n+1 (chain order = device ID); optional ring
  const rings = new Set(cfg.cables?.rings ?? []);
  cfg.parallel.forEach((chain, ci) => {
    const devs = chain.map(id => placed.get(id)).filter(Boolean);
    if (devs.length < 2) return;
    const pairs = devs.slice(0, -1).map((d, i) => [d, devs[i + 1], 0]);
    if (devs.length >= 3 && rings.has(chain[0])) pairs.push([devs[devs.length - 1], devs[0], 18]);
    pairs.forEach(([a, b, off], i) => {
      const ha = hsslPorts(lib, a), hb = hsslPorts(lib, b);
      if (!ha || !hb) { notes.push(`${name(lib, byId.get(a.id))}: no HSSL port position, so its paralleling cable isn't drawn.`); return; }
      const route = hsslRoute(ha.hssl1, hb.hssl2, off);
      const L = routeLength(route) / 1000;
      const hssl = R.hil_devices[deviceName(lib, byId.get(a.id))]?.hssl;
      const opts = R.paralleling.cable_products[hssl] ?? {};
      const fit = [1, 2].find(m => m >= L && opts[String(m)]);
      const product = fit ? opts[String(fit)] : null;
      const ring = off !== 0;
      cables.push({ id: `par:${ci}:${i}`, type: 'par', from: a.id, to: b.id, ends: [a.id, b.id], radius: 3.5,
        label: `Paralleling cable${ring ? ' (closes the ring)' : ''}: ${name(lib, byId.get(a.id))} HSSL1 → ${name(lib, byId.get(b.id))} HSSL2`,
        route, lengthM: L, product, productName: product ? lib.product(product)?.name ?? product : `no ${hssl} cable is that long`, cableLengthM: fit ?? null });
      if (!fit) notes.push(`The paralleling cable from ${name(lib, byId.get(a.id))} to ${name(lib, byId.get(b.id))} needs ${L.toFixed(2)} m; the cables come in 1 m and 2 m. Move the devices closer together.`);
    });
  });

  // 3. PC connection: every HIL device to the PC, or through the rack's network switches.
  // Switch port rule (rack-units.json network_ports): switch 0 has one uplink to the PC, switches are
  // chained (one port at each end of a link), the HIL devices take the remaining ports in order; any
  // device left over is cabled straight to the PC and reported.
  const devices = layout.items.filter(li => deviceName(lib, byId.get(li.id)));
  const switches = layout.items.filter(li => li.generic && lib.units.third_party[li.product]?.network_ports).sort((a, b) => b.unit - a.unit);
  const portsOf = (s) => lib.units.third_party[s.product].network_ports;
  const zMid = (s) => s.generic.z0 + 0.4 + (s.generic.units * s.generic.pitch - 0.8) / 2;
  const port = (s, i) => [170 - 20 * i, -1, zMid(s)];                    // ports spread along the front, left to right
  const n = switches.length;
  const free = switches.map((s, j) => portsOf(s) - 1 - (j < n - 1 ? 1 : 0));   // one "up" port each, one "down" port if chained on
  const used = switches.map(() => 0), overflow = [];
  const netCable = (id, from, to, label, route) => cables.push({ id, type: 'pc', from, to, ends: [from, to], radius: 2.5, label, route,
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
    if (j === 0) netCable(`pc:${s.id}`, s.id, null, `Network cable: ${name(lib, byId.get(s.id))} → PC on the desk`, frontToPc(up, pcPort, devices.length));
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

  // cable products for the parts list (aggregated; no prices)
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
  return { cables, items: [...items.values()], notes, variant, routing, network };
}

// ---------- clearance ----------

/**
 * Points of each cable that pass through a device body, a rail or the closed
 * door. The first and last 35 mm of a cable (the plugs at the connectors) are skipped.
 * -> [{cable, what, at:[x,y,z]}]
 */
export function checkClearance(lib, layout, rackDesc, cables, door = 'closed') {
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
  const zTop = rackDesc.units.top_of_unit_42_z_mm ?? (rackDesc.units.unit1_lower_z_mm + rackDesc.rack_units * rackDesc.units.pitch_mm);
  for (const rails of [rackDesc.front_rails, rackDesc.rear_rails]) {
    for (const s of [-1, 1]) boxes.push({ what: 'a rack rail', lo: [s < 0 ? -250 : 225, rails.y_mm[0], 200], hi: [s < 0 ? -225 : 250, rails.y_mm[1], zTop] });
  }
  const doorY = rackDesc.door_frame_back_face_y_mm ?? -58, half = (rackDesc.outer_mm?.width ?? 634) / 2;
  const hits = [];
  for (const c of cables) {
    const s = sampleRoute(c.route);
    let along = 0;
    const total = c.lengthM * 1000;
    const r = (c.width ? 1 : c.radius ?? 2);
    for (let i = 0; i < s.length; i++) {
      if (i) along += len(sub(s[i], s[i - 1]));
      if (along < 35 || total - along < 35) continue;
      const p = s[i];
      if (door === 'closed' && Math.abs(p[0]) < half && p[1] < doorY + r && p[2] > 100) { hits.push({ cable: c.id, what: 'the closed door', at: p }); break; }
      const b = boxes.find(b => p[0] > b.lo[0] + 1 - r && p[0] < b.hi[0] - 1 + r && p[1] > b.lo[1] + 1 - r && p[1] < b.hi[1] - 1 + r && p[2] > b.lo[2] + 1 - r && p[2] < b.hi[2] - 1 + r);
      if (b) { hits.push({ cable: c.id, what: b.what, at: p }); break; }
    }
  }
  return hits;
}
