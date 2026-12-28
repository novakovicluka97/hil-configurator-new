// Model library: the packed index, catalogue, description files and models.
// Each model is fetched and parsed once; callers get a "template":
//   meshes      the model's own pieces, flat, with their matrices and node group. For sizes and fit checks.
//   scene       the model with its small pieces joined per group (join.js). Views clone this to show the model.
//   drawParts() the model joined into as few meshes as possible, for the rack's instances.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { redraw } from './redraw.js';
import { joiner } from './join.js';
import { tune } from './look.js';
import { rackId, resizedDesc, stretch } from './racks.js';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);     // the packed copy stores the shapes in a tighter form (scripts/pack.mjs)
const parsed = new Map();          // model id -> Promise of the parsed file
/** Fetch and unpack one model file, once. `entry`: its row in packed/models.index.json. */
export function parseModel(adapter, entry) {
  const id = entry.src ?? entry.id;           // src: the model this row borrows (see standIns)
  if (!parsed.has(id)) {
    const p = adapter.loadModelBytes(entry).then((bytes) => loader.parseAsync(bytes, ''));
    p.catch(() => parsed.delete(id));   // a failed try is not kept: the next one asks again
    parsed.set(id, p);
  }
  return parsed.get(id);
}

/** Model kinds that are used by their own id, not through a product: the cards of a HIL Connect, and what lies on the desk. */
const DIRECT = { card: 'hil-connect', 'hil-interface-board': 'hil-interface-board', controller: 'controller' };

/**
 * An admin can give a card, a board or a controller another model, or add a new one. The HIL Connect and the desk find
 * those by model id, so each such product gets a row of its own in the model index that borrows the chosen model's files.
 * -> Map: id of a new row -> the model it copies. The rules for that model hold for the new one too.
 */
export function standIns(entries, products) {
  const from = new Map(entries), copies = new Map();
  for (const p of products.values()) {
    const m = from.get(p.model);
    if (!m || !DIRECT[m.kind] || p.kind !== DIRECT[m.kind]) continue;
    const id = p.card_id ?? p.id, own = from.get(id);
    if (own && (own.id === m.id || own.kind !== m.kind)) continue;
    if (m.kind === 'card') p.card_id = id;
    entries.set(id, { ...m, id, name: p.name, src: m.id });
    if (!own) copies.set(id, m.id);
  }
  return copies;
}

/**
 * Racks work the same way: a setup names a rack by its id, and that row borrows a rack model, at another size when an admin
 * gave it one (`size`: { units, width, depth }, see racks.js).
 */
export function rackRows(entries, products) {
  const from = new Map(entries);
  for (const p of products.values()) {
    const m = p.kind === 'rack' ? from.get(p.model) : null;
    if (m?.kind === 'rack') entries.set(rackId(p), { ...m, id: rackId(p), name: p.name, src: m.id, size: p.specs?.rack ?? null });
  }
}

/** The pieces of a parsed model, flat: [{ geometry, material, matrix, group, groupMatrix, name }]. */
export function flatten(scene) {
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverse(o => {
    if (!o.isMesh) return;
    // node group = the ancestor directly under the model's root node (Body, Feet, Panel_front, ...)
    let a = o;
    while (a.parent && a.parent.parent && a.parent.parent !== scene) a = a.parent;
    meshes.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone(), group: a.name, groupMatrix: a.matrixWorld.clone(), name: o.name });
  });
  return meshes;
}

/** The same pieces at another size. `f`: how each point moves (racks.js, `stretch`), in mm with z up; a model is in metres with y up. */
export function resize(meshes, f) {
  const move = (v) => v.set(f.x(v.x * 1000) / 1000, f.z(v.y * 1000) / 1000, -f.y(-v.z * 1000) / 1000);
  const v = new THREE.Vector3();
  return meshes.map((m) => {
    const geometry = m.geometry.clone(), P = geometry.attributes.position, at = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) move(v.fromBufferAttribute(P, i).applyMatrix4(m.matrix)).toArray(at, i * 3);
    geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
    if (geometry.attributes.normal) {
      const N = geometry.attributes.normal, turn = new THREE.Matrix3().getNormalMatrix(m.matrix), out = new Float32Array(N.count * 3);
      for (let i = 0; i < N.count; i++) v.fromBufferAttribute(N, i).applyMatrix3(turn).normalize().toArray(out, i * 3);
      geometry.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    }
    if (m.matrix.determinant() < 0 && geometry.index) { const I = geometry.index; for (let k = 0; k + 2 < I.count; k += 3) { const b = I.getX(k + 1); I.setX(k + 1, I.getX(k + 2)); I.setX(k + 2, b); } }
    geometry.boundingBox = geometry.boundingSphere = null;
    // the group keeps its hinge: its own place moves along
    const groupMatrix = m.groupMatrix.clone().setPosition(move(new THREE.Vector3().setFromMatrixPosition(m.groupMatrix)));
    return { ...m, geometry, matrix: new THREE.Matrix4(), groupMatrix };
  });
}

