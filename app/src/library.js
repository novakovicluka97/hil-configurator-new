// Model library: the packed index, catalogue, description files and models.
// Each model is fetched and parsed once; callers get a "template":
//   meshes      the model's own pieces, flat, with their matrices and node group. For sizes and fit checks.
//   scene       the model with its small pieces joined per group (join.js). Views clone this to show the model.
//   drawParts() the model joined into as few meshes as possible, for the rack's instances.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { redraw } from './redraw.js';
import { joiner } from './join.js';
import { tune } from './look.js';

const loader = new GLTFLoader();
const parsed = new Map();          // model id -> Promise of the parsed file
/** Fetch and unpack one model file, once. `entry`: its row in packed/models.index.json. */
export function parseModel(adapter, entry) {
  if (!parsed.has(entry.id)) {
    const p = adapter.loadModelBytes(entry).then((bytes) => loader.parseAsync(bytes, ''));
    p.catch(() => parsed.delete(entry.id));   // a failed try is not kept: the next one asks again
    parsed.set(entry.id, p);
  }
  return parsed.get(entry.id);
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
    // description files of everything that can stand in a rack (small; the rules need their sizes)
    // (cards too: their IO type, channels and connectors feed the description panel)
    await Promise.all([...lib.entries.values()].map(e => lib.loadDesc(e.id)));
    return lib;
  }

  /** Catalogue product, or a model id used directly (racks, shelf). */
  product(id) {
    const p = this.products.get(id);
    if (p) return { id, name: p.name, kind: p.kind, model: p.model ?? null };
    const e = this.entries.get(id);
    return e ? { id, name: e.name, kind: e.kind, model: id } : null;
  }

  hcConfiguration(id) { return this.hc.configurations.find(c => c.id === id) ?? null; }

  async loadDesc(id) {
    if (this.descs.has(id)) return this.descs.get(id);
    const e = this.entries.get(id);
    const d = e?.desc ? await this.adapter.loadJSON('packed/' + e.desc) : null;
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
    scene.updateMatrixWorld(true);
    const meshes = [];
    scene.traverse(o => {
      if (!o.isMesh) return;
      tune(o.material);
      // node group = the ancestor directly under the model's root node (Body, Feet, Panel_front, ...)
      let a = o;
      while (a.parent && a.parent.parent && a.parent.parent !== scene) a = a.parent;
      meshes.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone(), group: a.name, groupMatrix: a.matrixWorld.clone(), name: o.name });
    });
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
