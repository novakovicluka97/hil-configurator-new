// Joins the many small pieces of a model into a few.
//
// A model comes from CAD as dozens of small meshes (a HIL device: about 70), but they share only a handful of
// looks. Every mesh costs the processor a fixed amount per picture, however small it is. So pieces that look
// the same are joined into one mesh when the model is loaded:
//   - plain-coloured pieces with the same shine go into one mesh; each keeps its colour, stored per corner
//   - pieces with a picture on them (front panel print) or see-through pieces stay one mesh per material
// What must stay separate stays separate: the model's top-level parts ("groups": Body, Feet, Door, ...) can be
// hidden or turned one by one, so pieces are only joined inside a group. The rack view, where whole groups are
// either shown or not, joins across groups as well (drawParts).
import * as THREE from 'three';

/** One shared material per look, for every plain-coloured piece of every model. */
const plain = new Map();

function isPlain(m) {
  return m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !m.map && !m.normalMap && !m.roughnessMap && !m.metalnessMap && !m.aoMap
    && !m.emissiveMap && !m.alphaMap && !m.transparent && m.opacity === 1 && !m.alphaTest && !m.vertexColors
    && m.emissive.r + m.emissive.g + m.emissive.b === 0;
}

/** -> { key, material, tint }: the mesh this piece joins, and the colour to store in its corners (null: none). */
function lookOf(m) {
  if (!isPlain(m)) return { key: 'own:' + m.uuid, material: m, tint: null };
  const key = `plain:${m.roughness}:${m.metalness}:${m.side}:${m.flatShading ? 1 : 0}:${m.envMapIntensity}`;
  if (!plain.has(key)) {
    const shared = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: m.roughness, metalness: m.metalness,
      side: m.side, flatShading: m.flatShading, envMap: m.envMap, envMapIntensity: m.envMapIntensity });
    shared.name = key;
    plain.set(key, shared);
  }
  return { key, material: plain.get(key), tint: m.color };
}

/** The numbers of a geometry's attribute, one after the other, as plain floats. Its own array when it already is that. */
function floats(a, size) {
  if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute && a.itemSize === size) return a.array;
  const out = new Float32Array(a.count * size);
  for (let i = 0, k = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[k++] = a.getComponent(i, c);
  return out;
}

/**
 * Collects pieces into one geometry, each moved into place by its matrix. The first picture waits for this, so the
 * sizes are added up first and the numbers go straight into arrays of that size.
 */
class Joined {
  constructor(material, tinted) {
    this.material = material; this.tinted = tinted;
    this.pieces = []; this.names = []; this.count = 0; this.corners = 0; this.hasUv = true;
  }

  add(geometry, matrix, tint, name) {
    let g = geometry;
    if (!g.attributes.normal) { g = g.clone(); g.computeVertexNormals(); }
    const n = g.attributes.position.count, corners = g.index ? g.index.count : n;
    if (!g.attributes.uv) this.hasUv = false;
    this.pieces.push({ g, matrix, tint, n, corners: corners - corners % 3 });
    this.count += n;
    this.corners += corners - corners % 3;
    this.names.push(name);
  }

  geometry() {
    const pos = new Float32Array(this.count * 3), nor = new Float32Array(this.count * 3), idx = new (this.count > 65535 ? Uint32Array : Uint16Array)(this.corners);
    const uv = this.hasUv && this.material.map ? new Float32Array(this.count * 2) : null, col = this.tinted ? new Float32Array(this.count * 3) : null;
    const normalMatrix = new THREE.Matrix3();
    let base = 0, at = 0;
    for (const { g, matrix, tint, n, corners } of this.pieces) {
      const P = floats(g.attributes.position, 3), N = floats(g.attributes.normal, 3), I = g.index, m = matrix.elements, q = normalMatrix.getNormalMatrix(matrix).elements;
      for (let i = 0, k = 0, o = base * 3; i < n; i++, k += 3, o += 3) {
        const x = P[k], y = P[k + 1], z = P[k + 2], a = N[k], b = N[k + 1], c = N[k + 2];
        pos[o] = m[0] * x + m[4] * y + m[8] * z + m[12]; pos[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; pos[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        const u = q[0] * a + q[3] * b + q[6] * c, v = q[1] * a + q[4] * b + q[7] * c, w = q[2] * a + q[5] * b + q[8] * c, len = Math.sqrt(u * u + v * v + w * w) || 1;
        nor[o] = u / len; nor[o + 1] = v / len; nor[o + 2] = w / len;
        if (col) { col[o] = tint.r; col[o + 1] = tint.g; col[o + 2] = tint.b; }
      }
      if (uv) uv.set(floats(g.attributes.uv, 2).subarray(0, n * 2), base * 2);
      const A = I?.array, flip = matrix.determinant() < 0;      // a mirrored piece: its triangles turn round
      for (let k = 0; k < corners; k += 3, at += 3) {
        const a = A ? A[k] : k, b = A ? A[k + 1] : k + 1, c = A ? A[k + 2] : k + 2;
        idx[at] = base + a; idx[at + 1] = base + (flip ? c : b); idx[at + 2] = base + (flip ? b : c);
      }
      base += n;
    }
    this.pieces = null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

/** Join `pieces` ([{geometry, material, matrix, name}], matrices already in the target frame) -> [{geometry, material, name}]. */
function join(pieces, label) {
  const by = new Map();
  for (const p of pieces) {
    const look = lookOf(p.material);
    if (!by.has(look.key)) by.set(look.key, new Joined(look.material, !!look.tint));
    by.get(look.key).add(p.geometry, p.matrix, look.tint, p.name);
  }
  return [...by.values()].map((j) => ({ geometry: j.geometry(), material: j.material, name: j.names.length === 1 ? j.names[0] : `${label}/${j.material.name || 'part'}` }));
}

/**
 * @param meshes  the model's own pieces, flat: [{geometry, material, matrix (in the model's frame), group, groupMatrix, name}]
 * -> { scene(): a scene graph with one node per group holding that group's joined meshes (for views that clone the model),
 *      drawParts(hide): joined meshes of everything outside the hidden groups, in the model's frame (for the rack's instances) }
 * Both are made on first use and kept.
 */
export function joiner(rootName, meshes) {
  let scene = null;
  const drawn = new Map();
  return {
    scene() {
      if (scene) return scene;
      scene = new THREE.Group();
      scene.name = rootName;
      const groups = new Map();          // group name -> its pieces, in the order the model lists them
      for (const m of meshes) { if (!groups.has(m.group)) groups.set(m.group, []); groups.get(m.group).push(m); }
      for (const [name, list] of groups) {
        const node = new THREE.Group();
        node.name = name;
        list[0].groupMatrix.decompose(node.position, node.quaternion, node.scale);   // the group keeps its own place: a door still turns on its hinge
        const inverse = list[0].groupMatrix.clone().invert();
        for (const part of join(list.map((m) => ({ ...m, matrix: new THREE.Matrix4().multiplyMatrices(inverse, m.matrix) })), name)) {
          const mesh = new THREE.Mesh(part.geometry, part.material);
          mesh.name = part.name;
          if (part.material.transparent) mesh.renderOrder = 1;
          node.add(mesh);
        }
        scene.add(node);
      }
      scene.updateMatrixWorld(true);
      return scene;
    },
    drawParts(hide = []) {
      const key = [...hide].sort().join('|');
      if (!drawn.has(key)) drawn.set(key, join(meshes.filter((m) => !hide.includes(m.group)), rootName));
      return drawn.get(key);
    },
  };
}