export class Library {
  constructor(adapter) {
    this.adapter = adapter;
    this.entries = new Map();     // model id -> index row
    this.products = new Map();    // product id -> catalogue row
    this.descs = new Map();       // model id -> description (once loaded)
    this.templates = new Map();   // model id -> Promise<template>
    this.hc = null;               // HIL Connect configurations file
    this.rules = null;            // packed/rules.json (catalog/rules.json, trimmed)
    this.units = null;            // packed/units.json: HIL compatibles by product, generic boxes
    this.pairs = new Map();       // two HIL devices whose rule an admin changed: 'id|id' -> may they be paralleled (fits.js)
    this.boardFacts = null;       // packed/interfaces/compatibility.json, set by main.js
    this.details = null;          // packed/details.json: descriptions, part numbers, HIL compatible data, negotiated systems
  }

  static async create(adapter) {
    const lib = new Library(adapter);
    const [index, catalog, hc, rules, units, details] = await Promise.all([
      adapter.loadJSON('packed/models.index.json'),
      adapter.loadJSON('packed/catalog.json'),
      adapter.loadJSON('packed/hilconnect-configurations.json'),
      adapter.loadJSON('packed/rules.json'),
      adapter.loadJSON('packed/units.json'),
      adapter.loadJSON('packed/details.json'),
    ]);
    lib.details = details;
    lib.rules = rules;
    lib.units = units;
    for (const m of index.models) lib.entries.set(m.id, m);
    for (const p of catalog.products) lib.products.set(p.id, p);
    lib.hc = hc;
    for (const [k, ok] of catalog.pairs ?? []) lib.pairs.set(k, ok);
    lib.copies = standIns(lib.entries, lib.products);
    rackRows(lib.entries, lib.products);
    // a HIL Compatible system is a product too: the admin's name for it goes where the systems are kept
    for (const p of catalog.products) if (p.system && details.systems[p.id]) details.systems[p.id].name = p.name;
    // description files of everything that can stand in a rack (small; the rules need their sizes)
    // (cards too: their IO type, channels and connectors feed the description panel)
    await Promise.all([...lib.entries.values()].map(e => lib.loadDesc(e.id)));
    return lib;
  }

  /** Catalogue product, or a model id used directly (racks, shelf). */
  product(id) {
    const p = this.products.get(id);
    if (p) return { id, name: p.name, kind: p.kind, model: p.model ?? null, device: p.device };
    const e = this.entries.get(id);
    return e ? { id, name: e.name, kind: e.kind, model: id } : null;
  }

  hcConfiguration(id) { return this.hc.configurations.find(c => c.id === id) ?? null; }

  async loadDesc(id) {
    if (this.descs.has(id)) return this.descs.get(id);
    const e = this.entries.get(id);
    let d = e?.desc ? await this.adapter.loadJSON('packed/' + e.desc) : null;
    if (d && e.size) d = resizedDesc(d, e.size);
    this.descs.set(id, d);
    return d;
  }
  desc(id) { return this.descs.get(id) ?? null; }

  /** Parsed model, its meshes flattened: {scene, meshes:[{geometry, material, matrix, group, name}]}. */
  template(id) {
    if (!this.templates.has(id)) this.templates.set(id, this._load(id));
    return this.templates.get(id);
  }

  async _load(id) {
    const e = this.entries.get(id);
    if (!e) throw new Error(`No model called ${id} in the library.`);
    const gltf = await parseModel(this.adapter, e);
    const scene = gltf.scene;
    let meshes = flatten(scene);
    for (const m of meshes) tune(m.material);
    const f = e.size ? stretch(await this.adapter.loadJSON('packed/' + e.desc), e.size) : null;
    if (f) meshes = resize(meshes, f);
    const j = joiner(scene.children[0]?.name ?? id, meshes);
    redraw();
    return { id, meshes, get scene() { return j.scene(); }, drawParts: (hide) => j.drawParts(hide) };
  }

  /** Bounding box (metres, glTF frame) of a template without the hidden groups. */
  static box(template, hidden = []) {
    const box = new THREE.Box3(), b = new THREE.Box3();
    for (const m of template.meshes) {
      if (hidden.includes(m.group)) continue;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(b.copy(m.geometry.boundingBox).applyMatrix4(m.matrix));
    }
    return box;
  }
}
