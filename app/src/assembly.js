// Layout -> three.js objects. The rack is one cloned model (its doors and side panels move, see rackdoors.js);
// every other model is loaded once and drawn as instances: a few InstancedMeshes
// per model (its pieces joined by look, see join.js), each holding every placement of that model in the rack.
import * as THREE from 'three';
import { Library } from './library.js';
import { SHADE } from './look.js';
import { hingeSides, hingeBackDoor } from './rackdoors.js';
import { textPlane, drawDoorText, drawFrontText, drawLabel } from './textures.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

// Every unit carries a colour that its own colours are multiplied with: white (as it is) or grey (dimmed, while another unit is selected).
const AS_IS = new THREE.Color(1, 1, 1), DIMMED = new THREE.Color(SHADE, SHADE, SHADE);

/** FreeCAD millimetres (x right, y back, z up) -> glTF metres (x right, y up, z front). */
export const toGLB = ([x, y, z]) => new THREE.Vector3(x / 1000, z / 1000, -y / 1000);

export async function buildRack(layout, lib, renderer, testbedName) {
  const t = await lib.template(layout.rack.model);
  const root = t.scene.clone(true);           // shares geometry and materials with the template
  const door = root.getObjectByName('Door');
  const d = layout.rack.desc;
  const mark = d.markings.find(m => m.name === 'door_text');
  let doorText = null;
  if (door && mark) {
    const [x0, x1] = mark.rect_mm.x, [z0, z1] = mark.rect_mm.z;
    const w = (x1 - x0) / 1000, h = (z1 - z0) / 1000;
    doorText = textPlane(w, h, 4000, drawDoorText(testbedName), renderer);
    const p = toGLB([(x0 + x1) / 2, mark.plane.y - 0.4, (z0 + z1) / 2]);
    root.updateMatrixWorld(true);
    doorText.position.copy(door.worldToLocal(p));   // closed door: rack frame -> door frame
    doorText.renderOrder = 2;
    door.add(doorText);
  }
  return { root, door, doorText, sides: hingeSides(root, d), backDoor: hingeBackDoor(root, t) };
}

/** A third-party unit without a model: one generic rack box with its name on the front. `g`: a layout item's `generic`. */
export function rackBox(g, name, renderer) {
  const h = (g.units * g.pitch - 0.8) / 1000, y = (g.z0 + 0.4) / 1000 + h / 2, d = (g.depth - 3) / 1000;
  const mat = new THREE.MeshStandardMaterial({ color: g.colour, roughness: 0.55, metalness: 0.25 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.44, h, d), mat);
  body.position.set(0, y, -0.003 - d / 2);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.4826, h, 0.003), mat);
  plate.position.set(0, y, -0.0015);
  const c = new THREE.Color(g.colour), light = c.r * 0.3 + c.g * 0.59 + c.b * 0.11 > 0.5;
  const lh = Math.min(0.016, h * 0.45);
  const label = textPlane(0.36, lh, 4000, drawLabel(name, light ? '#414042' : '#ffffff'), renderer);
  label.position.set(0, y, 0.0004);
  label.renderOrder = 2;
  return { body, plate, label, mat };
}

