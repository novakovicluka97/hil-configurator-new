// Brings detailed 3D models into app/packed/, made light enough for the web.
// Run: node scripts/import-models.mjs <folder of the source app> [model id ...]      (no ids: all of the list below)
//
// The source models come from CAD and are heavy: up to 300,000 triangles for one device. What this does to each one:
//   - fewer triangles (meshoptimizer): a corner may move by at most `error` mm, and loose crumbs smaller than that go
//   - parts nobody can see go: the model is looked at from about 60 sides (the inside of a rack from more), and what never shows up is left out.
//     Doors and side panels of a rack open, so for that look they are taken off.
//   - pictures inside the model: no wider than needed, saved as WebP
//   - the description file: only the fields the app reads are copied (KEEP). The source files also carry notes about
//     suppliers, dates and drawings. Those are not for visitors, so nothing outside the list may come along.
// The rows in packed/models.index.json are added or replaced. Nothing is ever written into the source folder.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT } from './env.mjs';

const tool = createRequire(path.join(ROOT, 'scripts', 'package.json'));
const sharp = tool('sharp');
const { MeshoptSimplifier } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'node_modules', 'meshoptimizer', 'index.js')).href);
await MeshoptSimplifier.ready;

// The frame and what is under the roof are sheet metal full of punched holes. From where a visitor stands they may be coarser.
const RACK = { error: 1.2, triangles: 14000, picture: 1024, kind: 'rack', fine: 0.8, coarse: { groups: /^(Frame|Interior)$/, error: 4, normals: 0 } };
const WIDE = { ...RACK, coarse: { ...RACK.coarse, error: 2.5 } };      // the 80 x 80 cm racks: thinner sheets inside
const DEVICE = { error: 0.6, triangles: 14000, picture: 1024 }, DENSE = { ...DEVICE, error: 1.6, normals: 0.12 };   // dense: thousands of tiny vents or pins
/** model id -> how far it may be simplified, and what to change on the way in. */
export const MODELS = {
  'rack-37u': RACK, 'rack-37u-80': WIDE, 'rack-42u': RACK, 'rack-42u-80': RACK, 'rack-27u': RACK, 'rack-27u-80': RACK, 'rack-33u-80': WIDE,
  '16-port-rack-mount-switch': DEVICE, 'rack-mount-router': DEVICE, 'rack-mounted-pc-windows': DEVICE, 'smart-power-distribution-unit': DEVICE,
  'itech-it2703-power-supply': DENSE, mpcu: DEVICE, 'hv-source': DEVICE, 'breakout-box-f': DENSE, 'remote-io': DENSE,
  'mydrive-hil-ic7-frequency-converter': DEVICE, 'mydrive-hil-ic7-system-module-hil-connect': DEVICE,
  'mydrive-hil-ic7-system-module-controller-enclosure': DENSE, 'power-electronics-gen3-hil-compatible-device': DEVICE,
  'epc-m-hil-compatible-system': DEVICE, 'epc-m-hil-compatible-500kva-module': DEVICE,
  'sel-735-power-quality-meter': DEVICE, 'sel-851-feeder-protection-relay': DEVICE, 'comap-inteligen-1000-genset-controller': DEVICE,
  'deepsea-8610-mkii-genset-controller': DEVICE, 'ait-hil-controller': DENSE,
  'io-cable-plug': { error: 1, triangles: 700, picture: 256, normals: 0.1 },      // drawn at both ends of every ribbon cable
};

/** Not made for rack rails: small panel devices and a desktop box. In a rack they stand on a shelf (src/rackmodel.js, onShelf). */
const ON_SHELF = new Set(['ait-hil-controller', 'sel-735-power-quality-meter', 'comap-inteligen-1000-genset-controller', 'deepsea-8610-mkii-genset-controller']);

/** The only fields of a description file that come along. */
const KEEP = ['name', 'manufacturer', 'price_list_item', 'model_file', 'rack_units', 'rack_unit_mm', 'outer_mm', 'footprint_mm', 'units', 'front_rails', 'rear_rails',
  'usable_depth_mm', 'clear_width_mm', 'door_glass_inner_face_y_mm', 'door_frame_back_face_y_mm', 'door', 'markings', 'node_groups', 'colours',
  'cable_channel_x_mm', 'cable_loom_x_mm', 'cable_loom_step_mm', 'cable_back_y_mm', 'cable_forward_x_mm', 'wiring_ducts_mm',
  'product_id', 'dimensions_mm', 'front_ports', 'back_ports', 'rear_face_y_mm', 'rack_mounting'];
