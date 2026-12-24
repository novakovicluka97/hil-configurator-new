// Cables -> three.js. IO cables are flat grey ribbons (61 mm) with a red edge
// stripe; paralleling and network cables are thin round tubes. Each cable is
// its own mesh (a sample rack has about twenty), so one can be picked and
// highlighted. Routes come from cables.js in rack millimetres.
import * as THREE from 'three';

const toV = ([x, y, z]) => new THREE.Vector3(x / 1000, z / 1000, -y / 1000);
const toDir = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const GREY = new THREE.Color(0x9ba1a8), RED = new THREE.Color(0xc0262d);
const STRIPE = 0.07;                         // share of the width that is red

function curveOf(route) {
  return new THREE.CatmullRomCurve3(route.map(r => toV(r.p)), false, 'centripetal');
}

/** Flat ribbon along the route; its width follows the waypoints' w vectors. */
/** floorM: lowest height (glTF metres) any part of the ribbon may reach, e.g. just above a desk top. */
function ribbonGeometry(route, widthMm, floorM = null) {
  const curve = curveOf(route), n = route.length;
  const L = curve.getLength(), steps = Math.max(24, Math.ceil(L / 0.008));
  const half = widthMm / 2000, cols = [-1, -1 + 2 * STRIPE, -1 + 2 * STRIPE, 1];
  const pos = [], col = [], idx = [];
  const w = new THREE.Vector3(), t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let s = 0; s <= steps; s++) {
    const u = s / steps, p = curve.getPoint(u);
    curve.getTangent(u, t);
    const f = u * (n - 1), i = Math.min(n - 2, Math.floor(f)), k = f - i;
    a.copy(toDir(route[i].w)); b.copy(toDir(route[i + 1].w));
    if (a.dot(b) < 0) b.negate();
    w.copy(a).lerp(b, k);
    w.addScaledVector(t, -w.dot(t)).normalize();             // across the ribbon, square to the run
    if (floorM != null) p.y = Math.max(p.y, floorM + Math.abs(w.y) * half);   // neither edge below the floor
    for (let c = 0; c < 4; c++) {
      const q = p.clone().addScaledVector(w, cols[c] * half);
      pos.push(q.x, q.y, q.z);
      const color = c < 2 ? RED : GREY;
      col.push(color.r, color.g, color.b);
    }
    if (s) {
      const o = (s - 1) * 4;
      for (const [c0, c1] of [[0, 1], [2, 3]]) idx.push(o + c0, o + c1, o + 4 + c0, o + c1, o + 4 + c1, o + 4 + c0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tubeGeometry(route, radiusMm, floorM = null) {
  let curve = curveOf(route);
  if (floorM != null) {
    // resample and keep the whole tube above the floor (a smoothed curve can dip between points lying on it)
    const r = radiusMm / 1000, pts = curve.getSpacedPoints(Math.max(32, Math.ceil(curve.getLength() / 0.006)));
    for (const p of pts) p.y = Math.max(p.y, floorM + r);
    curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  }
  return new THREE.TubeGeometry(curve, Math.max(32, Math.ceil(curve.getLength() / 0.01)), radiusMm / 1000, 8, false);
}

/**
 * -> { group, meshes: [mesh per cable], setVisible({io, par, pc}), highlight(set of cable indexes), dispose() }
 * Each mesh has userData.cable = its index in `cables`.
 */
export function drawCables(cables) {
  const group = new THREE.Group();
  group.name = 'Cables';
  const mats = {
    io: new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, metalness: 0 }),
    par: new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.45, metalness: 0.05 }),
    pc: new THREE.MeshStandardMaterial({ color: 0x2c3e57, roughness: 0.5, metalness: 0.05 }),
  };
  const hot = {};
  const meshes = cables.map((c, i) => {
    const g = c.type === 'io' ? ribbonGeometry(c.route, c.width, c.floor ?? null) : tubeGeometry(c.route, c.radius, c.floor ?? null);
    const m = new THREE.Mesh(g, mats[c.type]);
    m.name = c.id;
    m.userData.cable = i;
    m.userData.type = c.type;
    if (c.type === 'io') m.userData.throwsOnly = true;   // a thin curved band shadowing itself shows as stripes: it throws a shadow, it catches none
    group.add(m);
    return m;
  });
  const shown = { io: true, par: true, pc: true };
  return {
    group, meshes,
    setVisible(v) { Object.assign(shown, v); for (const m of meshes) m.visible = shown[m.userData.type]; },
    /** Lift the chosen cables with the accent colour. */
    highlight(set, accent) {
      for (const m of meshes) {
        const t = m.userData.type, on = set.has(m.userData.cable);
        if (on && !hot[t]) { hot[t] = mats[t].clone(); }
        if (on) { hot[t].emissive.set(accent); hot[t].emissiveIntensity = 0.55; }
        m.material = on ? hot[t] : mats[t];
      }
    },
    dispose() {
      for (const m of meshes) m.geometry.dispose();
      for (const x of [...Object.values(mats), ...Object.values(hot)]) x.dispose();
      group.removeFromParent();
    },
  };
}
