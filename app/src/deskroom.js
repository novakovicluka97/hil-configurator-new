// What stands on and around the desk and is not for sale: the table, the laptop, the small network switch,
// and the wooden risers between two HIL devices. desk.js decides where things go; here they are only made.
// Metres, glTF frame: x right, y up, z to the front.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const mat = (color, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
export function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
export function merged(list, material, name) {
  const m = new THREE.Mesh(mergeGeometries(list), material);
  list.forEach((g) => g.dispose());
  if (name) m.name = name;
  return m;
}
function blob(w, d, opacity) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  r.addColorStop(0, `rgba(0,0,0,${opacity})`); r.addColorStop(0.55, `rgba(0,0,0,${opacity * 0.55})`); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.001;
  return m;
}

// ---------- wood ----------

/** The same "random" numbers every time, so the table looks the same on every visit. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/**
 * Oak in long glued strips, the grain running along x. One picture covers `W` x `H` metres (`px` dots each) and repeats, counted from x = `from`.
 * light, dark: the two ends of the colour of the strips. grain: how strong the lines are.
 */
function wood({ light, dark, grain, strip, seed, W, H, px = 640, from = 0 }) {
  const c = document.createElement('canvas'); c.width = W * px; c.height = H * px;
  const g = c.getContext('2d'), rnd = dice(seed), a = new THREE.Color(light), b = new THREE.Color(dark), rows = Math.round(H / strip), rh = c.height / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * c.width * 0.4;
    while (x < c.width) {
      const len = c.width * (0.4 + rnd() * 0.45), k = rnd();
      g.save(); g.beginPath(); g.rect(x, r * rh, len, rh + 1); g.clip();
      g.fillStyle = `#${a.clone().lerp(b, k * 0.5).getHexString(THREE.SRGBColorSpace)}`; g.fillRect(x, r * rh, len, rh + 1);
      const wave = 1 + rnd() * 3, at = rnd() * 6;
      for (let n = 0; n < 15; n++) {
        const y = (r + rnd()) * rh;
        g.strokeStyle = `rgba(74,44,18,${grain * (0.25 + rnd() * 0.75)})`; g.lineWidth = 0.6 + rnd() * 1.5;
        g.beginPath(); for (let q = 0; q <= len; q += 24) g.lineTo(x + q, y + Math.sin(at + q / 190 + n * 0.35) * wave); g.stroke();
      }
      g.fillStyle = `rgba(60,36,16,${grain * 0.9})`; g.fillRect(x + len - 1, r * rh, 1, rh);
      g.restore();
      x += len;
    }
    g.fillStyle = `rgba(60,36,16,${grain * 0.7})`; g.fillRect(0, r * rh, c.width, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / W, 1 / H); t.offset.x = -from / W;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.62 });
}

/** The grain follows the board: along the top, and down the legs of a riser. `legX`: from here outward it is a leg. */
function grainUV(g, legX = Infinity) {
  const P = g.attributes.position, N = g.attributes.normal, uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = Math.abs(N.getX(i)), ny = Math.abs(N.getY(i)), nz = Math.abs(N.getZ(i));
    const [u, v] = nz > 0.6 ? (Math.abs(x) > legX ? [y, x] : [x, y]) : nx > ny ? [y, z] : [x, z];
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

let oak = null;
/**
 * A small wooden bench that goes over a HIL device and carries the next one. It only makes room for what is plugged in, so it has no
 * part number. w, d: outside width and depth; h: height of its top; t: thickness. It stands on y = 0, its front edge at z = 0.
 */
export function riser(w, h, d, t = 0.016) {
  oak ??= wood({ light: 0xc6935a, dark: 0xa8733f, grain: 0.3, strip: 0.045, seed: 41, W: 0.9, H: 0.36 });
  const R = 0.016, r = R - t * 0.6, x = w / 2, s = new THREE.Shape();
  s.moveTo(-x, 0); s.lineTo(-x, h - R); s.absarc(-x + R, h - R, R, Math.PI, Math.PI / 2, true); s.lineTo(x - R, h); s.absarc(x - R, h - R, R, Math.PI / 2, 0, true); s.lineTo(x, 0);
  s.lineTo(x - t, 0); s.lineTo(x - t, h - t - r); s.absarc(x - t - r, h - t - r, r, 0, Math.PI / 2, false); s.lineTo(-x + t + r, h - t); s.absarc(-x + t + r, h - t - r, r, Math.PI / 2, Math.PI, false); s.lineTo(-x + t, 0); s.closePath();
  const b = 0.0012, g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 8 });
  g.translate(0, 0, -d + b);
  const m = new THREE.Mesh(grainUV(g, x - t - 0.001), oak);
  m.name = 'Riser';
  return m;
}

// ---------- the table ----------

