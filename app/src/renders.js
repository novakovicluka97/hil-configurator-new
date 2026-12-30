// Pictures of one unit for the product pictures (scripts/render.mjs), rendered from the same 3D models
// the rack uses: a straight front view and an angled view. A small renderer of
// its own (with its own lighting environment) keeps the main view untouched.
// Three views: angled (front three-quarter), straight front, and back (where
// the connectors, and on a HIL Connect the cards, are). A HIL Connect card on
// its own is angled from behind, where its connectors are (firstLook);
// each unit is rendered once and cached by `key`.
import * as THREE from 'three';
import { rackBox, toGLB } from './assembly.js';
import { firstLook } from './thumbs.js';
import { studioLight } from './viewer.js';

const W = 600, H = 400;
const cache = new Map();
let R = null, ENV = null;

function renderer() {
  if (R) return R;
  R = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.setPixelRatio(1);
  R.setSize(W, H, false);
  R.outputColorSpace = THREE.SRGBColorSpace;
  R.toneMapping = THREE.NeutralToneMapping;
  R.setClearColor(0x000000, 0);
  ENV = studioLight(R);
  return R;
}

/** The models reflect the studio light of the main view, which this renderer cannot read: metal came out nearly black. So each gets this renderer's own. */
function relight(o) {
  if (!o.isMesh || !o.material.envMap) return;
  o.material = o.material.clone();
  o.material.envMap = ENV;
}

/**
 * @param lib   the Library (templates)
 * @param parts [{model, pos: [x,y,z] mm, hide: [group names]}], or [{box, name}] for a plain rack box (box: a layout item's `generic`)
 * @param key   cache key (product + cards)
 * -> Promise<{angled, front, back}> data URLs, or null when nothing can be drawn
 */
export function renderThumbs(lib, parts, key) {
  if (!cache.has(key)) cache.set(key, draw(lib, parts).catch(() => null));
  return cache.get(key);
}

async function draw(lib, parts) {
  if (!parts?.length) return null;
  const r = renderer();
  const scene = new THREE.Scene();
  scene.environment = ENV;
  scene.environmentIntensity = 0.8;
  const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(2, 3, 4);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(-3, 1, 2);
  const look = firstLook(parts.every(p => p.model && lib.entries.get(p.model)?.kind === 'card') ? 'card' : null);
  const lamps = new THREE.Group(); lamps.add(key, fill); lamps.rotation.y = look.turn;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.7), lamps);
  const group = new THREE.Group();
  for (const p of parts) {
    if (p.box) { const b = rackBox(p.box, p.name, r); group.add(b.body, b.plate, b.label); continue; }
    const t = await lib.template(p.model);
    const obj = t.scene.clone(true);
    if (p.hide?.length) obj.traverse(o => { if (p.hide.includes(o.name)) o.visible = false; });
    obj.traverse(relight);
    obj.position.copy(toGLB(p.pos));
    group.add(obj);
  }
  scene.add(group);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  group.traverse(o => { if (o.isMesh && o.visible && isShown(o)) box.expandByObject(o); });
  if (box.isEmpty()) return null;
  const centre = box.getCenter(new THREE.Vector3()), radius = box.getBoundingSphere(new THREE.Sphere()).radius;
  const cam = new THREE.PerspectiveCamera(26, W / H, 0.005, 50);
  const shot = (dir) => {
    const d = new THREE.Vector3(...dir).normalize();
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.92;
    cam.position.copy(centre).addScaledVector(d, dist);
    cam.lookAt(centre);
    r.clear();
    r.render(scene, cam);
    return r.domElement.toDataURL('image/png');
  };
  // the back slightly from above and the side, so the connectors read with some depth
  const out = { angled: shot(look.from), front: shot([0, 0.06, 1]), back: shot([-0.3, 0.22, -1]) };
  scene.traverse(o => { if (o.isMesh && o.material?.map?.isCanvasTexture) o.material.map.dispose(); });
  return out;
}

function isShown(o) { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; }