const KEEP_IN = { door: ['node', 'hinge_axis_mm'], markings: ['name', 'node', 'plane', 'rect_mm', 'text', 'bold_part', 'text_cap_height_mm', 'image_right_points_to', 'image_up'],
  rack_mounting: ['ear_open_slot_z_mm', 'ear_thickness_mm'], units: ['count', 'pitch_mm', 'unit1_lower_z_mm', 'usable_height_mm', 'lower_edge_z_mm'],
  front_ports: ['name', 'label', 'face', 'center_mm', 'size_mm'], back_ports: ['name', 'label', 'face', 'center_mm', 'size_mm'] };

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
export function cleanDescription(d) {
  const out = pick(d, KEEP);
  if (out.markings) out.markings = out.markings.filter((m) => m.name !== 'door_elephant');      // see withoutDoorLogo
  for (const [k, keys] of Object.entries(KEEP_IN)) if (out[k]) out[k] = Array.isArray(out[k]) ? out[k].map((x) => pick(x, keys)) : pick(out[k], keys);
  return out;
}

const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const ARRAY = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

function readGlb(file) {
  const w = JSON.parse(fs.readFileSync(file, 'utf8'));
  let glb = Buffer.from(w.data, 'base64');
  if (w.format === 'glb-gzip-base64') glb = zlib.gunzipSync(glb);
  else if (w.format !== 'glb-base64') throw new Error(`${file}: unknown model format ${w.format}`);
  const n = glb.readUInt32LE(12);
  return { doc: JSON.parse(glb.subarray(20, 20 + n).toString('utf8')), bin: glb.subarray(20 + n + 8), before: glb.length };
}

function writeGlb(doc, parts) {
  let json = Buffer.from(JSON.stringify(doc), 'utf8');
  if (json.length % 4) json = Buffer.concat([json, Buffer.alloc(4 - (json.length % 4), 0x20)]);
  const bin = Buffer.concat(parts), head = Buffer.alloc(20), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length + 8 + bin.length, 8);
  head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, json, bh, bin]);
}

/** One accessor as a plain typed array (tightly packed, raw stored numbers). */
function read(doc, bin, index) {
  const a = doc.accessors[index], v = doc.bufferViews[a.bufferView], T = ARRAY[a.componentType], n = SIZE[a.type];
  const step = v.byteStride ?? n * T.BYTES_PER_ELEMENT, from = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new T(a.count * n), dv = new DataView(bin.buffer), get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
  for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = dv[get](from + i * step + k * T.BYTES_PER_ELEMENT, true);
  return { data: out, n, count: a.count, componentType: a.componentType, normalized: a.normalized, type: a.type };
}

/** The place of every mesh: 4x4 matrix (column by column) from stored numbers to mm, and the top-level group it belongs to. */
function places(doc) {
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const own = (n) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [p, q, r] = n.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
      2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, p, q, r, 1];
  };
  const out = new Map(), walk = (i, m, depth, group) => {
    const n = doc.nodes[i], at = mul(m, own(n)), g = depth === 1 ? n.name : group;
    if (n.mesh != null) out.set(n.mesh, { m: at, group: g ?? n.name });
    for (const c of n.children ?? []) walk(c, at, depth + 1, g);
  };
  for (const r of doc.scenes[doc.scene ?? 0].nodes) walk(r, [1000, 0, 0, 0, 0, 1000, 0, 0, 0, 0, 1000, 0, 0, 0, 0, 1], 0, null);
  return out;
}

/** Directions spread evenly over a ball. The floor hides a rack from below. */
function directions(floor) {
  const out = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]], N = floor ? 160 : 56;      // through a rack's open doors there is more to see
  for (let i = 0; i < N; i++) { const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), t = i * 2.399963; out.push([r * Math.cos(t), y, r * Math.sin(t)]); }
  return floor ? out.filter((d) => d[1] > -0.2) : out;
}

/**
 * Which triangles can be seen from outside? Draws the pieces from every direction into a depth picture and marks what is in front.
 * See-through and cut-out pieces hide nothing and always stay. -> [Uint8Array per piece: 1 = keep]
 */