let light = null, dark = null;
/** The table of this size: { X0, X1, Z0, Z1, TOP }. Made anew when it grows; the wood and the steel are kept. `userData.dispose` frees its shapes. */
export function table({ X0, X1, Z0, Z1, TOP }) {
  const g = new THREE.Group(); g.name = 'LabDesk';
  const W = X1 - X0, D = Z1 - Z0, cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2, T = 0.03;
  light ??= wood({ light: 0xe6d6bb, dark: 0xd6bf9b, grain: 0.15, strip: 0.14, seed: 7, W: 2.6, H: 0.7, px: 520, from: -1.37 });      // wider or deeper than this, the picture repeats
  dark ??= mat(0x2d2f33, 0.55, 0.35);
  // the top: a board with round corners and softened edges
  const rc = 0.022, b = 0.004, s = new THREE.Shape(), hx = W / 2, hz = D / 2;
  s.moveTo(-hx + rc, -hz); s.lineTo(hx - rc, -hz); s.absarc(hx - rc, -hz + rc, rc, -Math.PI / 2, 0, false); s.lineTo(hx, hz - rc); s.absarc(hx - rc, hz - rc, rc, 0, Math.PI / 2, false);
  s.lineTo(-hx + rc, hz); s.absarc(-hx + rc, hz - rc, rc, Math.PI / 2, Math.PI, false); s.lineTo(-hx, -hz + rc); s.absarc(-hx + rc, -hz + rc, rc, Math.PI, Math.PI * 1.5, false);
  const top = new THREE.ExtrudeGeometry(s, { depth: T - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 3, curveSegments: 6 });
  top.rotateX(Math.PI / 2); top.translate(cx, TOP - b, cz);
  const topMesh = new THREE.Mesh(grainUV(top), light);
  topMesh.name = 'DeskTop';
  // the frame: closed steel legs at both ends and in the middle, a beam under the top, and a tray for the cables at the back
  const steel = [], H = TOP - T, w = 0.06, k = 0.028, zf = Z1 - 0.09, zb = Z0 + 0.09;
  for (const x of [X0 + 0.16, cx, X1 - 0.16]) {
    steel.push(box(w, H - 0.012, k, x, (H + 0.012) / 2, zf), box(w, H - 0.012, k, x, (H + 0.012) / 2, zb), box(w, k, zf - zb, x, H - k / 2, cz), box(w, k, zf - zb, x, 0.012 + k / 2, cz));
    for (const z of [zf, zb]) steel.push(box(0.045, 0.012, 0.045, x, 0.006, z));
  }
  steel.push(box(W - 0.36, 0.05, 0.025, cx, H - 0.026, Z0 + 0.2), box(W - 0.36, 0.05, 0.025, cx, H - 0.026, Z1 - 0.2));
  steel.push(box(W - 0.5, 0.003, 0.11, cx, H - 0.12, Z0 + 0.15), box(W - 0.5, 0.07, 0.003, cx, H - 0.085, Z0 + 0.205), box(W - 0.5, 0.07, 0.003, cx, H - 0.085, Z0 + 0.095));
  g.add(topMesh, merged(steel, dark, 'DeskFrame'));
  const sh = blob(W * 1.25, D * 1.6, 0.13); sh.position.set(cx, 0.001, cz); g.add(sh);     // faint: the real shadow comes from the main light
  g.userData.dispose = () => { g.removeFromParent(); for (const m of g.children) m.geometry.dispose(); sh.material.map.dispose(); sh.material.dispose(); };
  return g;
}

/** The laptop with Schematic Editor on its screen. at: { x, z, yaw }. -> { obj, port(): where its cable goes in now, out: the way it leaves } */
export async function laptop(adapter, TOP, at) {
  const w = 0.34, d = 0.235, alu = mat(0xa9adb3, 0.4, 0.5), dark = mat(0x26292d, 0.55, 0.05), lap = new THREE.Group();
  lap.name = 'Laptop';
  const spec = await adapter.loadJSON('packed/scenery/screens/screens.json');
  const tex = await new THREE.TextureLoader().loadAsync(adapter.assetURL('packed/scenery/screens/' + spec.left_monitor));
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  lap.add(merged([box(w, 0.017, d, 0, 0.0085, 0)], alu), merged([box(w - 0.04, 0.002, 0.11, 0, 0.0175, -0.02), box(0.1, 0.002, 0.06, 0, 0.0175, 0.08)], dark));
  const lid = new THREE.Group();
  lid.position.set(0, 0.017, -d / 2);
  lid.rotation.x = -THREE.MathUtils.degToRad(15);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.175), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.5 }));
  screen.position.set(0, 0.118, 0.0003); screen.name = 'LaptopScreen';
  lid.add(merged([box(w, 0.225, 0.007, 0, 0.1125, -0.0035)], alu), screen);
  lap.add(lid);
  lap.position.set(at.x, TOP, at.z); lap.rotation.y = at.yaw;
  lap.updateMatrixWorld(true);
  return { obj: lap, port: () => { lap.updateMatrixWorld(true); return new THREE.Vector3(w / 2 + 0.004, 0.009, -0.07).applyMatrix4(lap.matrixWorld); }, out: new THREE.Vector3(1, 0, 0).applyQuaternion(lap.quaternion) };
}

/** The visitor's own small network switch, shown when more than one HIL device is on the desk. at: { x, z, w, h, d } */
export function networkSwitch(TOP, at) {
  const sw = new THREE.Group(), jacks = [];
  sw.name = 'NetworkSwitch';
  for (let k = 0; k < 5; k++) jacks.push(box(0.016, 0.012, 0.004, -0.06 + k * 0.026, at.h / 2, -at.d / 2 - 0.001), box(0.004, 0.004, 0.002, -0.06 + k * 0.026, at.h * 0.8, at.d / 2 + 0.001));
  sw.add(merged([box(at.w, at.h, at.d, 0, at.h / 2, 0)], mat(0x30343a, 0.5, 0.2)), merged(jacks, mat(0x111214, 0.6)));
  sw.position.set(at.x, TOP, at.z);
  sw.visible = false;
  return sw;
}
