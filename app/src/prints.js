// What is printed on a rack, when its model is drawn at another size (library.js, `resize`). Stretching would squash it.
//   - the pictures on the side panels: the small logo keeps its size. The big elephant keeps its proportions; where it is too tall, first the
//     empty strip over its head goes, then its feet. A rack too low for both has only the elephant.
//   - repeating patterns, such as the holes in the rails: they keep their step, so there are just fewer or more of them.
// `before`: the pieces as they are in the model, `after`: the same ones, already moved. Metres, y up, z toward the front.
import * as THREE from 'three';

const GAP = 0.06;            // between the elephant and the logo above it
const EDGE = 0.03;           // between the elephant and the upper edge of the panel
const LOW = 0.9;             // an elephant lower than this part of its width can't be recognised

const boxOf = (m) => { const b = new THREE.Box3(), v = new THREE.Vector3(), P = m.geometry.attributes.position; for (let i = 0; i < P.count; i++) b.expandByPoint(v.fromBufferAttribute(P, i).applyMatrix4(m.matrix)); return b; };
/** The corners of a flat picture as they were, 0 to 1 between its edges, with their place in the image. */
function corners(m) {
  const b = boxOf(m), P = m.geometry.attributes.position, U = m.geometry.attributes.uv, v = new THREE.Vector3(), h = b.max.y - b.min.y;
  return { box: b, w: b.max.z - b.min.z, h, at: Array.from({ length: P.count }, (_, i) => { v.fromBufferAttribute(P, i).applyMatrix4(m.matrix); return { up: (v.y - b.min.y) / h, u: U.getX(i), v: U.getY(i) }; }) };
}

/** The pictures on the side panels. -> the pieces, without a logo that has no room. */
export function keepPrints(before, after, f, desc) {
  const gone = new Set();
  after.forEach((art, i) => {
    if (!/_sideart$/.test(art.name)) return;
    const j = after.findIndex((m) => m.group === art.group && /_sidelogo$/.test(m.name)), panel = desc?.markings?.find((m) => m.node === art.group);
    const was = corners(before[i]), now = boxOf(art), wide = now.max.z - now.min.z, floor = now.min.y;
    const top = Math.min(...was.at.map((c) => c.v)), low = Math.max(...was.at.map((c) => c.v));
    const full = (was.h / (low - top)) * (1 - top) * (wide / was.w);                    // the height of the whole picture at this width
    let high = full;
    if (j >= 0) {
      const logo = corners(before[j]), P = after[j].geometry.attributes.position, mid = boxOf(after[j]).getCenter(new THREE.Vector3()), size = logo.box.getSize(new THREE.Vector3()), old = logo.box.getCenter(new THREE.Vector3());
      high = Math.min(full, mid.y - size.y / 2 - GAP - floor);
      if (high < LOW * wide) { gone.add(j); high = full; }
      else {
        const v = new THREE.Vector3(), Q = before[j].geometry.attributes.position;
        for (let k = 0; k < P.count; k++) { v.fromBufferAttribute(Q, k).applyMatrix4(before[j].matrix); P.setY(k, mid.y + v.y - old.y); P.setZ(k, mid.z + v.z - old.z); }
      }
    }
    if (panel?.rect_mm?.z) high = Math.min(high, f.z(panel.rect_mm.z[1]) / 1000 - EDGE - floor);
    // the empty strip at the top of the picture: a tenth of the narrow one, little of the wide one (racks 80 cm deep)
    const from = Math.max(top, Math.min(full / wide > 2 ? 0.1 : 0.03, 1 - (high / full) * (1 - top)));
    const P = art.geometry.attributes.position, U = new Float32Array(was.at.length * 2);
    was.at.forEach((c, k) => { P.setY(k, floor + c.up * high); U.set([c.u, (high < full ? from : top) + (1 - c.up) * (high / full) * (1 - top)], k * 2); });
    art.geometry.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  });
  return after.filter((_, i) => !gone.has(i));
}

/** Patterns that repeat along an upright or a beam: the picture moves on by as much as the point did, at its old step. */
export function keepPatterns(before, after) {
  before.forEach((m, i) => {
    const U = m.geometry.attributes.uv, P = m.geometry.attributes.position, Q = after[i].geometry.attributes.position;
    if (!m.material.map || !U) return;
    const old = Array.from({ length: P.count }, (_, k) => new THREE.Vector3().fromBufferAttribute(P, k).applyMatrix4(m.matrix)), uv = Array.from({ length: P.count }, (_, k) => [U.getX(k), U.getY(k)]);
    let changed = false;
    for (const c of [0, 1]) {
      const vals = uv.map((t) => t[c]);
      if (Math.max(...vals) - Math.min(...vals) < 2) continue;                          // one picture, not a pattern
      for (const axis of ['x', 'y', 'z']) {
        // straight line through all corners: value = a + step * place
        const xs = old.map((p) => p[axis]), mx = xs.reduce((s, x) => s + x, 0) / xs.length, mv = vals.reduce((s, x) => s + x, 0) / xs.length;
        const xx = xs.reduce((s, x) => s + (x - mx) ** 2, 0), step = xx ? xs.reduce((s, x, k) => s + (x - mx) * (vals[k] - mv), 0) / xx : 0;
        if (!step || xs.some((x, k) => Math.abs(mv + step * (x - mx) - vals[k]) > 0.2)) continue;
        uv.forEach((t, k) => { t[c] += step * (Q[`get${axis.toUpperCase()}`](k) - xs[k]); });
        changed = true;
        break;
      }
    }
    if (changed) after[i].geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(uv.flat()), 2));
  });
}
