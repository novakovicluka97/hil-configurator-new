// The size of the rack, the desk or the HIL Connect drawn in the 3D view: width and depth on the floor, height up the front right edge.
// With doors open, a dashed line on the floor shows the space they need too.
// Numbers come from the rack's description (outer_mm, footprint_mm) and from the doors themselves.
// glTF frame, metres: x right, y up, z toward the front.
import * as THREE from 'three';
import { FONT } from './textures.js';
import { sizeText } from './units.js';

const OFF = 0.16;              // dimension line, distance from the rack
const GAP = 0.02;              // gap between the rack and an extension line
const OVER = 0.035;            // extension line past the dimension line
const AL = 0.05, AW = 0.014;   // arrowhead length and half width
const FLOOR = 0.004;           // lines on the floor sit just above it
const LABEL_H = 0.082;         // label height

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A text that always faces the viewer, on a plate in the colour of the background. */
function label(text) {
  const c = document.createElement('canvas'), h = 112, px = 72, ctx = c.getContext('2d'), font = `700 ${px}px ${FONT}`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width + 44);
  c.width = w; c.height = h;                   // a new size also resets the font: measure first
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  s.scale.set(LABEL_H * c.width / h, LABEL_H, 1);
  s.renderOrder = 4;
  s.userData.text = text;
  s.userData.draw = (ink, plate) => {
    ctx.fillStyle = plate; ctx.fillRect(0, 0, c.width, h);
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = ink; ctx.fillText(text, c.width / 2, h / 2 + 4);
    tex.needsUpdate = true;
  };
  return s;
}

/**
 * -> { group, texts(), setOpen(box), setTheme(t), dispose() }
 * k: how large lines, arrows and texts are, 1 for a rack. behind: the width and height stand at the back, for something that is looked at from behind.
 * apart: the height stands on the other side than the depth. On something low the two texts would cover each other.
 * setOpen: the space the open doors move through (THREE.Box3), or null when all are closed.
 */
export function buildDimensions(desc, theme, { k = 1, behind = false, apart = false } = {}) {
  const o = desc.outer_mm, M = 1000 * k, W = o.width / M, H = o.height / M, D = o.depth / M;      // drawn at the size of a rack, then the whole group is scaled by k
  const x0 = -W / 2, x1 = W / 2, zf = (behind ? desc.footprint_mm.y[1] : -desc.footprint_mm.y[0]) / M, zb = zf - D;      // front and back faces
  const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1), seg = [], tri = [];
  // one dimension: a line from a to b with an arrowhead at both ends, spread along `side`
  const dim = (a, b, side) => {
    seg.push(a, b);
    const d = b.clone().sub(a).normalize();
    for (const [tip, dir] of [[a, d.clone().negate()], [b, d]]) {
      const base = tip.clone().addScaledVector(dir, -AL);
      tri.push(tip, base.clone().addScaledVector(side, AW), base.clone().addScaledVector(side, -AW));
    }
  };
  const zw = zf + OFF, xd = x1 + OFF, side = apart ? -1 : 1, xh = side * (x1 + OFF);
  seg.push(V(x0, FLOOR, zf + GAP), V(x0, FLOOR, zw + OVER), V(x1, FLOOR, zf + GAP), V(x1, FLOOR, zw + OVER));
  dim(V(x0, FLOOR, zw), V(x1, FLOOR, zw), Z);
  seg.push(V(x1 + GAP, FLOOR, zf), V(xd + OVER, FLOOR, zf), V(x1 + GAP, FLOOR, zb), V(xd + OVER, FLOOR, zb));
  dim(V(xd, FLOOR, zb), V(xd, FLOOR, zf), X);
  seg.push(V(side * (x1 + GAP), H, zf), V(xh + side * OVER, H, zf));      // at the floor it shares the depth's extension line
  if (apart) seg.push(V(side * (x1 + GAP), FLOOR, zf), V(xh + side * OVER, FLOOR, zf));
  dim(V(xh, FLOOR, zf), V(xh, H, zf), X);

  const group = new THREE.Group();
  group.name = 'Dimensions';
  group.scale.set(k, k, behind ? -k : k);
  const lineMat = new THREE.LineBasicMaterial({ toneMapped: false }), headMat = new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide });
  const dashMat = new THREE.LineDashedMaterial({ toneMapped: false, dashSize: 0.045, gapSize: 0.03 });
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), lineMat);
  const heads = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(tri), headMat);
  const labels = [
    [label(`Width ${sizeText(o.width)}`), V(0, LABEL_H * 0.7, zw + 0.02)],
    [label(`Depth ${sizeText(o.depth)}`), V(xd, LABEL_H * 0.7, (zf + zb) / 2)],
    [label(`Height ${sizeText(o.height)}`), V(xh, H / 2, zf)],            // beside its line, reading upward
  ];
  const tall = labels[2][0];
  tall.material.rotation = Math.PI / 2;
  const gap = apart ? 0.5 : 0.2;               // seen from above, the line of something low leans: its text needs more room
  // beside the line and never on it: on the side that faces away from the rack, from wherever the visitor looks
  tall.onBeforeRender = (renderer, scene, camera) => { const right = camera.matrixWorld.elements; tall.center.y = side * right[0] + (behind ? -right[2] : right[2]) >= 0 ? 1 + gap : -gap; };
  // the depth label moves outward too, seen from the front or the back: the height line stands at the end of its line
  const deep = labels[1][0];
  deep.onBeforeRender = (renderer, scene, camera) => { deep.center.x = 0.5 - 0.65 * THREE.MathUtils.clamp(camera.matrixWorld.elements[0] * 1.5, -1, 1); };
  for (const [s, p] of labels) s.position.copy(p);
  const open = new THREE.Group();
  group.add(lines, heads, ...labels.map(([s]) => s), open);

  let ink = '#414042', plate = '#e6e7e8';
  const clear = () => { for (const c of open.children.splice(0)) { c.geometry?.dispose(); if (c.isSprite) { c.material.map.dispose(); c.material.dispose(); } } };
  const api = {
    group,
    texts: () => group.children.concat(open.children).filter((c) => c.isSprite).map((c) => c.userData.text),
    setOpen(box) {
      clear();
      if (!box) return;
      const L = Math.min(x0, box.min.x), R = Math.max(x1, box.max.x), F = Math.max(zf, box.max.z), B = Math.min(zb, box.min.z);
      const c = [V(L, FLOOR, F), V(R, FLOOR, F), V(R, FLOOR, B), V(L, FLOOR, B)];
      const dash = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(c.flatMap((p, i) => [p, c[(i + 1) % 4]])), dashMat);
      dash.computeLineDistances();
      const s = label(`Floor space with doors open: ${sizeText((R - L) * 1000, (F - B) * 1000)}`);
      s.position.set((L + R) / 2, LABEL_H * 0.7, Math.max(F, zw + 0.16));      // clear of the width label when nothing opens to the front
      s.userData.draw(ink, plate);
      open.add(dash, s);
    },
    setTheme(t) {
      ink = t.label; plate = t.bg;
      for (const m of [lineMat, headMat, dashMat]) m.color.set(ink);
      for (const s of group.children.concat(open.children)) if (s.isSprite) s.userData.draw(ink, plate);
    },
    dispose() {
      clear();
      group.removeFromParent();
      for (const x of [lines.geometry, heads.geometry, lineMat, headMat, dashMat]) x.dispose();
      for (const [s] of labels) { s.material.map.dispose(); s.material.dispose(); }
    },
  };
  api.setTheme(theme);
  return api;
}
