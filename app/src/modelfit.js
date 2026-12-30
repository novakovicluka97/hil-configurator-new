// Where an uploaded 3D model stands in the rack: a first guess, what looks wrong, and the facts that are stored with it.
// Points are in the frame of the app's own models, in mm: x to the right seen from the front, y from the front of the rack ears
// to the back, z up from the bottom of the lowest rack unit. A device on a shelf has y = 0 at its front panel and z = 0 under it.
// At the end: the pieces of a model, so that a click on a connector lands in its middle.
// No three.js, no DOM.

import { PITCH, isIo, portSize } from './partfit.js';

export { PITCH, isIo, portSize };
/** From the analog to the digital connector on every HIL device, in mm. */
export const APART = 129;
export const MOST_UNITS = 12;          // the server checks the same (api/admin/models.php)
const RACK_WIDTH = [465, 490];         // a device with ears for a 19-inch rack is about 482 wide
const BETWEEN_RAILS = 452;

/** The outer size of `P` (x, y, z of every corner, three corners a triangle). `keep(x, y, z)`: only these corners. */
export function boxOf(P, keep = null) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    if (keep && !keep(P[i], P[i + 1], P[i + 2])) continue;
    for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  }
  return { lo, hi, size: hi.map((v, k) => Math.max(0, v - lo[k])) };
}

/**
 * The outermost of the large flat faces that look to the front or the back. `only(triangle's corners)`: which triangles count.
 * `back`: the one furthest to the back instead of the front. -> { y, x0, x1, z0, z1 } or null
 */
