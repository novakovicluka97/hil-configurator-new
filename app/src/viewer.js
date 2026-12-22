// Renderer, camera, orbit controls, lighting, picking, view snapping and the
// frame-time meter. Knows nothing about racks or configurations.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ViewCube } from './gizmo.js';

export const STOCK_VIEW = {
  position: new THREE.Vector3(1.55, 1.65, 5.0),
  target: new THREE.Vector3(-0.2, 0.98, -0.1),
  // snapped views: whole rack, desk and figure in frame
  snapTarget: (view) => view === 'top' ? new THREE.Vector3(-0.3, 1.0, -0.2)
    : new THREE.Vector3(view === 'front' || view === 'back' ? -0.3 : 0, 1.0, -0.24),
  snapDist: (view) => view === 'top' ? 6.0 : 5.4,
};
const SNAP = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0.0001] };

export class Viewer {
  constructor(el, cubeEl) {
    this.el = el;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.autoClear = false;
    r.info.autoReset = false;
    el.append(r.domElement);

    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    pm.dispose();
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.7);
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(2.5, 4, 3.5);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-3, 2, -2.5);
    this.scene.add(hemi, key, fill);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
    const c = this.controls = new OrbitControls(this.camera, r.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minDistance = 0.35;
    c.maxDistance = 12;
    c.maxPolarAngle = Math.PI / 2 + 0.06;        // a little below the horizon, never under the floor
    c.screenSpacePanning = true;
    c.addEventListener('start', () => { this.anim = null; });

    this.cube = new ViewCube(r, cubeEl, v => this.snap(v));
    this.anim = null;
    this.stock = STOCK_VIEW;     // stock view of the current mode
    this.tickers = new Set();    // per-frame callbacks (animations), f(now)
    this.frames = [];          // [interval ms, cpu ms]
    this.last = performance.now();
    this.onPick = () => {};
    this.pickables = [];
    this._pointer();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.reset(false);
    r.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole scene in view on tall, narrow screens
    this.camera.fov = w / h < 0.9 ? 52 : 38;
    this.camera.updateProjectionMatrix();
  }

  setBackground(color) { this.scene.background = new THREE.Color(color); this.scene.fog = new THREE.Fog(color, 8, 18); }

  reset(animate = true) {
    const s = this.stock, target = s.target.clone(), off = s.position.clone().sub(target);
    // a wide scene (fitAspect: the narrowest screen shape it fills) on a narrower screen: step back until its width fits again
    if (s.fitAspect) {
      const half = (deg) => Math.tan(THREE.MathUtils.degToRad(deg / 2));
      off.multiplyScalar(Math.max(1, (s.fitAspect * half(38)) / (this.camera.aspect * half(this.camera.fov))));
    }
    this._go(target.clone().add(off), target, animate);
  }

  /** Switch to another mode's stock view (and its snap framing). */
  setStock(stock, animate = true) { this.stock = stock; this.reset(animate); }

  snap(view) {
    const d = SNAP[view]; if (!d) return;
    const target = this.stock.snapTarget(view), dist = this.stock.snapDist(view);
    this._go(target.clone().add(new THREE.Vector3(...d).normalize().multiplyScalar(dist)), target, true);
  }

  _go(pos, target, animate) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduce) {
      this.camera.position.copy(pos); this.controls.target.copy(target); this.anim = null; this.controls.update(); return;
    }
    const t0 = this.controls.target.clone(), o0 = this.camera.position.clone().sub(t0);
    const o1 = pos.clone().sub(target);
    const q = new THREE.Quaternion().setFromUnitVectors(o0.clone().normalize(), o1.clone().normalize());
    this.anim = { start: performance.now(), dur: 550, t0, o0, o1, target, q, r0: o0.length(), r1: o1.length() };
  }

  _step(now) {
    const a = this.anim; if (!a) return;
    let k = Math.min(1, (now - a.start) / a.dur); k = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const q = new THREE.Quaternion().slerp(a.q, k);
    const off = a.o0.clone().normalize().applyQuaternion(q).multiplyScalar(a.r0 + (a.r1 - a.r0) * k);
    this.controls.target.lerpVectors(a.t0, a.target, k);
    this.camera.position.copy(this.controls.target).add(off);
    if (k >= 1) { this.camera.position.copy(a.target).add(a.o1); this.anim = null; }
  }

  _pointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointerup', e => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 6 && performance.now() - down.t < 600) this.onPick(this.pick(e.clientX, e.clientY));
      down = null;
    });
  }

  /** Item index under the pointer, {cable: index} for a cable, or -1. */
  pick(cx, cy) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    const hits = ray.intersectObjects(this.pickables.filter(o => o.visible), false);
    for (const h of hits) {
      if (h.object.userData.cable != null) return { cable: h.object.userData.cable };
      if (h.object.userData.items && h.instanceId != null) return h.object.userData.items[h.instanceId];
      if (h.object.userData.item != null) return h.object.userData.item;
      if (h.object.userData.blocks) return -1;
    }
    return -1;
  }

  frame() {
    const now = performance.now();
    this._step(now);
    for (const f of this.tickers) f(now);
    this.controls.update();
    const t0 = performance.now();
    const R = this.renderer;
    R.info.reset();
    R.clear();
    R.render(this.scene, this.camera);
    this.lastCalls = R.info.render.calls;
    this.lastTriangles = R.info.render.triangles;
    this.cube.render(this.camera, this.controls.target, R.domElement.getBoundingClientRect());
    const cpu = performance.now() - t0;
    this.frames.push([now - this.last, cpu]);
    if (this.frames.length > 240) this.frames.shift();
    this.last = now;
  }

  /**
   * A still picture of the scene from `pos`, looking at `target`: {url (JPEG data URL), w, h}.
   * Drawn at its own size in one go, then the view on screen is put back before the browser paints.
   */
  shot(pos, target, w = 1200, h = 1000) {
    const R = this.renderer, size = R.getSize(new THREE.Vector2()), ratio = R.getPixelRatio();
    const cam = this.camera.clone();
    cam.fov = 38; cam.aspect = w / h;
    cam.position.copy(pos); cam.lookAt(target); cam.updateProjectionMatrix();
    let url;
    try {
      R.setPixelRatio(1); R.setSize(w, h, false);
      R.clear(); R.render(this.scene, cam);
      url = R.domElement.toDataURL('image/jpeg', 0.88);
    } finally {
      R.setPixelRatio(ratio); R.setSize(size.x, size.y, false);
      R.clear(); R.render(this.scene, this.camera);
    }
    return { url, w, h };
  }

  /** Draw calls of the main scene and recent frame timing. */
  stats() {
    const f = this.frames.slice(1), n = f.length || 1;
    const avg = f.reduce((s, x) => s + x[0], 0) / n, cpu = f.reduce((s, x) => s + x[1], 0) / n;
    const worst = f.reduce((m, x) => Math.max(m, x[0]), 0);
    return { pieces: this.lastCalls, triangles: this.lastTriangles, frameMs: avg, fps: 1000 / avg, cpuMs: cpu, worstMs: worst,
      width: this.el.clientWidth, height: this.el.clientHeight, dpr: this.renderer.getPixelRatio() };
  }
}
