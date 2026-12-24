// Everything around the rack: floor, contact shadows, the desk with a PC and
// two monitors, and the scale figure. Built from simple shapes in the app;
// generic and unbranded. Draw calls are kept low by merging per material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { textPlane, drawLabel } from './textures.js';

const RACK_HALF_W = 0.317;

// Desk and PC tower, in metres (glTF frame). The PC's network port, in the rack's
// millimetre frame (x right, y back, z up), is where PC cables end (cables.js).
const DESK = { X0: -1.88, X1: -0.63, Z0: -0.64, Z1: 0.08, TOP: 0.74 };
const PC = { x: DESK.X1 - 0.24, y: 0.215, z: (DESK.Z0 + DESK.Z1) / 2 - 0.04, w: 0.2, h: 0.43, d: 0.45 };
export const PC_PORT_MM = { x: Math.round(PC.x * 1000) + 40, y: Math.round(-(PC.z - PC.d / 2) * 1000) + 2, z: 330 };

function blob(w, d, opacity) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  r.addColorStop(0, `rgba(0,0,0,${opacity})`); r.addColorStop(0.55, `rgba(0,0,0,${opacity * 0.55})`); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.001;
  return m;
}

function box(w, h, d, x, y, z, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1)));
  return g;
}

function merged(list, material) {
  const m = new THREE.Mesh(mergeGeometries(list), material);
  list.forEach(g => g.dispose());
  return m;
}

/**
 * Desk left of the rack. The monitor pair turns toward `viewFrom` (the stock
 * camera position) so the screens read in the default view.
 */
async function fillDesk(desk, adapter, viewFrom, onChange) {
  const { X0, X1, Z0, Z1, TOP } = DESK;     // 1.25 x 0.72 m, 74 cm high
  const cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2;
  const wood = new THREE.MeshStandardMaterial({ color: 0xb9b2a8, roughness: 0.7, metalness: 0 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8b9097, roughness: 0.45, metalness: 0.6 });
  const plastic = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.55, metalness: 0.05 });

  desk.add(merged([box(X1 - X0, 0.03, Z1 - Z0, cx, TOP - 0.015, cz)], wood));
  desk.add(merged([
    box(0.04, TOP - 0.03, 0.6, X0 + 0.06, (TOP - 0.03) / 2, cz), box(0.04, TOP - 0.03, 0.6, X1 - 0.06, (TOP - 0.03) / 2, cz),
    box(X1 - X0 - 0.16, 0.08, 0.02, cx, TOP - 0.1, Z0 + 0.08),
  ], metal));

  // monitor rig: two 24" monitors side by side, toed in slightly, the pair facing the stock view
  const rig = new THREE.Vector3(cx + 0.05, TOP, Z0 + 0.22);
  const yaw = THREE.MathUtils.clamp(Math.atan2(viewFrom.x - rig.x, viewFrom.z - rig.z), -0.7, 0.7);
  const SW = 0.531, SH = 0.299, TOE = 0.17;           // 16:9 visible area, metres; toe-in radians
  const parts = [], screens = [], mons = [];
  const spec = await adapter.loadJSON('packed/scenery/screens/screens.json');
  const loader = new THREE.TextureLoader();
  const rigM = new THREE.Matrix4().compose(rig, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
  for (const [side, file] of [[-1, spec.left_monitor], [1, spec.right_monitor]]) {
    const a = -side * TOE;                                   // turn each inward
    const local = new THREE.Matrix4().makeRotationY(a);
    // position the monitor so its inner edge stays at the rig centre
    const off = new THREE.Vector3(side * (SW / 2 + 0.012), 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    local.setPosition(off);
    const M = new THREE.Matrix4().multiplyMatrices(rigM, local);
    mons.push({ M, side });
    const add = (g) => { g.applyMatrix4(M); parts.push(g); };
    add(box(SW + 0.024, SH + 0.034, 0.022, 0, 0.13 + SH / 2 + 0.008, 0));        // bezel and back
    add(box(SW * 0.5, SH * 0.5, 0.03, 0, 0.13 + SH / 2, -0.024));                 // back housing
    add(box(0.05, 0.16, 0.025, 0, 0.09, -0.04));                                  // neck
    add(box(0.22, 0.012, 0.17, 0, 0.006, -0.03));                                 // foot
    // the screen is dark until its picture arrives; the desk does not wait for it
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(SW, SH), new THREE.MeshStandardMaterial({
      color: 0x15171a, emissive: 0x000000, emissiveIntensity: 0.45, roughness: 0.35, metalness: 0 }));
    loader.loadAsync(adapter.assetURL('packed/scenery/screens/' + file)).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const m = sm.material;
      m.map = m.emissiveMap = tex; m.color.set(0xffffff); m.emissive.set(0xffffff); m.needsUpdate = true;
      onChange();
    }).catch((e) => console.warn('Screen picture not loaded:', e.message ?? e));
    sm.applyMatrix4(M);
    sm.position.add(new THREE.Vector3(0, 0.13 + SH / 2 + 0.008, 0.0115).applyMatrix4(new THREE.Matrix4().extractRotation(M)));
    sm.name = side < 0 ? 'Screen_Left' : 'Screen_Right';
    screens.push(sm);
  }
  // keyboard and mouse in front of the rig, same heading
  const kb = box(0.44, 0.022, 0.14, 0, 0.011, 0.36), ms = box(0.062, 0.034, 0.105, 0.33, 0.017, 0.37);
  kb.applyMatrix4(rigM); ms.applyMatrix4(rigM);
  parts.push(kb, ms);
  // tower PC on the floor under the right end
  parts.push(box(PC.w, PC.h, PC.d, PC.x, PC.y, PC.z));
  desk.add(merged(parts, plastic), ...screens, monitorCables(mons, TOP, Z0));
  const sh = blob(1.75, 1.2, 0.16); sh.position.set(cx, 0.001, cz); desk.add(sh);
}

