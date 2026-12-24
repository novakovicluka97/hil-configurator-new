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

/** Collects pieces into one geometry, each moved into place by its matrix. */
class Joined {
  constructor(material, tinted) {
    this.material = material; this.tinted = tinted;
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
    this.count = 0; this.names = []; this.hasUv = true;
  }

  add(geometry, matrix, tint, name) {
    let g = geometry;
    if (!g.attributes.normal) { g = g.clone(); g.computeVertexNormals(); }
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index, n = P.count, base = this.count;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix), mirrored = matrix.determinant() < 0;
    const v = new THREE.Vector3();
    if (!U) this.hasUv = false;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(matrix); this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(normalMatrix).normalize(); this.nor.push(v.x, v.y, v.z);
      if (U) this.uv.push(U.getX(i), U.getY(i)); else this.uv.push(0, 0);
      if (this.tinted) this.col.push(tint.r, tint.g, tint.b);
    }
    const count = I ? I.count : n, at = (k) => base + (I ? I.getX(k) : k);
    for (let k = 0; k + 2 < count; k += 3) {
      if (mirrored) this.idx.push(at(k), at(k + 2), at(k + 1)); else this.idx.push(at(k), at(k + 1), at(k + 2));
    }
    this.count += n;
    this.names.push(name);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    if (this.hasUv && this.material.map) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.tinted) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    this.pos = this.nor = this.uv = this.col = this.idx = null;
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