function visible(prims, doc, where, floor) {
  const P = prims.map((p) => {
    const m = where.get(p.mesh).m, n = p.POSITION.count, d = p.POSITION.data, w = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) w[i * 3 + k] = m[k] * d[i * 3] + m[4 + k] * d[i * 3 + 1] + m[8 + k] * d[i * 3 + 2] + m[12 + k];
    return w;
  });
  const keep = prims.map((p) => new Uint8Array(p.indices.length / 3));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const w of P) for (let i = 0; i < w.length; i++) { const k = i % 3; if (w[i] < lo[k]) lo[k] = w[i]; if (w[i] > hi[k]) hi[k] = w[i]; }
  const mid = lo.map((l, k) => (l + hi[k]) / 2), R = Math.hypot(...lo.map((l, k) => hi[k] - l)) / 2, px = Math.max(0.5, R / 700), W = Math.ceil((2 * R) / px) + 4;
  const solid = prims.map((p) => (doc.materials?.[p.src.material]?.alphaMode ?? 'OPAQUE') === 'OPAQUE');
  const depth = new Float32Array(W * W), scr = P.map((w) => new Float32Array(w.length));
  for (const D of directions(floor)) {
    const up = Math.abs(D[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    let U = [up[1] * D[2] - up[2] * D[1], up[2] * D[0] - up[0] * D[2], up[0] * D[1] - up[1] * D[0]];
    const l = Math.hypot(...U); U = U.map((v) => v / l);
    const V = [D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]];
    P.forEach((w, pi) => {
      const s = scr[pi];
      for (let i = 0; i < w.length; i += 3) {
        const x = w[i] - mid[0], y = w[i + 1] - mid[1], z = w[i + 2] - mid[2];
        s[i] = (x * U[0] + y * U[1] + z * U[2]) / px + W / 2; s[i + 1] = (x * V[0] + y * V[1] + z * V[2]) / px + W / 2; s[i + 2] = x * D[0] + y * D[1] + z * D[2];
      }
    });
    depth.fill(-Infinity);
    for (const mark of [false, true]) for (let pi = 0; pi < prims.length; pi++) {
      if (!mark && !solid[pi]) continue;
      const s = scr[pi], I = prims[pi].indices, K = keep[pi];
      for (let t = 0; t < K.length; t++) {
        if (mark && K[t]) continue;
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const ax = s[a], ay = s[a + 1], bx = s[b], by = s[b + 1], cx = s[c], cy = s[c + 1], area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(area) < 1e-6) continue;
        const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
        const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(W - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
        const q = 1 / area, az = s[a + 2], bz = s[b + 2], cz = s[c + 2];
        const zx = ((bz - az) * (cy - ay) - (cz - az) * (by - ay)) * q, zy = ((cz - az) * (bx - ax) - (bz - az) * (cx - ax)) * q;   // depth per pixel step
        const slack = Math.min(3, 0.1 + 0.75 * (Math.abs(zx) + Math.abs(zy)));      // a slanted triangle needs some slack against itself
        let hit = false;
        for (let y = y0; y <= y1 && !hit; y++) for (let x = x0; x <= x1; x++) {
          const X = x + 0.5 - ax, Y = y + 0.5 - ay, wb = (X * (cy - ay) - Y * (cx - ax)) * q, wc = ((bx - ax) * Y - (by - ay) * X) * q;
          if (wb < 0 || wc < 0 || wb + wc > 1) continue;
          const z = az + X * zx + Y * zy, at = y * W + x;
          if (!mark) { if (z > depth[at]) depth[at] = z; } else if (z >= depth[at] - slack) { hit = true; break; }
        }
        if (mark && !hit && (x0 > x1 || y0 > y1)) {     // thinner than a pixel: ask the pixel its middle falls in
          const mx = Math.floor((ax + bx + cx) / 3), my = Math.floor((ay + by + cy) / 3);
          if (mx >= 0 && my >= 0 && mx < W && my < W && (az + bz + cz) / 3 >= depth[my * W + mx] - 1) hit = true;
        }
        if (hit) K[t] = 1;
      }
    }
  }
  return keep.map((k, i) => (solid[i] ? k : k.fill(1)));
}

const SHELL = /^(Door|RearDoor|SidePanel_(Left|Right))$/;
/** The pieces without the triangles nobody can see. */
function withoutHidden(prims, doc, isRack) {
  const where = places(doc), sets = new Map();
  for (const p of prims) { const g = where.get(p.mesh).group, k = isRack && SHELL.test(g) ? g : 'rest'; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(p); }
  for (const [name, set] of sets) {
    const keep = visible(set, doc, where, isRack && name === 'rest');
    set.forEach((p, pi) => {
      // a triangle whose corners all touch visible ones stays too: no pinholes
      const touch = new Uint8Array(p.POSITION.count), I = p.indices, K = keep[pi], out = [];
      for (let t = 0; t < K.length; t++) if (K[t]) for (let k = 0; k < 3; k++) touch[I[t * 3 + k]] = 1;
      for (let t = 0; t < K.length; t++) if (K[t] || (touch[I[t * 3]] && touch[I[t * 3 + 1]] && touch[I[t * 3 + 2]])) out.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]);
      p.indices = Uint32Array.from(out);
    });
  }
  return prims.filter((p) => p.indices.length);
}

/** Loose pieces smaller than `size` mm (screws, nuts, pins) are left out. Printed ones stay. */
function crumbs(p, mm, size) {
  if (p.textured) return p.indices;
  const pos = Float32Array.from(p.POSITION.data, (v) => v * mm);
  return MeshoptSimplifier.simplifyPrune(p.indices, pos, 3, size / MeshoptSimplifier.getScale(pos, 3));
}

