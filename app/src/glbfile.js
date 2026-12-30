// An uploaded 3D model as a file: is it a GLB the app can use, and the copy that is stored.
// Nothing is made smaller here. A file over the limits is refused, so visitors never load a heavy one.
// The stored copy has the model in its place (the turn and the shift the admin chose are written into it), and without
// names, notes, cameras and animations: the app needs none of them, and a CAD file may carry the maker's own remarks.
// No three.js, no DOM.

/** The most a model may have. The server checks the same (api/admin/models.php). */
export const LIMITS = { bytes: 5 * 1024 * 1024, triangles: 60000 };
export const LIMITS_TEXT = 'at most 5 MB and 60,000 triangles';

const GLTF = 0x46546c67, JSON_PART = 0x4e4f534a, BIN_PART = 0x004e4942;
/** What a file may ask of the program that opens it. Anything else would not load on the visitor's page. */
const KNOWN = new Set(['KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_emissive_strength', 'KHR_materials_clearcoat', 'KHR_materials_ior',
  'KHR_materials_specular', 'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_sheen', 'EXT_texture_webp', 'EXT_meshopt_compression']);

/** Read the file. -> { doc, bin }. Throws an Error whose text the admin can act on. */
export function readGlb(buffer) {
  const v = new DataView(buffer), start = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)));
  if (/^ISO-10303/.test(start)) throw new Error('This is a STEP file. Export the model as .glb first: FreeCAD can do that.');
  if (/^\s*\{/.test(start)) throw new Error('This is a .gltf file, which keeps its parts in other files. Export the model as .glb.');
  if (buffer.byteLength < 20 || v.getUint32(0, true) !== GLTF) throw new Error('This is not a .glb file. Export the model as .glb.');
  if (v.getUint32(4, true) !== 2) throw new Error('This .glb file is of an old kind. Export it again as glTF 2.0.');
  let doc = null, bin = new Uint8Array(0);
  try {
    for (let at = 12; at + 8 <= buffer.byteLength;) {
      const size = v.getUint32(at, true), type = v.getUint32(at + 4, true), part = new Uint8Array(buffer, at + 8, size);
      if (type === JSON_PART) doc = JSON.parse(new TextDecoder().decode(part)); else if (type === BIN_PART) bin = part;
      at += 8 + size;
    }
  } catch { doc = null; }
  if (!doc) throw new Error('This .glb file is damaged. Export it again.');
  return { doc, bin };
}

/** The nodes that are drawn, from the scene down. A mesh used twice comes twice. */
function* drawn(doc) {
  const todo = [...(doc.scenes?.[doc.scene ?? 0]?.nodes ?? [])];
  for (let steps = 0; todo.length; steps++) {
    if (steps > 200000) throw new Error('This .glb file is damaged. Export it again.');
    const n = doc.nodes[todo.pop()];
    todo.push(...(n.children ?? []));
    yield n;
  }
}

/** Can the app use it? -> { triangles }. Throws an Error with the reason. */
export function checkGlb({ doc }, bytes) {
  if (bytes > LIMITS.bytes) throw new Error(`This file has ${(bytes / 1048576).toFixed(1)} MB. The most is 5 MB. Make the model simpler in your 3D program.`);
  const need = doc.extensionsRequired ?? [];
  if (need.includes('KHR_draco_mesh_compression')) throw new Error('This file is squeezed with Draco. Export it again with Draco compression off.');
  const odd = need.find((x) => !KNOWN.has(x));
  if (odd) throw new Error(`This file needs something the app does not have (${odd}). Export it again without it.`);
  if ((doc.buffers ?? []).length > 1 || [...(doc.buffers ?? []), ...(doc.images ?? [])].some((x) => x.uri != null)) throw new Error('This file points to other files. Export the model as one .glb file.');
  let triangles = 0;
  for (const n of drawn(doc)) for (const p of (n.mesh != null && doc.meshes[n.mesh].primitives) || []) {
    const count = doc.accessors[p.indices ?? p.attributes.POSITION].count, mode = p.mode ?? 4;
    triangles += mode === 4 ? count / 3 : mode > 4 ? Math.max(0, count - 2) : 0;
  }
  triangles = Math.floor(triangles);
  if (!triangles) throw new Error('There is nothing to see in this file.');
  if (triangles > LIMITS.triangles) throw new Error(`This model has ${triangles.toLocaleString('en-US')} triangles. The most is 60,000. Make it simpler, or export it with less detail.`);
  return { triangles };
}

const mul = (a, b) => Array.from({ length: 16 }, (_, i) => { const r = i % 4, c = i - r; return a[r] * b[c] + a[r + 4] * b[c + 1] + a[r + 8] * b[c + 2] + a[r + 12] * b[c + 3]; });
const placeOf = (n) => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [t, u, v] = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t, u, v, 1];
};

