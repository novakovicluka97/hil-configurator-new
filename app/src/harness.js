// A cable harness between two devices, as it is built in real life: every connector has a plug and a small cable of its own,
// the small cables come together in one thick sleeve, and at the other end they split again to their connectors.
// Used on the desk, between an interface board and the controller that stands beside the stack.
//
//   planHarness(a, b, o)  where everything runs (pure numbers; the space checks of the desk use it too)
//   drawHarness(plan)     the 3D shape
//
// How one end is laid out: the connectors all look the same way (up, or to the front). The sleeve starts beside them, on the side
// of the other device. The connector nearest to the sleeve bends off first and lowest; each one farther away passes over the
// plugs and cables of those before it. So no cable cuts through a plug or through another cable.
// Everything is in the desk's frame, in metres: x right, y up, z to the front.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { run } from './desklayout.js';
import { kindOf } from './deskports.js';          // which connector goes to which is decided there

const NICKEL = 0xc9ccd1, BLACK = 0x17191c, CABLE = 0x24272b, SLEEVE = 0x1b1d20, SHRINK = 0x3a3d42;
// `r`: the small cable. `plug`: how far the plug stands out of the connector, before the cable can bend.
const KINDS = { BNC: { r: 0.0015, plug: 0.03 }, 'Sub-D': { r: 0.0032, plug: 0.036 } };
const SHELL_W = { 9: 0.031, 15: 0.039, 25: 0.053, 37: 0.069, 50: 0.067 };       // width of a Sub-D hood by its number of pins
const LANE = 0.0125;            // cables whose connectors are closer than this, seen from the sleeve, run over one another
const OUT = 0.045;              // the sleeve starts this far beside the last connector
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const pins = (type) => +(/(\d+)/.exec(type)?.[1] ?? 9);

/** One end: where each small cable runs, and where the sleeve starts. `sx`: the other device is to the right (1) or to the left (-1). */
export function planEnd(ports, sx) {
  const up = ports[0].d.y > 0.7, a = up ? 'y' : 'z', lane = up ? 'z' : 'y';       // a: the way the connectors look
  const edge = Math.max(...ports.map((p) => p.p.x * sx));                        // the last connector on the sleeve's side
  const items = ports.map((p, i) => ({ i, p, k: KINDS[kindOf(p.type)], far: edge - p.p.x * sx })).sort((x, y) => x.far - y.far);
  for (const [n, it] of items.entries()) {
    const top = it.p.p[a] + it.k.plug;
    it.level = top + 0.005 + it.k.r;
    for (const o of items.slice(0, n)) {
      if (Math.abs(o.p.p[lane] - it.p.p[lane]) > LANE + (o.k.r + it.k.r)) continue;
      it.level = Math.max(it.level, o.level + o.k.r + it.k.r + 0.0003, o.far < it.far - 0.004 ? o.p.p[a] + o.k.plug + it.k.r + 0.002 : 0);
    }
  }
  const mean = (f) => items.reduce((s, it) => s + f(it), 0) / items.length;
  const R = 1.08 * Math.sqrt(items.reduce((s, it) => s + it.k.r ** 2, 0) / 0.8) + 0.0012;           // all of them side by side, and the sleeve around them
  const mouth = V((edge + OUT) * sx, 0, 0);
  mouth[a] = mean((it) => it.level); mouth[lane] = mean((it) => it.p.p[lane]);
  const t = V(sx, 0, 0);
  const cables = items.map((it, n) => {
    const d = it.p.d, p = it.p.p, along = (v) => { const q = p.clone(); q[a] = v; return q; };
    const end = along(it.level); end.x = edge * sx + sx * 0.004;
    if (it.far < 0.006) end.x = p.x + sx * 0.012;
    const bend = along(it.level); bend.x += sx * Math.min(0.012, Math.max(0.006, it.far * 0.4));
    // its place inside the sleeve: a sunflower pattern fills the round evenly
    const q = R * 0.72 * Math.sqrt((n + 0.5) / items.length), w = n * 2.39996, inside = mouth.clone().add(V(0, Math.sin(w) * q, Math.cos(w) * q));
    const pts = [p.clone().addScaledVector(d, it.k.plug - 0.004), along(p[a] + it.k.plug + 0.002), bend];
    if (it.far > 0.03) pts.push(end);
    pts.push(inside.clone().addScaledVector(t, -0.012), inside.clone().addScaledVector(t, 0.014));
    return { r: it.k.r, type: it.p.type, at: p, d, pts };
  });
  return { mouth, t, R, cables };
}