/** Splits a piece in two by its loose parts. `test(lo, hi)`: their box in mm (x right, y up, z to the front). -> [the parts that pass, the others] */
function split(p, m, test) {
  const P = p.POSITION, I = p.indices, first = new Map(), up = new Int32Array(P.count), box = new Map();
  for (let i = 0; i < P.count; i++) { const k = P.data.slice(i * 3, i * 3 + 3).join(); if (!first.has(k)) first.set(k, i); up[i] = first.get(k); }
  const find = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  for (let t = 0; t < I.length; t += 3) for (const k of [1, 2]) up[find(I[t + k])] = find(I[t]);
  for (const i of new Set(I)) {
    const r = find(i), d = P.data;
    if (!box.has(r)) box.set(r, { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
    const c = box.get(r);
    for (let k = 0; k < 3; k++) { const v = m[k] * d[i * 3] + m[4 + k] * d[i * 3 + 1] + m[8 + k] * d[i * 3 + 2] + m[12 + k]; c.lo[k] = Math.min(c.lo[k], v); c.hi[k] = Math.max(c.hi[k], v); }
  }
  const yes = new Set([...box].filter(([, c]) => test(c.lo, c.hi)).map(([r]) => r)), out = [[], []];
  for (let t = 0; t < I.length; t += 3) out[yes.has(find(I[t])) ? 0 : 1].push(I[t], I[t + 1], I[t + 2]);
  return out.map((l) => ({ ...p, indices: Uint32Array.from(l) }));
}

/**
 * Handles, lock rods and latches of the two doors are filed under the frame in some source models, so they would hang in the air
 * when a door opens. They move to their door: loose metal pieces that lie wholly in the front door's own depth, and the
 * small ones in the middle of the back door.
 */
function locksToDoors(doc, prims) {
  const where = places(doc), at = (name) => doc.nodes.find((n) => n.name === name), door = at('Door'), rear = at('RearDoor');
  const back = Math.min(...prims.filter((p) => where.get(p.mesh).group === 'RearDoor').map((p) => split(p, where.get(p.mesh).m, () => true)[0]).flatMap((p) => {
    const m = where.get(p.mesh).m, d = p.POSITION.data; let z = Infinity;
    for (let i = 0; i < d.length; i += 3) z = Math.min(z, m[2] * d[i] + m[6] * d[i + 1] + m[10] * d[i + 2] + m[14]);
    return z;
  }));
  const rules = [[door, (lo) => lo[2] > 50], [rear, (lo, hi) => (lo[2] + hi[2]) / 2 < back + 60 && lo[0] > -150 && hi[0] < 150 && hi[1] - lo[1] < 100]];
  const out = [];
  for (let p of prims) {
    const from = doc.nodes.find((n) => n.mesh === p.mesh);
    if (/^Frame_(stainless|steel|black)$/.test(from?.name ?? '')) for (const [to, test] of rules) {
      if (!to) continue;
      const [lock, rest] = split(p, where.get(p.mesh).m, test);
      if (!lock.indices.length) continue;
      const name = to.name + '_lock_' + from.name.slice(6), shift = to.translation ?? [0, 0, 0];
      doc.meshes.push({ name, primitives: [] });
      doc.nodes.push({ ...from, name, mesh: doc.meshes.length - 1, translation: (from.translation ?? [0, 0, 0]).map((v, k) => v - shift[k]) });
      to.children.push(doc.nodes.length - 1);
      out.push({ ...lock, mesh: doc.meshes.length - 1 });
      p = rest;
    }
    if (p.indices.length) out.push(p);
  }
  return out;
}

/** The elephant on the glass of the front door stays out: the owner does not want it there. The one on the side panels stays. */
function withoutDoorLogo(doc) {
  const gone = doc.nodes.findIndex((n) => n.name === 'Door_elephant');
  if (gone < 0) return doc;
  const mesh = doc.nodes[gone].mesh, out = (list, i) => { list.splice(i, 1); return (k) => (k > i ? k - 1 : k); };
  const material = doc.meshes[mesh].primitives[0].material, texture = doc.materials[material].pbrMetallicRoughness.baseColorTexture.index, image = doc.textures[texture].source;
  for (const n of doc.nodes) if (n.children) n.children = n.children.filter((c) => c !== gone);
  const node = out(doc.nodes, gone), shape = out(doc.meshes, mesh);
  for (const n of doc.nodes) { if (n.children) n.children = n.children.map(node); if (n.mesh != null) n.mesh = shape(n.mesh); }
  for (const s of doc.scenes) s.nodes = s.nodes.map(node);
  const paint = out(doc.materials, material);
  for (const p of doc.meshes.flatMap((m) => m.primitives)) if (p.material != null) p.material = paint(p.material);
  const tex = out(doc.textures, texture);
  for (const m of doc.materials) for (const t of [m.pbrMetallicRoughness?.baseColorTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]) if (t) t.index = tex(t.index);
  const pic = out(doc.images, image);
  for (const t of doc.textures) if (t.source != null) t.source = pic(t.source);
  return doc;
}

/** On some shorter racks the logo on the side panels was cut short: the name under the elephant is missing. The whole picture is in the file, so its surface grows down to show all of it. */
function wholeLogo(doc, prims) {
  for (const p of prims) {
    if (!/_sidelogo$/.test(doc.nodes.find((n) => n.mesh === p.mesh)?.name ?? '')) continue;
    const Y = p.POSITION.data, T = p.TEXCOORD_0.data, n = p.POSITION.count, all = [...Array(n).keys()];
    const top = Math.max(...all.map((i) => Y[i * 3 + 1])), low = Math.min(...all.map((i) => Y[i * 3 + 1])), v = Math.max(...all.map((i) => T[i * 2 + 1]));
    if (v >= 0.999) continue;
    for (const i of all) if (Y[i * 3 + 1] === low) { Y[i * 3 + 1] = Math.round(top - (top - low) / v); T[i * 2 + 1] = 1; }
  }
  return prims;
}

/**
 * Two things on the frame are seen from close by: the roof's cover plate with its fine slots over the fans, and what sticks out
 * of the frame at the sides and the back (hinges). They become pieces of their own, to be simplified more gently (RACK.fine).
 */
function fineApart(doc, prims) {
  const where = places(doc), name = (p) => doc.nodes.find((n) => n.mesh === p.mesh)?.name ?? '', lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) if (name(p) === 'Frame_red') split(p, where.get(p.mesh).m, (l, h) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], l[k]); hi[k] = Math.max(hi[k], h[k]); } return true; });
  const out = (l, h) => l[0] < lo[0] - 2 || h[0] > hi[0] + 2 || l[2] < lo[2] - 2;
  return prims.flatMap((p) => {
    if (!/^Frame_/.test(name(p)) || p.textured) return [p];
    const [fine, rest] = split(p, where.get(p.mesh).m, name(p) === 'Frame_red' ? (l) => l[1] > hi[1] - 15 : out);
    return [{ ...fine, fine: true }, rest].filter((x) => x.indices.length);
  });
}

