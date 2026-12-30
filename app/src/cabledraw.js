// Cables -> three.js. IO cables are flat grey ribbons with one red wire at the
// edge; paralleling and network cables are thin round tubes. Each cable is
// its own mesh (a sample rack has about twenty), so one can be picked and
// highlighted. Routes come from cables.js in rack millimetres.
// Connectors: the ribbon's plug is a 3D model, drawn once for all ribbons (an instance per end). The heads of the round
// cables are a few boxes that become part of the cable's own mesh, so they cost no extra drawing step.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHADE } from './look.js';

const toV = ([x, y, z]) => new THREE.Vector3(x / 1000, z / 1000, -y / 1000);
const toDir = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const GREY = new THREE.Color(0xa9adb2), RED = new THREE.Color(0xc0262d);
const AS_IS = new THREE.Color(1, 1, 1), SHADED = new THREE.Color(SHADE, SHADE, SHADE);
const STRIPE = 0.035;                        // share of the width that is red: one wire of 64, drawn twice as wide so it still shows from afar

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

// Connector heads, in mm: x across, y up, z along the cable into the port (0 = the route's end, 4 mm out from the port's face).
const PLUG = 0xd7dde3, BOOT = 0xd9a400, SHELL = 0xb9bec4, BLACK = 0x15171a, TAB = 0x1f3f7a;
const HEADS = {
  // network: RJ45 plug with its latch, and the boot behind it
  pc: [{ w: 11.7, h: 13.5, z0: -12, z1: 7, c: PLUG }, { w: 5.5, h: 2, z0: -9, z1: 3, y: 7.4, c: PLUG }, { w: 10.5, h: 11.5, z0: -27, z1: -12, c: BOOT }, { w: 7.5, h: 7.5, z0: -35, z1: -27, c: BOOT }],
  // paralleling: QSFP or SFP head, metal shell, black boot, pull tab
  par: [{ w: 18.4, h: 8.6, z0: -30, z1: 8, c: SHELL }, { w: 15, h: 7.4, z0: -46, z1: -30, c: BLACK }, { w: 8.5, h: 8.5, z0: -56, z1: -46, c: BLACK }, { w: 6, h: 1.2, z0: -64, z1: -26, y: 4.9, c: TAB }],
};

