// Everything around the rack: floor, contact shadows, the desk with a PC and
// two monitors. Built from simple shapes in the app;
// generic and unbranded. Draw calls are kept low by merging per material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const RACK_HALF_W = 0.317;            // of a 60 cm wide rack; a wider one pushes the desk aside (setRack)

// Desk and PC tower, in metres (glTF frame). The PC's network port, in the rack's
// millimetre frame (x right, y back, z up), is where PC cables end (cables.js).
const DESK = { X0: -1.88, X1: -0.63, Z0: -0.64, Z1: 0.08, TOP: 0.74 };
const PC = { x: DESK.X1 - 0.24, y: 0.215, z: (DESK.Z0 + DESK.Z1) / 2 - 0.04, w: 0.2, h: 0.43, d: 0.45 };
// The visitor's own network switch: eight sockets in a row on its back, more rows when the setup needs them.
const NET = { x: -0.745, z: -0.36, w: 0.17, d: 0.1, cols: 8, step: 0.0165, row: 0.017 };
const netRows = (ports) => Math.max(1, Math.ceil(ports / NET.cols));
/** Where the things beside the rack take a network cable, for planCables, in the rack's millimetres. `over`: where the bundle goes over the desk's back edge. */
export function deskPorts(shift = 0) {
  const mm = (x) => (x - shift) * 1000;
  return {
    pc: { x: Math.round(mm(PC.x)) + 40, y: Math.round(-(PC.z - PC.d / 2) * 1000) + 2, z: 330 },
    over: { x: mm(NET.x) + 20, y: -DESK.Z0 * 1000, z: DESK.TOP * 1000 },
    switchPort: (i) => [mm(NET.x + ((i % NET.cols) - (NET.cols - 1) / 2) * NET.step), -(NET.z - NET.d / 2) * 1000 + 2, (DESK.TOP + 0.014 + Math.floor(i / NET.cols) * NET.row) * 1000],
  };
}
/** How far the desk moves left for this rack, in metres: beside a wider rack, and clear of an open side panel (`reach`: how far it stands out). */
export function deskShift(rackDesc, reach = 0) {
  const half = rackDesc.outer_mm.width / 2000;
  return Math.max(half - RACK_HALF_W, reach ? half + reach + 0.1 + DESK.X1 : 0);
}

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

/** The visitor's own network switch on the desk, with room for `ports` cables. Scenery only: it is not in the parts list as a product. */
function netSwitch(ports) {
  const rows = netRows(ports), h = 0.011 + rows * NET.row, jacks = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < NET.cols; c++) {
    jacks.push(box(0.0125, 0.0135, 0.002, NET.x + (c - (NET.cols - 1) / 2) * NET.step, DESK.TOP + 0.014 + r * NET.row, NET.z - NET.d / 2 - 0.0005));
    jacks.push(box(0.004, 0.003, 0.002, NET.x + (c - (NET.cols - 1) / 2) * NET.step, DESK.TOP + 0.014 + r * NET.row, NET.z + NET.d / 2 + 0.0005));     // a small light on the front for each
  }
  const g = new THREE.Group(); g.name = 'NetworkSwitch';
  g.add(merged([box(NET.w, h, NET.d, NET.x, DESK.TOP + h / 2, NET.z)], new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.5, metalness: 0.2 })),
    merged(jacks, new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.5, metalness: 0.2 })));
  return g;
}

/**
 * The floor is there at once. The desk is an empty group that fills itself when its
 * files arrive (`ready`), so the rack never waits for it. `onChange` is called when something new can be seen.
 */
export function buildScenery(adapter, viewFrom, onChange = () => {}) {
  const group = new THREE.Group();
  const floorMat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.name = 'Floor';
  floor.userData.onlyCatches = true;        // shadows fall on it; it throws none (viewer.js)
  // the soft dark patches under rack and desk only ground them now; the real shadows come from the main light (viewer.js)
  const rackShadow = blob(1.0, 1.0, 0.26); rackShadow.position.set(0, 0.001, -0.24);
  const desk = new THREE.Group(); desk.name = 'Desk';
  group.add(floor, rackShadow, desk);
  const ready = fillDesk(desk, adapter, viewFrom, onChange).then(() => onChange());
  let net = null, netFor = 0;
  return {
    group, desk, rackShadow, ready,
    /** Make room for this rack: the desk `shift` metres to the left (deskShift), the soft shadow under it. */
    setRack(rackDesc, shift) {
      const half = rackDesc.outer_mm.width / 2000, y = rackDesc.footprint_mm.y;
      desk.position.x = -shift;
      rackShadow.scale.set(half / RACK_HALF_W, (y[1] - y[0]) / 634, 1);
      rackShadow.position.z = -(y[0] + y[1]) / 2000 - 0.03;
    },
    /** The visitor's own network switch with room for `ports` cables; 0: none. */
    setSwitch(ports) {
      const rows = ports ? netRows(ports) : 0;
      if (rows === netFor) return;
      net?.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      net?.removeFromParent();
      netFor = rows;
      net = rows ? netSwitch(ports) : null;
      if (net) desk.add(net);
    },
    setTheme(t) { floorMat.color.set(t.floor); },
  };
}