/**
 * `a`, `b`: the two ends, lists of { p: position, d: direction it looks, type }, in pairs: a[i] is joined to b[i].
 * `floor`: the desk top. `aisle`: how far from the middle (x = 0) the column of units begins: the sleeve gets to its depth and its
 * height before that, so it never runs over another unit (desklayout.js). `beside`: how far the devices reach to the side: a sleeve
 * that goes back does so only past their handles. -> { a, b, R, trunk: [points], lines: [{ r, pts }] }
 */
export function planHarness(a, b, { floor = 0, aisle = Infinity, beside = 0 } = {}) {
  const mid = (l) => l.reduce((s, q) => s + q.p.x, 0) / l.length, sx = Math.sign(mid(b) - mid(a)) || 1;
  const A = planEnd(a, sx), B = planEnd(b, -sx), R = A.R, p = A.mouth, q = B.mouth;
  // along the aisle, counted away from the middle
  const start = p.x * sx;
  let from = q.z < p.z ? Math.max(start, beside + R + 0.004) : start, to = Math.min(q.x * sx, aisle - R);
  if (to < from + 0.04) to = Math.max(from + 0.04, q.x * sx);
  const span = to - from, trunk = [], N = 40;
  for (let i = 0, n = Math.ceil((from - start) / 0.03); i < n; i++) trunk.push(V((start + ((from - start) * i) / n) * sx, p.y, p.z));
  for (let i = 0; i <= N; i++) {
    // it hangs a little, as a heavy cable does, and it never dips into the desk
    const k = i / N, s = run(k), sag = Math.sin(k * Math.PI) ** 2 * Math.min(0.02, span * 0.06);
    trunk.push(V((from + span * k) * sx, Math.max(floor + R, p.y + (q.y - p.y) * s - sag), p.z + (q.z - p.z) * s));
  }
  for (let left = q.x * sx - to, i = 1, n = Math.ceil(left / 0.03); left > 0.004 && i <= n; i++) trunk.push(V((to + (left * i) / n) * sx, Math.max(floor + R, q.y), q.z));
  return { a: A, b: B, R, trunk, lines: [{ r: R, pts: trunk }, ...[...A.cables, ...B.cables].map((c) => ({ r: c.r, pts: c.pts }))] };
}

function painted(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
const tube = (pts, r, seg, sides) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), seg, r, sides, false);
/** A round piece (r0 at the bottom, r1 at the top) from `z0` to `z1` along `d`, starting at `p`. */
function ring(p, d, z0, z1, r0, r1, sides = 12) {
  const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, sides);
  g.translate(0, (z0 + z1) / 2, 0);
  return g.applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d), V(1, 1, 1)));
}
/** A block w (along x) by h, from `z0` to `z1` along `d`. */
function block(p, d, z0, z1, w, h) {
  const g = new THREE.BoxGeometry(w, z1 - z0, h);
  g.translate(0, (z0 + z1) / 2, 0);
  return g.applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d), V(1, 1, 1)));
}

/** -> a group with two meshes: everything black, and the metal of the plugs. Its materials are its own: dispose() frees it all. */
export function drawHarness(plan) {
  const soft = [], metal = [];
  soft.push(painted(tube(plan.trunk, plan.R, 72, 14), SLEEVE));
  for (const e of [plan.a, plan.b]) {
    // the shrink sleeve that holds the split together
    soft.push(painted(ring(e.mouth, e.t, -0.009, 0.026, plan.R * 0.99, plan.R + 0.0016, 18), SHRINK));
    for (const c of e.cables) {
      soft.push(painted(tube(c.pts, c.r, 26, 6), CABLE));
      if (c.type === 'BNC') {
        metal.push(ring(c.at, c.d, -0.009, 0.007, 0.0068, 0.0068, 14), ring(c.at, c.d, 0.007, 0.015, 0.0046, 0.0042, 12));
        soft.push(painted(ring(c.at, c.d, 0.015, 0.03, 0.0036, 0.0021, 10), BLACK));
      } else {
        const w = SHELL_W[pins(c.type)] ?? 0.05;
        metal.push(block(c.at, c.d, -0.002, 0.004, w, 0.0125));
        soft.push(painted(block(c.at, c.d, 0.004, 0.026, w - 0.004, 0.0145), BLACK), painted(ring(c.at, c.d, 0.026, 0.036, 0.0052, 0.0038, 10), BLACK));
      }
    }
  }
  const group = new THREE.Group();
  group.name = 'Harness';
  const add = (parts, material) => {
    if (!parts.length) return;
    group.add(new THREE.Mesh(mergeGeometries(parts), material));
    for (const g of parts) g.dispose();
  };
  add(soft, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.02 }));
  add(metal, new THREE.MeshStandardMaterial({ color: NICKEL, roughness: 0.32, metalness: 0.75 }));
  group.userData.dispose = () => { group.removeFromParent(); for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); } };
  return group;
}
