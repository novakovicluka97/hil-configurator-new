// The rack's moving parts besides the front door: the back door and the side panels.
// The rack models carry them as fixed pieces ("RearDoor", "SidePanel_Left", "SidePanel_Right"). Here they get hinges:
//   - a side panel turns as a whole on its rear upright edge
//   - the back door is two leaves that meet in the middle, or one. Each leaf is found in the geometry (pieces that hang
//     together) and turns on its outer edge.
// Only racks whose description says so have opening sides: in the older models there is a solid wall behind the panel.
// glTF frame, metres: x right, y up, z toward the front.
import * as THREE from 'three';

/** How far each part opens. */
export const OPEN = { front: 100 * Math.PI / 180, rear: 100 * Math.PI / 180, side: 95 * Math.PI / 180 };

/**
 * Side panels on hinges. -> [{ pivot, sign, reach }]; pivot.rotation.y = sign * angle opens one outward, `reach` is how far
 * it then stands out from the rack, in metres. [] when this rack's sides stay shut.
 */
export function hingeSides(root, rackDesc) {
  if (!opensAtTheSides(rackDesc)) return [];
  root.updateWorldMatrix(true, true);
  const out = [];
  for (const [name, sign] of [['SidePanel_Left', -1], ['SidePanel_Right', 1]]) {
    const panel = root.getObjectByName(name), box = panel && new THREE.Box3().setFromObject(panel);
    if (!panel || box.isEmpty()) continue;
    const pivot = new THREE.Group(), parent = panel.parent;
    pivot.name = `${name}_hinge`;
    pivot.position.copy(parent.worldToLocal(new THREE.Vector3(sign < 0 ? box.min.x : box.max.x, box.min.y, box.min.z)));
    parent.add(pivot);
    pivot.updateMatrixWorld(true);
    pivot.attach(panel);
    out.push({ pivot, sign, reach: box.max.z - box.min.z });
  }
  return out;
}

/**
 * The space that open doors and side panels move through, as a box, or null when none is open.
 * `parts`: [{ pivot, sign, angle }] of the open ones. A door reaches furthest when it stands straight out, on its way to the end.
 */
export function sweep(parts) {
  if (!parts.length) return null;
  const box = new THREE.Box3();
  for (const { pivot, sign, angle } of parts) {
    const now = pivot.rotation.y;
    for (const a of [Math.min(angle, Math.PI / 2), angle]) { pivot.rotation.y = sign * a; pivot.updateWorldMatrix(true, true); box.expandByObject(pivot, true); }
    pivot.rotation.y = now;
    pivot.updateWorldMatrix(false, true);
  }
  return box;
}

/** Racks with a back door are the detailed ones; their side panels open too. */
export function opensAtTheSides(rackDesc) { return hasBackDoor(rackDesc); }
export function hasBackDoor(rackDesc) { return !!rackDesc?.node_groups?.includes?.('RearDoor'); }