/** Millimetres per stored position number, for each mesh (the scale of the nodes above it). */
function scales(doc) {
  const out = new Map(), walk = (i, s) => {
    const n = doc.nodes[i], m = n.matrix, own = n.scale ? Math.max(...n.scale.map(Math.abs)) : m ? Math.hypot(m[0], m[1], m[2]) : 1;
    if (n.mesh != null) out.set(n.mesh, Math.max(out.get(n.mesh) ?? 0, s * own));
    for (const c of n.children ?? []) walk(c, s * own);
  };
  for (const r of doc.scenes[doc.scene ?? 0].nodes) walk(r, 1000);
  return out;
}

/**
 * Thin sheets are often drawn twice in the same place, once for each side. The simplifier then finds no outer edge on them
 * and eats their corners for free. -> { rest: triangles drawn once, front: one side of the sheets, back(list): that list for the other side }
 */
function sheets(prim) {
  const P = prim.POSITION.data, I = prim.indices, num = new Map(), at = new Int32Array(prim.POSITION.count);
  for (let i = 0; i < at.length; i++) { const k = P[i * 3] + ',' + P[i * 3 + 1] + ',' + P[i * 3 + 2]; if (!num.has(k)) num.set(k, num.size); at[i] = num.get(k); }
  const open = new Map(), rest = [], front = [], other = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const v = [I[t], I[t + 1], I[t + 2]], q = v.map((i) => at[i]), s = q.indexOf(Math.min(...q)), [a, b, c] = [q[s], q[(s + 1) % 3], q[(s + 2) % 3]];
    if (a === b || b === c || a === c) continue;
    const same = `${a},${b},${c}`, turned = `${a},${c},${b}`;
    if (open.has(same)) continue;                          // the very same triangle again
    const twin = open.get(turned);
    open.set(same, { v });
    if (!twin || twin.used) continue;
    twin.used = open.get(same).used = true;
    front.push(...twin.v);
    for (const i of twin.v) other.set(i, v.find((j) => at[j] === at[i]));       // the corner on the other side, with that side's shading
  }
  for (const { v, used } of open.values()) if (!used) rest.push(...v);
  const back = (list) => { const out = []; for (let t = 0; t < list.length; t += 3) out.push(...[list[t], list[t + 2], list[t + 1]].map((i) => { if (!other.has(i)) throw new Error('a corner without another side'); return other.get(i); })); return out; };
  return { rest: Uint32Array.from(rest), front: Uint32Array.from(front), back };
}

const NORMAL_WEIGHT = 0.35;
/** Fewer triangles for one mesh piece. `error`: mm. -> new index list, empty when nothing is left of it. */
function simplify(prim, mm, error, share, normals = NORMAL_WEIGHT) {
  if (!prim.textured) {
    const { rest, front, back } = sheets(prim);
    if (front.length) {
      const less = (indices) => (indices.length ? reduce({ ...prim, indices }, mm, error, share, normals) : []), side = less(front);
      return Uint32Array.from([...less(rest), ...side, ...back(side)]);
    }
  }
  return reduce(prim, mm, error, share, normals);
}