export function flatFace(P, only = null, back = false) {
  const bins = new Map();
  for (let i = 0; i < P.length; i += 9) {
    if (only && !only(i)) continue;
    const ax = P[i + 3] - P[i], ay = P[i + 4] - P[i + 1], az = P[i + 5] - P[i + 2], bx = P[i + 6] - P[i], by = P[i + 7] - P[i + 1], bz = P[i + 8] - P[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, area = Math.hypot(nx, ny, nz) / 2;
    if (!area || Math.abs(ny) / 2 < area * 0.95) continue;
    const y = (P[i + 1] + P[i + 4] + P[i + 7]) / 3, key = Math.round(y * 2), b = bins.get(key) ?? { area: 0, sum: 0, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    b.area += area; b.sum += area * y;
    for (let k = i; k < i + 9; k += 3) { b.x0 = Math.min(b.x0, P[k]); b.x1 = Math.max(b.x1, P[k]); b.z0 = Math.min(b.z0, P[k + 2]); b.z1 = Math.max(b.z1, P[k + 2]); }
    bins.set(key, b);
  }
  const most = Math.max(0, ...[...bins.values()].map((b) => b.area));
  const f = [...bins].filter(([, b]) => b.area > most * 0.5).sort(([a], [b]) => (back ? b - a : a - b))[0]?.[1];
  return f ? { y: f.sum / f.area, x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1 } : null;
}

/** A first guess for a model that stands upright with its front to the front. -> { mount: 'ears' | 'shelf', units, at: [x, y, z] }: the point that becomes 0, 0, 0 */
export function guess(P) {
  const b = boxOf(P), mid = (b.lo[0] + b.hi[0]) / 2, half = b.size[0] / 2;
  if (b.size[0] >= RACK_WIDTH[0] && b.size[0] <= RACK_WIDTH[1]) {
    const edge = (x) => Math.abs(x - mid) > half - 4;              // only the ears reach this far out
    const ears = flatFace(P, (i) => edge(P[i]) || edge(P[i + 3]) || edge(P[i + 6]));
    if (ears) {
      const tall = ears.z1 - ears.z0, units = Math.min(MOST_UNITS, Math.max(1, Math.round((tall + 1) / PITCH), Math.round(b.size[2] / PITCH - 0.25)));
      const z = Math.abs(units * PITCH - tall) < 4 ? ears.z0 : tall > units * PITCH - 15 ? (ears.z0 + ears.z1 - units * PITCH) / 2 : Math.min(ears.z0, b.lo[2]);
      return { mount: 'ears', units, at: [mid, ears.y, z] };
    }
  }
  return { mount: 'shelf', units: null, at: [mid, flatFace(P)?.y ?? b.lo[1], b.lo[2]] };
}

/** How many millimetres one unit of the file is, by the size of the model: GLB files should be in metres, but some programs write millimetres. */
export function guessScale(size) { return Math.max(...size) > 20 ? 1 : 1000; }

/** What looks wrong: [{ text, stop }]. stop: it cannot be saved like this. */
export function look(P, { mount, units }) {
  const b = boxOf(P), out = [], say = (text, stop = false) => out.push({ text, stop }), n = (v) => Math.round(v);
  if (b.size[0] > 500 || b.size[2] > 700 || b.size[1] > 1200 || Math.max(...b.size) < 20) say(`The model is ${n(b.size[0])} × ${n(b.size[2])} × ${n(b.size[1])} mm (width × height × depth). No rack device has that size. Check the measure and how it is turned.`, true);
  else if (mount === 'ears') {
    if (b.size[0] < RACK_WIDTH[0] || b.size[0] > RACK_WIDTH[1]) say(`The model is ${n(b.size[0])} mm wide. With rack ears it should be about 482 mm.`);
    const behind = boxOf(P, (x, y) => y > 12);
    if (behind.size[0] > BETWEEN_RAILS) say(`Behind the ears the model is ${n(behind.size[0])} mm wide. Between the rails there are only 450 mm.`);
    if (b.hi[2] > units * PITCH + 1.5) say(`The model reaches ${n(b.hi[2] - units * PITCH)} mm into the rack unit above. Choose a bigger height or move it down.`);
    if (b.lo[2] < -1.5) say(`The model reaches ${n(-b.lo[2])} mm into the rack unit below. Move it up, or leave out the feet.`);
    if (b.hi[1] <= 0) say('The whole model stands in front of the rack. Move it back.', true);
  } else if (b.size[0] > 440) say(`The model is ${n(b.size[0])} mm wide. A rack shelf has room for about 440 mm.`);
  return out;
}

/** The connectors a device needs, in the order they are clicked: [{ name, label, face?: where it has to be }]. */
export function portsFor({ device = null, rows }) {
  const io = (kind, row) => {
    const name = `Conn_${kind}`, words = `${kind} IO`;
    if (rows === 2) return { name: `${name}_${row}`, label: `${words}, ${row.toLowerCase()} row` };
    return { name: device ? name : `${name}_IO`, label: words };
  };
  const list = (rows === 2 ? ['Lower', 'Upper'] : rows ? [''] : []).flatMap((r) => [io('Analog', r), io('Digital', r)]);
  return device ? [...list.map((p) => ({ ...p, face: 'front' })), { name: 'Port_HSSL', label: 'Paralleling link (HSSL)', face: 'back' }, { name: 'Port_Ethernet', label: 'Network (Ethernet)', face: 'back' }] : list;
}

/** What is wrong with the connectors, in words, or null. `ports`: name -> { x, y, z, face } */
export function portProblem(need, ports) {
  const open = need.find((p) => !ports.has(p.name));
  if (open) return `Click on the model where this connector is: ${open.label}.`;
  for (const p of need) if (p.face && ports.get(p.name).face !== p.face) return `${p.label} has to be on the ${p.face} of a HIL device.`;
  const io = need.filter((p) => isIo(p.name)).map((p) => ({ ...p, ...ports.get(p.name) }));
  if (new Set(io.map((p) => p.face)).size > 1) return 'All IO connectors have to be on the same side of the device.';
  for (const a of io.filter((p) => p.name.includes('Analog'))) {
    const d = io.find((p) => p.name === a.name.replace('Analog', 'Digital'));
    if (a.x >= d.x) return 'Seen from the front, analog has to be on the left and digital on the right. Otherwise the cables cross.';
    if (a.name.endsWith('_Lower')) { const up = io.find((p) => p.name === a.name.replace('Lower', 'Upper')); if (up.z <= a.z) return 'The upper row has to be above the lower row.'; }
  }
  return null;
}

/** On the desk a board plugs into both connectors of a row at once. A warning when they are not where a board has its plugs, else ''. */
export function apartText(ports) {
  for (const [name, a] of ports) {
    const d = name.startsWith('Conn_Analog') && ports.get(name.replace('Analog', 'Digital'));
    if (d && Math.abs(d.x - a.x - APART) > 4) return ` But analog and digital are ${Math.round(d.x - a.x)} mm apart, and a board on the desk has its plugs ${APART} mm apart. It would not sit right.`;
    if (d && Math.abs(d.z - a.z) > 4) return ' But analog and digital are not at the same height, so a board on the desk would not sit right.';
  }
  return '';
}

/** The facts to store with a model that is in its place (api/admin/models.php checks them). */
export function factsOf(P, { mount, units, device, rows, ports, triangles }) {
  const r = (v) => Math.round(v * 10) / 10, b = boxOf(P), behind = boxOf(P, (x, y) => y > 12), deep = Math.max(0, b.hi[1]);
  return { size: { width: r(b.size[0]), height: r(mount === 'shelf' ? b.hi[2] : b.size[2]), depth: r(b.size[1]) }, triangles, mount, ...(mount === 'ears' ? { units } : {}),
    depth_body: r(deep), width_body: r(Number.isFinite(behind.size[0]) ? behind.size[0] : 0), front: r(Math.max(0, -b.lo[1])), ...(device ? { device } : {}), io_rows: rows,
    ports: [...ports].map(([name, p]) => ({ name, face: p.face, x: r(p.x), y: r(p.y), z: r(p.z) })) };
}

// ---------- the pieces of a model ----------

/** Which piece each triangle belongs to. A piece hangs together by its corners, so a connector drawn as a part of its own is one. -> { of: Int32Array, count } */
export function piecesOf(P) {
  const n = P.length / 3, up = new Int32Array(n), first = new Map(), ids = new Map(), of = new Int32Array(n / 3);
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let i = 0; i < n; i++) {
    up[i] = i;
    const key = `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`, f = first.get(key);
    if (f === undefined) first.set(key, i); else up[i] = root(f);
  }
  for (let i = 0; i < n; i += 3) { const a = root(i); up[root(i + 1)] = a; up[root(i + 2)] = a; }
  for (let t = 0; t < of.length; t++) { const r = root(t * 3); if (!ids.has(r)) ids.set(r, ids.size); of[t] = ids.get(r); }
  return { of, count: ids.size };
}
/** The outer size of each piece, with the model where it is now (all its points). -> [{ lo, hi }] */
export function pieceBoxes(P, { of, count }) {
  const out = Array.from({ length: count }, () => ({ lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
  for (let i = 0; i < P.length; i++) { const b = out[of[Math.floor(i / 9)]], k = i % 3, v = P[i]; if (v < b.lo[k]) b.lo[k] = v; if (v > b.hi[k]) b.hi[k] = v; }
  return out;
}
/** How far out a box reaches on the side a connector looks to, and that value as a coordinate. */
const reach = (b, face) => (face === 'front' ? -b.lo[1] : face === 'back' ? b.hi[1] : b.hi[2]);
/** The two directions across a connector that looks to this side: along it, and up (or to the back, for one on top). */
const across = (face) => (face === 'top' ? [0, 1] : [0, 2]);

/** A click on a connector counts for its middle: the piece under the click that has about the size of such a connector. Without one the click stays where it is. */
export function snap(boxes, p, [w, , h]) {
  const [u, v] = across(p.face), at = [p.x, p.y, p.z], long = Math.max(w, h), short = Math.min(w, h), out = p.face === 'front' ? -p.y : p.face === 'back' ? p.y : p.z;
  let best = null;
  for (const b of boxes) {
    if ([u, v].some((k) => at[k] < b.lo[k] - 1 || at[k] > b.hi[k] + 1) || Math.abs(reach(b, p.face) - out) > 12) continue;
    const s = [b.hi[u] - b.lo[u], b.hi[v] - b.lo[v]], a = Math.max(...s), c = Math.min(...s);
    if (a < long * 0.6 || a > long * 1.3 || c < short * 0.5 || c > short * 1.7) continue;
    const off = Math.abs(a - long) + Math.abs(c - short);
    if (!best || off < best.off) best = { off, b };
  }
  if (!best) return p;
  const mid = [0, 1, 2].map((k) => (best.b.lo[k] + best.b.hi[k]) / 2), r = reach(best.b, p.face);
  mid[p.face === 'top' ? 2 : 1] = p.face === 'front' ? -r : r;
  return { x: mid[0], y: mid[1], z: mid[2], face: p.face };
}

/** All connectors like the one at `p`: pieces of the same size that stand out as far, in reading order. `p` has to come from snap(). -> [{ x, y, z, face }] */
export function alike(boxes, p) {
  const [u, v] = across(p.face), size = (b) => [0, 1, 2].map((k) => b.hi[k] - b.lo[k]), at = [p.x, p.y, p.z], mid = (b, k) => (b.lo[k] + b.hi[k]) / 2, side = p.face === 'top' ? 2 : 1;
  const out = p.face === 'front' ? -p.y : p.face === 'back' ? p.y : p.z, level = (b) => Math.abs(reach(b, p.face) - out) < 1;
  const one = boxes.find((b) => level(b) && [u, v].every((k) => Math.abs(mid(b, k) - at[k]) < 0.5));
  if (!one) return [];
  const all = boxes.filter((b) => level(b) && size(b).every((s, k) => Math.abs(s - size(one)[k]) < 0.5)).map((b) => { const q = [0, 1, 2].map((k) => mid(b, k)); q[side] = at[side]; return { x: q[0], y: q[1], z: q[2], face: p.face }; });
  const row = (q) => (p.face === 'top' ? q.y : q.z);
  all.sort((a, b) => row(b) - row(a));
  let n = 0, last = null;                 // the rows, from the back (or the top) on; in a row from left to right
  for (const q of all) { if (last !== null && last - row(q) > 4) n++; last = row(q); q.row = n; }
  return all.sort((a, b) => a.row - b.row || a.x - b.x).map(({ row: _, ...q }) => q);
}

/** Everything of a board but the two plugs at `plugs`, which go into the HIL device. A model that is one single piece is cut round the plugs. -> { lo, hi, size } */
export function besidePlugs(P, boxes, plugs) {
  const near = (x, z, p) => Math.abs(x - p.x) < 52 && Math.abs(z - p.z) < 12;
  const isPlug = (b) => plugs.some((p) => near(b.lo[0], b.lo[2], p) && near(b.hi[0], b.hi[2], p) && b.lo[1] > p.y - 35);
  const found = plugs.every((p) => boxes.some((b) => isPlug(b) && near((b.lo[0] + b.hi[0]) / 2, (b.lo[2] + b.hi[2]) / 2, p) && b.hi[1] > p.y - 1)), others = boxes.filter((b) => !isPlug(b));
  if (!found || !others.length) return boxOf(P, (x, y, z) => !plugs.some((p) => near(x, z, p) && y > p.y - 14));
  const lo = [0, 1, 2].map((k) => Math.min(...others.map((b) => b.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...others.map((b) => b.hi[k])));
  return { lo, hi, size: hi.map((v, k) => v - lo[k]) };
}

/**
 * The two connectors of an IO row, 129 mm apart, when the model has them on this side: [analog, digital], else null. The outermost pair counts.
 * On top they are the sockets for flat cables: some are shorter, and they stand near the back edge.
 */
export function findRow(boxes, face) {
  const [u, v] = across(face), like = boxes.filter((b) => { const a = b.hi[u] - b.lo[u], c = b.hi[v] - b.lo[v]; return a > (face === 'top' ? 60 : 80) && a < 106 && c > 6 && c < 20; });
  const mid = (b, k) => (b.lo[k] + b.hi[k]) / 2, far = Math.max(...boxes.map((b) => b.hi[1])), edge = Math.max(...boxes.map((b) => reach(b, face)));
  let best = null;
  for (const a of like) for (const d of like) {
    const apart = mid(d, u) - mid(a, u);
    if (apart < 122 || apart > 137 || Math.abs(mid(a, v) - mid(d, v)) > 2 || Math.abs(reach(a, face) - reach(d, face)) > 2) continue;
    if (face !== 'top' && edge - reach(a, face) > 1) continue;            // what plugs in is the outermost thing on that side
    if (face === 'top' && far - a.hi[1] > 30) continue;
    const cost = Math.abs(apart - APART) + (edge - reach(a, face)) + Math.abs(a.hi[u] - a.lo[u] - 94) * 0.2;
    if (!best || cost < best.cost) best = { cost, two: [a, d] };
  }
  return best && best.two.map((b) => { const p = [mid(b, 0), mid(b, 1), mid(b, 2)], r = reach(b, face); p[face === 'top' ? 2 : 1] = face === 'front' ? -r : r; return { x: p[0], y: p[1], z: p[2], face }; });
}