function painted(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** A round cable with a connector at both ends, as one geometry; every corner carries its colour. `cut`: it has only the first connector. */
function withHeads(tube, c, hex, cut) {
  const P = (cut ? c.cut : c.route).map((r) => toV(r.p)), parts = [painted(tube, hex)];
  for (const [end, prev] of [[P[0], P[1]], ...(cut ? [] : [[P[P.length - 1], P[P.length - 2]]])]) {
    const d = end.clone().sub(prev).normalize(), up = Math.abs(d.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, d).normalize();
    const at = new THREE.Matrix4().makeBasis(right, up.crossVectors(d, right).normalize(), d).setPosition(end);
    for (const s of HEADS[c.type]) {
      const b = new THREE.BoxGeometry(s.w / 1000, s.h / 1000, (s.z1 - s.z0) / 1000);
      b.translate(0, (s.y ?? 0) / 1000, (s.z0 + s.z1) / 2000);
      parts.push(painted(b.applyMatrix4(at), s.c));
    }
  }
  const g = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return g;
}

/**
 * The plugs of the ribbon cables: one instanced mesh per piece of the plug model. The model's mating face is at 0 and it points
 * to the front; it goes 6 mm over the connector. face 'top': the connector looks up, and the plug comes from above. `parts`: from the model (library.js drawParts).
 */
function drawPlugs(parts, cables) {
  const ends = cables.flatMap((c, i) => (c.type === 'io' ? (c.plugs ?? []).map((p) => ({ ...p, cable: i })) : []));
  if (!parts || !ends.length) return [];
  const m = new THREE.Matrix4(), turned = new THREE.Matrix4().makeRotationY(Math.PI), down = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  return parts.map((part) => {
    const im = new THREE.InstancedMesh(part.geometry, part.material, ends.length);
    ends.forEach((e, i) => {
      const rear = e.face === 'rear', top = e.face === 'top', at = toV([e.p[0], e.p[1] + (rear ? -6 : top ? 0 : 6), e.p[2] - (top ? 6 : 0)]);
      m.makeTranslation(at.x, at.y, at.z);
      im.setMatrixAt(i, rear ? m.multiply(turned) : top ? m.multiply(down) : m);
      im.setColorAt(i, AS_IS);          // from the start, so the first selection does not rebuild the drawing program
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.name = 'IO cable plugs';
    im.userData.cables = ends.map((e) => e.cable);
    return im;
  });
}

/**
 * `plug`: the pieces of the ribbon's plug model, or null for bare ribbons.
 * -> { group, meshes: [mesh per cable], setVisible({io, par, pc}, desk), highlight(selected, accent, lit), dispose() }
 * Each mesh has userData.cable = its index in `cables`. A cable that leaves the rack (`cut`, cables.js) has two shapes: to the desk,
 * and the short one for when the desk is hidden. userData.cut says which one the mesh has now.
 */
export function drawCables(cables, plug = null) {
  const group = new THREE.Group();
  group.name = 'Cables';
  const mats = {
    io: new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, metalness: 0 }),
    par: new THREE.MeshStandardMaterial({ color: 0xdfe1e4, roughness: 0.45, metalness: 0.05 }),
    pc: new THREE.MeshStandardMaterial({ color: 0xf5c400, roughness: 0.5, metalness: 0.05 }),      // network cables: yellow, so they stand out from the white, gray and red ones
    usb: new THREE.MeshStandardMaterial({ color: 0x2c3e57, roughness: 0.5, metalness: 0.05 }),
    headed: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 }),     // round cables with their connectors
  };
  const hot = {}, shaded = {};             // the same materials for a selected cable and for one that steps back, made when first needed
  const isHeaded = (c) => c.heads && HEADS[c.type];
  const shapeOf = (c, cut = false) => {
    const bare = c.type === 'io' ? ribbonGeometry(c.route, c.width, c.floor ?? null) : tubeGeometry(cut ? c.cut : c.route, c.radius, c.floor ?? null);
    return isHeaded(c) ? withHeads(bare, c, mats[c.type].color.getHex(), cut) : bare;
  };
  const shapes = cables.map((c) => ({ full: c.cut ? null : shapeOf(c), cut: c.cut ? shapeOf(c, true) : null }));   // the long shape is made when the desk is first shown
  const meshes = cables.map((c, i) => {
    const look = isHeaded(c) ? 'headed' : c.type;
    const m = new THREE.Mesh(shapes[i].cut ?? shapes[i].full, mats[look]);
    m.userData.cut = !!c.cut;
    m.userData.look = look;
    m.name = c.id;
    m.userData.cable = i;
    m.userData.type = c.type;
    if (c.type === 'io') m.userData.throwsOnly = true;   // a thin curved band shadowing itself shows as stripes: it throws a shadow, it catches none
    group.add(m);
    return m;
  });
  const plugs = drawPlugs(plug, cables);
  if (plugs.length) group.add(...plugs);
  const shown = { io: true, par: true, pc: true, usb: true };
  return {
    group, meshes,
    /** `desk`: is the desk in the picture? Without it a cable that leaves the rack is cut short, or not there at all. */
    setVisible(v, desk = true) {
      Object.assign(shown, v);
      meshes.forEach((m, i) => {
        const c = cables[i], s = shapes[i];
        m.visible = shown[c.type] && (desk || c.cut !== null);
        if (c.cut) { m.userData.cut = !desk; m.geometry = desk ? s.full ??= shapeOf(c) : s.cut; }
      });
      for (const m of plugs) m.visible = shown.io;
    },
    /** `selected`: Set of the cables the visitor picked, in the accent colour. `lit`: Set of the cables that keep their own colour while all others step back into the shade; null: no shade. */
    highlight(selected, accent, lit = null) {
      const dark = (i) => !!lit && !lit.has(i) && !selected.has(i);
      for (const m of meshes) {
        const t = m.userData.look, i = m.userData.cable;
        if (selected.has(i)) {
          hot[t] ??= mats[t].clone();
          hot[t].emissive.set(accent); hot[t].emissiveIntensity = 0.55;
          m.material = hot[t];
        } else if (dark(i)) {
          if (!shaded[t]) { shaded[t] = mats[t].clone(); shaded[t].color.multiplyScalar(SHADE); }
          m.material = shaded[t];
        } else m.material = mats[t];
      }
      for (const im of plugs) {
        im.userData.cables.forEach((c, i) => im.setColorAt(i, dark(c) ? SHADED : AS_IS));
        im.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      for (const s of shapes) { s.full?.dispose(); s.cut?.dispose(); }
      for (const m of plugs) m.dispose();                  // geometry and material belong to the plug model
      for (const x of [...Object.values(mats), ...Object.values(hot), ...Object.values(shaded)]) x.dispose();
      group.removeFromParent();
    },
  };
}