function reduce(prim, mm, error, share, normals) {
  const P = prim.POSITION, n = P.count, pos = new Float32Array(n * 3), att = new Float32Array(n * 5);
  for (let i = 0; i < n * 3; i++) pos[i] = P.data[i] * mm;
  const N = prim.NORMAL, U = prim.TEXCOORD_0, nk = N?.componentType === 5120 ? 1 / 127 : 1;
  for (let i = 0; i < n; i++) {
    if (N) for (let k = 0; k < 3; k++) att[i * 5 + k] = N.data[i * 3 + k] * nk;
    if (U) { att[i * 5 + 3] = U.data[i * 2]; att[i * 5 + 4] = U.data[i * 2 + 1]; }
  }
  const idx = Uint32Array.from(prim.indices), target = Math.max(3, Math.floor((idx.length * share) / 3) * 3);
  // a printed picture must not slide: pieces with one keep their picture places (weight) and their outline
  const textured = !!prim.textured, flags = ['ErrorAbsolute', 'Prune', ...(textured ? ['LockBorder'] : ['Permissive'])];
  const w = [normals, normals, normals, textured ? 50 : 0, textured ? 50 : 0];
  const [less] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, att, 5, w, null, target, textured ? Math.min(error, 0.3) : error, flags);
  return less;
}

/**
 * Shading worked out again from the simplified shape: flat faces look flat, and an edge sharper than `deg` stays an edge.
 * For parts that were simplified hard: their old shading belongs to a shape that is gone, and would show as dents.
 */
function reshade(p, deg = 28) {
  const P = p.POSITION.data, I = p.indices, n = I.length / 3, N = new Float32Array(n * 3), at = new Map(), min = Math.cos(deg * Math.PI / 180);
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => I[t * 3 + k] * 3), u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    N.set([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], t * 3);       // as long as the face is big
    for (const i of [a, b, c]) { const k = P[i] + ',' + P[i + 1] + ',' + P[i + 2]; if (!at.has(k)) at.set(k, []); at.get(k).push(t); }
  }
  const size = (t) => Math.hypot(N[t * 3], N[t * 3 + 1], N[t * 3 + 2]) || 1, dot = (s, t) => (N[s * 3] * N[t * 3] + N[s * 3 + 1] * N[t * 3 + 1] + N[s * 3 + 2] * N[t * 3 + 2]) / size(s) / size(t);
  const pos = [], nor = [], out = new Uint32Array(I.length), seen = new Map();
  for (let i = 0; i < I.length; i++) {
    const t = Math.floor(i / 3), o = I[i] * 3, k = P[o] + ',' + P[o + 1] + ',' + P[o + 2], s = [0, 0, 0];
    for (const f of at.get(k)) if (f === t || dot(f, t) >= min) for (let j = 0; j < 3; j++) s[j] += N[f * 3 + j];
    const l = Math.hypot(...s) || 1, q = s.map((v) => Math.round((v / l) * 127)), key = k + '|' + q;
    if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(P[o], P[o + 1], P[o + 2]); nor.push(...q); }
    out[i] = seen.get(key);
  }
  return { ...p, indices: out, POSITION: { ...p.POSITION, data: P.constructor.from(pos), count: pos.length / 3 },
    NORMAL: { n: 3, type: 'VEC3', componentType: 5120, normalized: true, data: Int8Array.from(nor), count: pos.length / 3 } };
}

/** Keep only the corners the index list still uses. */
function compact(prim, idx) {
  const [remap, count] = MeshoptSimplifier.compactMesh(idx);   // renumbers idx in place
  const out = { indices: idx };
  for (const name of Object.keys(prim.attributes)) {
    const a = prim[name], data = new a.data.constructor(count * a.n);
    for (let i = 0; i < a.count; i++) if (remap[i] !== 0xffffffff) for (let k = 0; k < a.n; k++) data[remap[i] * a.n + k] = a.data[i * a.n + k];
    out[name] = { ...a, data, count };
  }
  return out;
}