/**
 * Takes the pieces out that lie completely under the bottom of the device: its feet. In a rack they would stand in the unit below.
 * `matrix`: the place of the model, as for writeGlb. Changes `doc`. A shape that is also used higher up stays.
 */
export function dropFeet(doc, matrix) {
  const high = new Map(), todo = (doc.scenes?.[doc.scene ?? 0]?.nodes ?? []).map((n) => [n, matrix]);     // mesh -> how high each of its pieces reaches, in metres
  while (todo.length) {
    const [i, over] = todo.pop(), n = doc.nodes[i], m = mul(over, placeOf(n));
    for (const c of n.children ?? []) todo.push([c, m]);
    if (n.mesh == null) continue;
    const tops = high.get(n.mesh) ?? [];
    doc.meshes[n.mesh].primitives.forEach((p, k) => {
      const { min, max, normalized } = doc.accessors[p.attributes.POSITION];
      if (!min || !max || normalized) { tops[k] = Infinity; return; }
      for (let c = 0; c < 8; c++) tops[k] = Math.max(tops[k] ?? -Infinity, m[1] * (c & 1 ? max : min)[0] + m[5] * (c & 2 ? max : min)[1] + m[9] * (c & 4 ? max : min)[2] + m[13]);
    });
    high.set(n.mesh, tops);
  }
  for (const [i, tops] of high) doc.meshes[i].primitives = doc.meshes[i].primitives.filter((_, k) => tops[k] > 0.0005);
  const empty = new Set(doc.meshes.flatMap((m, i) => (m.primitives.length ? [] : [i])));
  if (!empty.size) return;
  // a mesh without pieces is not allowed in a GLB, so it goes, and the others move up
  const now = new Map(); let next = 0;
  doc.meshes.forEach((_, i) => { if (!empty.has(i)) now.set(i, next++); });
  doc.meshes = doc.meshes.filter((_, i) => !empty.has(i));
  for (const n of doc.nodes) if (n.mesh != null) { if (now.has(n.mesh)) n.mesh = now.get(n.mesh); else delete n.mesh; }
}

const strip = (o, ...keys) => { for (const k of ['name', 'extras', ...keys]) delete o[k]; };

/** The copy to store, with `matrix` (16 numbers, column by column) over the whole model. `feet: false`: without them. -> Uint8Array */
export function writeGlb({ doc, bin }, matrix, { feet = true } = {}) {
  const d = structuredClone(doc);
  if (!feet) dropFeet(d, matrix);
  strip(d, 'animations', 'cameras', 'skins');
  d.asset = { version: '2.0', generator: 'HIL Configurator' };
  for (const list of ['nodes', 'meshes', 'materials', 'accessors', 'bufferViews', 'buffers', 'images', 'textures', 'samplers']) for (const x of d[list] ?? []) strip(x);
  for (const n of d.nodes) { delete n.camera; delete n.skin; if (n.extensions) { delete n.extensions.KHR_lights_punctual; if (!Object.keys(n.extensions).length) delete n.extensions; } }
  if (d.extensions) { delete d.extensions.KHR_lights_punctual; if (!Object.keys(d.extensions).length) delete d.extensions; }
  if (d.extensionsUsed) { d.extensionsUsed = d.extensionsUsed.filter((x) => x !== 'KHR_lights_punctual'); if (!d.extensionsUsed.length) delete d.extensionsUsed; }
  // Model > Body > everything: the app takes what lies right under the first node as the parts it can show and hide (library.js, flatten)
  const at = d.nodes.length;
  d.nodes.push({ name: 'Model', children: [at + 1] }, { name: 'Body', matrix: [...matrix], children: d.scenes[d.scene ?? 0].nodes });
  d.scenes = [{ nodes: [at] }];
  d.scene = 0;
  let json = new TextEncoder().encode(JSON.stringify(d));
  const pad = (n) => (4 - (n % 4)) % 4, out = new Uint8Array(20 + json.length + pad(json.length) + (bin.length ? 8 + bin.length + pad(bin.length) : 0)), v = new DataView(out.buffer);
  v.setUint32(0, GLTF, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true);
  const size = json.length + pad(json.length);
  v.setUint32(12, size, true); v.setUint32(16, JSON_PART, true);
  out.fill(0x20, 20, 20 + size); out.set(json, 20);
  if (bin.length) { v.setUint32(20 + size, bin.length + pad(bin.length), true); v.setUint32(24 + size, BIN_PART, true); out.set(bin, 28 + size); }
  return out;
}