export async function buildItems(layout, lib, renderer) {
  const group = new THREE.Group();
  const perModel = new Map();          // model id -> [{pos, hide, item}]
  for (const item of layout.items) {
    for (const part of item.parts) {
      if (!perModel.has(part.model)) perModel.set(part.model, []);
      perModel.get(part.model).push({ pos: toGLB(part.pos), hide: part.hide, item: item.index, still: !!part.still });
    }
  }
  // without one of the app's own models something is wrong with the page. One broken upload must not take the whole rack along
  const load = (id) => lib.template(id).catch((e) => { if (!lib.entries.get(id)?.uploaded) throw e; console.warn(`Rack: ${id} has no usable 3D model.`, e); perModel.delete(id); });
  const templates = new Map(await Promise.all([...perModel.keys()].map(async id => [id, await load(id)])));

  const pickables = [], instanced = [], plain = [];
  const base = new THREE.Matrix4();
  for (const [id, places] of perModel) {
    const t = templates.get(id);
    // placements that hide the same groups share their meshes
    const sets = new Map();
    for (const p of places) { const k = [...p.hide].sort().join('|'); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(p); }
    for (const use of sets.values()) {
      for (const part of t.drawParts(use[0].hide)) {
        const im = new THREE.InstancedMesh(part.geometry, part.material, use.length);
        const items = new Int32Array(use.length);
        use.forEach((p, i) => {
          im.setMatrixAt(i, base.makeTranslation(p.pos.x, p.pos.y, p.pos.z));
          im.setColorAt(i, AS_IS);          // from the start, so the first selection does not rebuild the drawing program
          items[i] = p.item;
        });
        im.instanceMatrix.needsUpdate = true;
        instanced.push(im);
        im.computeBoundingSphere();
        im.computeBoundingBox();
        im.userData.items = items;
        im.userData.still = use.map((p) => p.still);
        im.name = `${id}/${part.name}`;
        if (part.material.transparent) im.renderOrder = 1;
        group.add(im);
        pickables.push(im);
      }
    }
  }

  // HIL Connect front text, drawn per configuration
  for (const item of layout.items) {
    if (!item.frontText) continue;
    const w = 0.13, h = 0.008, ppm = 16000;            // 130 x 8 mm; baseline 2 mm above the bottom
    const plane = textPlane(w, h, ppm, drawFrontText(item.frontText.text, 0.0043 * ppm, h * ppm - 0.002 * ppm), renderer);
    const p = toGLB(item.frontText.pos);
    plane.position.set(p.x + w / 2, p.y - 0.002 + h / 2, p.z + 0.0004);
    plane.userData.item = item.index;
    plane.renderOrder = 2;
    group.add(plane);
    pickables.push(plane);
  }

  // third-party units without a model: one generic rack box, its name on the front
  const genericBoxes = new Map();
  for (const item of layout.items) {
    const g = item.generic;
    if (!g) continue;
    const { body, plate, label, mat } = rackBox(g, item.name, renderer);
    plain.push({ item: item.index, mat, colour: mat.color.clone() });
    for (const m of [body, plate, label]) { m.userData.item = item.index; group.add(m); pickables.push(m); }
    genericBoxes.set(item.index, new THREE.Box3().setFromObject(body).union(new THREE.Box3().setFromObject(plate)));
  }

  // one box per item, for the highlight
  const boxes = new Map(genericBoxes);
  for (const item of layout.items) {
    if (item.generic) continue;
    const box = new THREE.Box3();
    for (const part of item.parts) {
      const b = Library.box(templates.get(part.model), part.hide);
      const p = toGLB(part.pos);
      box.union(b.translate(p));
    }
    boxes.set(item.index, box);
  }
  return {
    group, pickables, boxes,
    /** Dim every unit but these (one item index, or a Set of them: an empty one dims all), or none (null). What stands out keeps its own colours. */
    dim(lit = null) {
      const keep = lit instanceof Set ? lit : new Set(lit != null && lit >= 0 ? [lit] : []), on = lit instanceof Set || keep.size > 0;
      for (const im of instanced) {
        const items = im.userData.items;
        for (let i = 0; i < items.length; i++) im.setColorAt(i, on && !keep.has(items[i]) ? DIMMED : AS_IS);
        im.instanceColor.needsUpdate = true;
      }
      for (const p of plain) p.mat.color.copy(p.colour).multiplyScalar(on && !keep.has(p.item) ? DIMMED.r : 1);
    },
    /**
     * A unit that was just added slides in from the front. -> a step function for the view: f(now) is true while it moves.
     * Only the pieces of that unit move; they end exactly where they were built. A shelf slides out and in the same way, but its ears stay (layout.js, `still`).
     */
    slideIn(index, ms = 340, from = 0.3) {
      const parts = [], m = new THREE.Matrix4();
      for (const im of instanced) {
        const items = im.userData.items;
        for (let i = 0; i < items.length; i++) if (items[i] === index && !im.userData.still[i]) { im.getMatrixAt(i, m); parts.push({ im, i, home: m.clone() }); }
      }
      const singles = group.children.filter((o) => !o.isInstancedMesh && o.userData.item === index).map((o) => ({ o, z: o.position.z }));
      if (!parts.length && !singles.length) return null;
      const t0 = performance.now(), touched = new Set(parts.map((p) => p.im));
      const put = (off) => {
        for (const p of parts) { m.copy(p.home); m.elements[14] += off; p.im.setMatrixAt(p.i, m); }
        for (const im of touched) im.instanceMatrix.needsUpdate = true;
        for (const s of singles) s.o.position.z = s.z + off;
      };
      put(from);
      return (now) => {
        const k = Math.min(1, (now - t0) / ms);
        put(from * (1 - k) ** 3);                 // fast at first, settling at the end
        return k < 1;
      };
    },
  };
}

export function disposeItems(built) {
  if (!built) return;
  built.group.traverse(o => {
    if (o.isInstancedMesh) o.dispose();
    else if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); }
  });
  built.group.removeFromParent();
}

/** Accent box around the selected item: a thick outline (width in screen pixels) and a faint fill. */
export function highlightBox(color, width = 3) {
  const g = new THREE.Group();
  const fill = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.06, depthWrite: false, toneMapped: false }));
  const edges = new LineSegments2(new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1))),
    new LineMaterial({ color, linewidth: width, toneMapped: false }));
  fill.renderOrder = edges.renderOrder = 3;
  g.add(fill, edges);
  g.visible = false;
  g.userData.show = (box) => {
    if (!box) { g.visible = false; return; }
    const s = box.getSize(new THREE.Vector3()).addScalar(0.008), c = box.getCenter(new THREE.Vector3());
    g.position.copy(c); g.scale.copy(s); g.visible = true;
  };
  g.userData.setColor = (c) => { fill.material.color.set(c); edges.material.color.set(c); };
  return g;
}