/** The smallest WebP of a picture. Drawings are smallest without any loss, photos (a front panel shot) with a little. */
async function picture(buf, mime, max) {
  const { width } = await sharp(buf).metadata(), tries = [await sharp(buf).webp({ lossless: true, effort: 6 }).toBuffer()];
  if (width > max || tries[0].length > 60000) tries.push(await sharp(buf).resize({ width: max, withoutEnlargement: true }).webp({ quality: 88, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer());
  const best = tries.reduce((x, y) => (y.length < x.length * 0.8 ? y : x));
  return best.length < buf.length ? { buf: best, mime: 'image/webp' } : { buf, mime };
}

export async function shrink({ doc, bin }, opt) {
  if (opt.kind === 'rack') withoutDoorLogo(doc);
  const steps = [], t0 = Date.now(), step = (n) => steps.push(`${n}:${((Date.now() - t0) / 1000).toFixed(1)}s`);
  let prims = [];
  const texturedMaterial = (i) => { const m = doc.materials?.[i]; return !!(m?.pbrMetallicRoughness?.baseColorTexture || m?.emissiveTexture || m?.normalTexture); };
  for (const [mi, mesh] of doc.meshes.entries()) for (const p of mesh.primitives) {
    if ((p.mode ?? 4) !== 4) throw new Error('only triangle lists');
    const r = { mesh: mi, src: p, attributes: p.attributes, textured: texturedMaterial(p.material) };
    for (const [name, a] of Object.entries(p.attributes)) r[name] = read(doc, bin, a);
    r.indices = p.indices != null ? read(doc, bin, p.indices).data : Uint32Array.from({ length: r.POSITION.count }, (_, i) => i);
    prims.push(r);
  }
  if (opt.kind === 'rack') prims = fineApart(doc, locksToDoors(doc, wholeLogo(doc, prims)));
  const mm = scales(doc), where = places(doc), before = prims.reduce((n, p) => n + p.indices.length / 3, 0);
  for (const p of prims) p.indices = simplify(p, mm.get(p.mesh) ?? 1000, opt.error * 0.15, 0);   // tiny steps only: quicker to look at
  step('light');
  prims = withoutHidden(prims.filter((p) => p.indices.length), doc, opt.kind === 'rack');
  step('seen');
  if (opt.crumbs) for (const p of prims) p.indices = crumbs(p, mm.get(p.mesh) ?? 1000, opt.crumbs);
  prims = prims.filter((p) => p.indices.length);
  // First only what costs nothing to the eye; then, if it is still too heavy, a little coarser, up to `error`.
  let lists = null, total = before;
  for (const e of [0.35, 0.6, 1].map((k) => k * opt.error)) {
    lists = prims.map((p) => {
      const c = opt.coarse && opt.coarse.groups.test(where.get(p.mesh).group) ? opt.coarse : null;
      if (p.fine) return simplify(p, mm.get(p.mesh) ?? 1000, opt.fine, 0, 0);
      return simplify(p, mm.get(p.mesh) ?? 1000, c ? (c.error * e) / opt.error : e, 0, (c ?? opt).normals);
    });
    total = lists.reduce((n, l) => n + l.length / 3, 0);
    if (total <= opt.triangles) break;
  }
  step('less');
  const kept = [];
  prims.forEach((p, i) => {
    if (!lists[i].length) return;
    const less = compact(p, lists[i]), hard = opt.coarse?.groups.test(where.get(p.mesh).group) && !p.textured;
    kept.push({ ...(hard ? reshade(less) : less), mesh: p.mesh, src: p.src, attributes: p.attributes });
  });

  // Lay the file out again.
  const out = structuredClone(doc), parts = [];
  let at = 0;
  out.accessors = []; out.bufferViews = [];
  const view = (buf, extra = {}) => {
    const pad = (4 - (at % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); at += pad; }
    out.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: buf.length, ...extra });
    parts.push(buf); at += buf.length;
    return out.bufferViews.length - 1;
  };
  const byMesh = new Map();
  for (const p of kept) {
    const attributes = {};
    for (const [name, a] of Object.entries(pick(p, Object.keys(p.attributes)))) {
      if (name === 'TEXCOORD_0' && !texturedMaterial(p.src.material)) continue;   // no picture on it: the places are dead weight
      const T = a.data.constructor, tight = a.n * T.BYTES_PER_ELEMENT, stride = Math.ceil(tight / 4) * 4, buf = Buffer.alloc(a.count * stride);
      const raw = Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength);
      for (let i = 0; i < a.count; i++) raw.copy(buf, i * stride, i * tight, (i + 1) * tight);
      const acc = { bufferView: view(buf, { target: 34962, ...(stride !== tight ? { byteStride: stride } : {}) }), componentType: a.componentType, count: a.count, type: a.type, ...(a.normalized ? { normalized: true } : {}) };
      if (name === 'POSITION') {
        acc.min = [Infinity, Infinity, Infinity]; acc.max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < a.count; i++) for (let k = 0; k < 3; k++) { const v = a.data[i * 3 + k]; if (v < acc.min[k]) acc.min[k] = v; if (v > acc.max[k]) acc.max[k] = v; }
      }
      out.accessors.push(acc);
      attributes[name] = out.accessors.length - 1;
    }
    const big = p.POSITION.count > 65535, list = big ? Uint32Array.from(p.indices) : Uint16Array.from(p.indices);
    out.accessors.push({ bufferView: view(Buffer.from(list.buffer), { target: 34963 }), componentType: big ? 5125 : 5123, count: list.length, type: 'SCALAR' });
    if (!byMesh.has(p.mesh)) byMesh.set(p.mesh, []);
    byMesh.get(p.mesh).push({ ...p.src, attributes, indices: out.accessors.length - 1 });
  }
  const meshAt = new Map();
  out.meshes = [];
  for (const [mi, primitives] of byMesh) { meshAt.set(mi, out.meshes.length); out.meshes.push({ ...doc.meshes[mi], primitives }); }
  for (const n of out.nodes) if (n.mesh != null) { if (meshAt.has(n.mesh)) n.mesh = meshAt.get(n.mesh); else delete n.mesh; }

  let web = false;
  for (const [i, img] of (doc.images ?? []).entries()) {
    const v = doc.bufferViews[img.bufferView], buf = Buffer.from(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    const small = await picture(buf, img.mimeType, opt.picture);
    out.images[i] = { ...pick(img, ['name']), mimeType: small.mime, bufferView: view(small.buf) };
    if (small.mime !== 'image/webp') continue;
    web = true;
    for (const t of out.textures ?? []) if (t.source === i) { delete t.source; t.extensions = { ...t.extensions, EXT_texture_webp: { source: i } }; }
  }
  if (web) for (const k of ['extensionsUsed', 'extensionsRequired']) out[k] = [...new Set([...(out[k] ?? []), 'EXT_texture_webp'])];
  if (at % 4) { parts.push(Buffer.alloc(4 - (at % 4))); at += 4 - (at % 4); }
  out.buffers = [{ byteLength: at }];
  out.asset = { version: '2.0' };
  delete out.extras;
  return { glb: writeGlb(out, parts), before, after: total, pieces: kept.length, steps };
}