/**
 * A video cable from each monitor to the PC: from behind the screen, down the
 * back of the stand, across the desk, over its back edge and into the PC's rear.
 * Scenery only, not a catalogue item.
 */
function monitorCables(mons, TOP, Z0) {
  const pcRear = PC.z - PC.d / 2;
  const geos = mons.map(({ M, side }) => {
    const at = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(M);
    const foot = at(0, 0.012, -0.135);
    const pts = [at(0, 0.21, -0.04), at(0, 0.12, -0.055), at(0, 0.03, -0.09), foot,
      new THREE.Vector3(foot.x, TOP + 0.007, (foot.z + Z0) / 2), new THREE.Vector3(foot.x, TOP + 0.006, Z0 + 0.02),
      new THREE.Vector3(foot.x, TOP - 0.04, Z0 - 0.02), new THREE.Vector3(foot.x * 0.5 + (PC.x + side * 0.05) * 0.5, PC.y + PC.h / 2 + 0.08, pcRear - 0.07),
      new THREE.Vector3(PC.x + side * 0.05, PC.y + PC.h / 2 - 0.06, pcRear - 0.04), new THREE.Vector3(PC.x + side * 0.05, PC.y + PC.h / 2 - 0.1, pcRear - 0.002)];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    return new THREE.TubeGeometry(curve, 96, 0.0028, 6, false);
  });
  const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.5, metalness: 0.05 }));
  geos.forEach(g => g.dispose());
  m.name = 'MonitorCables';
  return m;
}

/** Scale figure: the silhouette recoloured from the theme, its height marked beside it. */
async function fillFigure(fig, adapter, renderer) {
  const spec = await adapter.loadJSON('packed/scenery/tesla-silhouette.json');
  const img = new Image();
  img.src = adapter.assetURL('packed/scenery/' + spec.image);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-in';                  // keep the shape, colour it white
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;

  const H = spec.height_m, W = spec.width_m;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, toneMapped: false, side: THREE.DoubleSide });
  const person = new THREE.Mesh(new THREE.PlaneGeometry(W, H), mat);
  person.position.set(0, H / 2, 0);                        // anchor: bottom centre on the floor
  person.userData.castsShadow = true;                      // the cut-out figure throws a shadow like a body would
  fig.add(person);

  // dimension line: floor to head, with ticks, on the far side from the rack
  const lx = W / 2 + 0.07;
  const pts = [[lx, 0, 0], [lx, H, 0], [lx - 0.05, 0, 0], [lx + 0.05, 0, 0], [lx - 0.05, H, 0], [lx + 0.05, H, 0]]
    .map(p => new THREE.Vector3(...p));
  const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(
    [pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]]), new THREE.LineBasicMaterial({ toneMapped: false }));
  fig.add(line);
  const label = textPlane(0.36, 0.09, 1200, drawLabel('1.88 m', '#000'), renderer);
  label.position.set(lx + 0.11, H + 0.09, 0);             // above the top tick
  const back = label.clone();                                 // readable from behind too
  back.rotation.y = Math.PI;
  back.position.x = lx - 0.11;
  fig.add(label, back);
  const sh = blob(0.7, 0.35, 0.14); fig.add(sh);
  fig.position.set(RACK_HALF_W + 0.27 + W / 2, 0, 0.02);
  fig.userData.setTheme = (fg) => {
    mat.color.set(fg); line.material.color.set(fg);
    label.userData.redraw(drawLabel(`${H.toFixed(2)} m`, fg));
  };
}

/**
 * The floor is there at once. The desk and the figure are empty groups that fill themselves when their
 * files arrive (`ready`), so the rack never waits for them. `onChange` is called when something new can be seen.
 */
export function buildScenery(adapter, renderer, viewFrom, onChange = () => {}) {
  const group = new THREE.Group();
  const floorMat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.name = 'Floor';
  floor.userData.onlyCatches = true;        // shadows fall on it; it throws none (viewer.js)
  // the soft dark patches under rack, desk and figure only ground them now; the real shadows come from the main light (viewer.js)
  const rackShadow = blob(1.0, 1.0, 0.26); rackShadow.position.set(0, 0.001, -0.24);
  const desk = new THREE.Group(); desk.name = 'Desk';
  const figure = new THREE.Group(); figure.name = 'ScaleFigure';
  group.add(floor, rackShadow, desk, figure);
  let theme = null;
  const ready = Promise.all([fillDesk(desk, adapter, viewFrom, onChange), fillFigure(figure, adapter, renderer)])
    .then(() => { if (theme) figure.userData.setTheme(theme.label); onChange(); });
  return {
    group, desk, figure, rackShadow, ready,
    setTheme(t) { theme = t; floorMat.color.set(t.floor); figure.userData.setTheme?.(t.label); },
  };
}