/** The triangles of a mesh sorted into pieces that hang together: [{ tris: [first corner of each triangle in the index], box }]. */
function pieces(geometry, matrix) {
  const P = geometry.attributes.position, idx = geometry.index.array, n = P.count, v = new THREE.Vector3(), at = [], first = new Map(), up = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(matrix); at.push(v.clone());
    // the same place stored twice (a sharp edge) is one place: to 0.1 mm
    const k = `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
    if (!first.has(k)) first.set(k, i);
    up[i] = first.get(k);
  }
  const find = (a) => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  for (let t = 0; t < idx.length; t += 3) for (const k of [1, 2]) { const a = find(idx[t]), b = find(idx[t + k]); if (a !== b) up[b] = a; }
  const out = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(idx[t]);
    if (!out.has(r)) out.set(r, { tris: [], box: new THREE.Box3() });
    const c = out.get(r);
    c.tris.push(t);
    for (let k = 0; k < 3; k++) c.box.expandByPoint(at[idx[t + k]]);
  }
  return [...out.values()];
}

/** The leaves of a back door: [{ sign, x, z, geometries: [per mesh, or null] }], worked out once per rack model. */
function planLeaves(meshes, matrices) {
  const all = meshes.flatMap((m, mesh) => pieces(m.geometry, matrices[mesh]).map((c) => ({ ...c, mesh })));
  const door = all.reduce((b, c) => b.union(c.box), new THREE.Box3()), W = door.max.x - door.min.x, H = door.max.y - door.min.y, mid = (door.min.x + door.max.x) / 2;
  const middle = (c) => (c.box.min.x + c.box.max.x) / 2, wide = (c) => c.box.max.x - c.box.min.x;
  // a leaf's sheet is nearly as high as the door and a good part of its width
  const sheets = all.filter((c) => c.box.max.y - c.box.min.y > 0.6 * H && wide(c) > 0.25 * W);
  const left = sheets.filter((c) => middle(c) < mid), right = sheets.filter((c) => middle(c) >= mid);
  const two = left.length && right.length && !sheets.some((c) => wide(c) > 0.75 * W);
  const leaves = (two ? [left, right] : [sheets.length ? sheets : all]).map((own, i) => ({ own, sign: i ? -1 : 1, x: i ? door.max.x : door.min.x,
    box: own.reduce((b, c) => b.union(c.box), new THREE.Box3()), parts: [] }));
  // a handle, lock rod or hinge goes with the leaf it lies on; one that lies over both goes with the outer leaf
  for (const c of all) {
    let leaf = leaves.find((l) => l.own.includes(c)) ?? leaves[0];
    if (two && !leaf.own.includes(c)) {
      const [a, b] = leaves.map((l) => Math.min(c.box.max.x, l.box.max.x) - Math.max(c.box.min.x, l.box.min.x));
      leaf = Math.abs(a - b) > 0.05 * wide(c) ? leaves[a > b ? 0 : 1] : leaves[0].box.min.z <= leaves[1].box.min.z ? leaves[0] : leaves[1];
    }
    leaf.parts.push(c);
  }
  return leaves.map((l) => ({ sign: l.sign, x: l.x, z: l.box.min.z, geometries: meshes.map((m, mesh) => {
    const tris = l.parts.filter((c) => c.mesh === mesh).flatMap((c) => c.tris).sort((a, b) => a - b), idx = m.geometry.index.array;
    if (!tris.length) return null;
    const g = new THREE.BufferGeometry(), v = new THREE.Vector3(), list = new idx.constructor(tris.length * 3);
    for (const [name, a] of Object.entries(m.geometry.attributes)) g.setAttribute(name, a);         // shared with the model, only the index is new
    tris.forEach((t, i) => { for (let k = 0; k < 3; k++) list[i * 3 + k] = idx[t + k]; });
    g.setIndex(new THREE.BufferAttribute(list, 1));
    g.boundingBox = new THREE.Box3();
    for (const i of list) g.boundingBox.expandByPoint(v.fromBufferAttribute(m.geometry.attributes.position, i));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    return g;
  }) }));
}

const plans = new WeakMap();
/** The back door on hinges. -> [{ pivot, sign }]; pivot.rotation.y = sign * angle opens a leaf away from the rack. [] without a back door. */
export function hingeBackDoor(root, template) {
  const rear = root.getObjectByName('RearDoor');
  if (!rear) return [];
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert(), meshes = [];
  rear.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const matrices = meshes.map((m) => new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld));
  if (!plans.has(template)) plans.set(template, planLeaves(meshes, matrices));
  const out = plans.get(template).map((l) => {
    const pivot = new THREE.Group();
    pivot.name = 'RearDoor_hinge';
    pivot.position.set(l.x, 0, l.z);
    const back = new THREE.Matrix4().makeTranslation(-l.x, 0, -l.z);
    meshes.forEach((m, i) => {
      if (!l.geometries[i]) return;
      const part = new THREE.Mesh(l.geometries[i], m.material);
      part.name = m.name; part.renderOrder = m.renderOrder;
      part.applyMatrix4(back.clone().multiply(matrices[i]));
      pivot.add(part);
    });
    root.add(pivot);
    return { pivot, sign: l.sign };
  });
  rear.removeFromParent();
  return out;
}