const files = (from) => ({ src: path.join(path.resolve(from), 'packed'), to: path.join(ROOT, 'app', 'packed') });
const rowsOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'models.index.json'), 'utf8'));
const kb = (n) => (n / 1024).toFixed(0).padStart(5);

/** One model: read, shrink, write. Prints its row of the index for the process that asked. */
async function one(from, id) {
  const { src, to } = files(from), opt = MODELS[id], row = rowsOf(src).models.find((m) => m.id === id);
  if (!opt || !row) throw new Error(`${id}: not in the list, or not in the source folder.`);
  const got = readGlb(path.join(src, row.file)), was = zlib.gzipSync(got.bin).length, res = await shrink(got, opt);
  const desc = cleanDescription(JSON.parse(fs.readFileSync(path.join(src, row.desc), 'utf8')));
  fs.writeFileSync(path.join(to, 'models', `${id}.model.json`), JSON.stringify({ format: 'glb-base64', id, bytes: res.glb.length, data: res.glb.toString('base64') }));
  if (id === 'epc-m-hil-compatible-system') desc.dimensions_mm.front_projection ??= 42;      // its handles; the source leaves it out, and the depth rule needs it
  if (ON_SHELF.has(id)) desc.stands_on_shelf = true;
  if (ON_SHELF.has(id)) desc.dimensions_mm.height_overall ??= desc.dimensions_mm.height_body;
  const clean = { id, kind: opt.kind ?? row.kind, name: row.name, file: `models/${id}.model.json`, desc: `desc/${id}.json`, size_mm: row.size_mm, glb_bytes: res.glb.length, triangles: Math.round(res.after), pieces: res.pieces };
  const note = `${id.padEnd(52)} ${String(Math.round(res.before)).padStart(7)} -> ${String(Math.round(res.after)).padStart(6)} triangles  ${kb(was)} -> ${kb(zlib.gzipSync(res.glb).length)} KB  ${res.steps.join(' ')}`;
  fs.writeFileSync(path.join(to, 'desc', `${id}.json`), JSON.stringify(desc, null, 1) + '\n');
  process.stdout.write(JSON.stringify({ row: clean, note }));
}

async function main() {
  const [from, ...ids] = process.argv.slice(2);
  if (!from) throw new Error('Say which folder the models come from.');
  if (ids[0] === '--one') return one(from, ids[1]);
  // each model in a process of its own, several at a time
  const { to } = files(from), todo = ids.length ? ids : Object.keys(MODELS), rows = [], failed = [], queue = [...todo];
  const run = (id) => new Promise((done) => {
    const child = spawn(process.execPath, [process.argv[1], from, '--one', id], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.on('close', (code) => { if (code) failed.push(id); else { const r = JSON.parse(text); rows.push(r.row); console.log(r.note); } done(); });
  });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))) }, async () => { while (queue.length) await run(queue.shift()); }));
  const index = rowsOf(to);
  for (const id of todo) {
    const row = rows.find((r) => r.id === id), i = index.models.findIndex((m) => m.id === id);
    if (!row) continue;
    if (i >= 0) index.models[i] = row; else index.models.push(row);
  }
  fs.writeFileSync(path.join(to, 'models.index.json'), JSON.stringify(index, null, 1) + '\n');
  if (failed.length) { console.error('Failed: ' + failed.join(', ')); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
