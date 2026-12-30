// Renderer, camera, orbit controls, lighting, picking, view snapping and the
// frame-time meter. Knows nothing about racks or configurations.
//
// The view draws only when something changed. A picture is drawn after a click, a key, a camera move,
// a resize, or when some code asks for it (redraw() in redraw.js). While the camera glides or an animation
// runs it keeps drawing; then it rests and uses no processor or graphics time at all.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ViewCube } from './gizmo.js';
import { onRedraw } from './redraw.js';
import { setStudio } from './look.js';

/** After a click or key the view keeps drawing this many pictures: what the click set off (a model from memory, a picture being decoded) lands within them. */
const AFTER_INPUT = 20;
/** A sharp screen draws up to 4 times the pixels. If turning the view gets slower than this (ms per picture), sharpness steps down while it moves. */
const SLOW_MS = 26;

// The start view of rack mode: straight from the front, close enough that the rack fills most of the height, on any
// screen at least `fitAspect` wide. On a narrower screen the camera steps back until rack and dimensions fit (reset()).
// It is the same view as a click on "Front" of the view cube.
export const STOCK_VIEW = {
  position: new THREE.Vector3(0, 1.0, 3.86),
  target: new THREE.Vector3(0, 1.0, -0.24),
  fitAspect: 0.55,
  snapTarget: () => new THREE.Vector3(0, 1.0, -0.24),
  snapDist: (view) => view === 'top' ? 4.8 : view === 'left' || view === 'right' ? 3.8 : 4.1,
};
// The same while the desk is shown: the view cube's views take in the whole desk too.
export const STOCK_VIEW_WITH_DESK = {
  ...STOCK_VIEW,
  position: new THREE.Vector3(-0.15, 1.0, 3.86),
  target: new THREE.Vector3(-0.15, 1.0, -0.24),
  fitAspect: 1.3,
  snapTarget: (view) => new THREE.Vector3(view === 'left' || view === 'right' ? 0 : -0.15, 1.0, view === 'top' ? -0.2 : -0.24),
};
const SNAP = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0.0001] };
const half = (deg) => Math.tan(THREE.MathUtils.degToRad(deg / 2));

/**
 * The light the scene reflects: a small photo studio, built from bright panels and baked once at the start.
 * A big soft light above, a key box at the front, tall strips at the sides. Metal, paint and the glass door
 * show them as long, clean highlights. It costs nothing per picture.
 */
export function studioLight(renderer) {
  const studio = new THREE.Scene(), set = new THREE.Group();
  set.position.y = -1.2;                        // the studio is seen from chest height
  studio.add(set);
  const glow = (v) => new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v), side: THREE.DoubleSide });
  const panel = (w, h, at, toward, v) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow(v)); m.position.set(...at); m.lookAt(...toward); set.add(m); };
  const room = new THREE.Mesh(new THREE.BoxGeometry(26, 14, 26), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.36, 0.38, 0.41), side: THREE.BackSide }));
  room.position.y = 7;
  set.add(room);
  panel(26, 26, [0, 0.02, 0], [0, 5, 0], 0.55);            // the floor throws some light back up
  panel(9, 9, [0, 9, 0.5], [0, 0, 0.5], 3.0);              // big soft light above
  panel(5, 3.4, [3.4, 3.4, 6.5], [0, 1.2, 0], 6.5);        // key box, front right
  panel(1.3, 7, [-6.5, 3.2, 2.5], [0, 1.2, 0], 8);         // tall strip, left
  panel(1.3, 7, [6.5, 3.2, -2.5], [0, 1.2, 0], 5);         // tall strip, right
  panel(6, 2.4, [0, 3.6, -8.5], [0, 1.2, 0], 2.5);         // rim light, back
  const pm = new THREE.PMREMGenerator(renderer);
  const texture = pm.fromScene(studio, 0.03).texture;
  pm.dispose();
  studio.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  return texture;
}

/** A dome around the scene: the horizon has the background colour (the floor fades into it), the sky above shades away from it. */
function backdrop() {
  const g = new THREE.SphereGeometry(40, 32, 20);
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
  const dome = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
  dome.name = 'Backdrop';
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.userData.paint = (horizon) => {
    const h = new THREE.Color(horizon), light = h.r * 0.3 + h.g * 0.59 + h.b * 0.11 > 0.18;
    const sky = h.clone().lerp(new THREE.Color(light ? 0xffffff : 0x000000), light ? 0.6 : 0.5), c = new THREE.Color();
    const P = g.attributes.position, C = g.attributes.color;
    for (let i = 0; i < P.count; i++) { const t = Math.pow(Math.min(1, Math.max(0, P.getY(i) / 40)), 0.55); c.copy(h).lerp(sky, t); C.setXYZ(i, c.r, c.g, c.b); }
    C.needsUpdate = true;
  };
  return dome;
}

export class Viewer {
  constructor(el, cubeEl) {
    this.el = el;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.dprStill = Math.min(devicePixelRatio, 2);   // sharpness when nothing moves
    this.dprMove = this.dprStill;                    // sharpness while moving: steps down on a weak graphics chip
    r.setPixelRatio(this.dprStill);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.autoClear = false;
    r.info.autoReset = false;
    el.append(r.domElement);

    // Real shadows from the main light. The shadow picture is drawn again only when the scene changed (see frame()),
    // never for a mere camera move, so turning the view costs nothing extra.
    r.debug.checkShaderErrors = false;       // asking for a program's error list makes the page wait for the graphics chip, each time
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();
    this.scene.environment = studioLight(r);
    setStudio(this.scene.environment);
    this.scene.environmentIntensity = 0.5;      // kept low on purpose: more of it and the shadows of the main light wash out
    this.dome = backdrop();
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.3);
    const key = this.key = new THREE.DirectionalLight(0xffffff, 2.6);
    this.keyFrom = new THREE.Vector3(2.4, 4.6, 3.6).normalize();   // where the main light comes from
    key.position.copy(this.keyFrom).multiplyScalar(6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 2.2;
    const fill = new THREE.DirectionalLight(0xffffff, 0.3);
    fill.position.set(-3, 2, -2.5);
    this.scene.add(hemi, key, key.target, fill, this.dome);
    this.sceneChanged = true;    // the shadow picture is out of date

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
    const c = this.controls = new OrbitControls(this.camera, r.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minDistance = 0.35;
    c.maxDistance = 12;
    c.maxPolarAngle = Math.PI / 2 + 0.06;        // a little below the horizon, never under the floor
    c.screenSpacePanning = true;
    c.addEventListener('start', () => { this.anim = null; });
    // a drag, wheel or pinch moved the camera (the controls change it right in their own handlers)
    c.addEventListener('change', () => { if (!this.drawing) this.invalidate(2, false); });
    this.seen = { p: new THREE.Vector3(), q: new THREE.Quaternion(), t: new THREE.Vector3(), zoom: 1 };   // the camera as last drawn

    this.cube = new ViewCube(r, cubeEl, v => this.snap(v));
    this.anim = null;
    this.stock = STOCK_VIEW;     // stock view of the current mode
    this.tickers = new Set();    // callbacks of running animations, f(now) -> true while it still moves
    this.afterDraw = new Set();  // callbacks after every picture
    this.frames = [];          // [interval ms, cpu ms] of pictures drawn one right after the other
    this.last = null;          // time of the previous picture while drawing in a row, else null
    this.needs = 0;            // pictures still to draw
    this.held = false;         // hold(): nothing is drawn yet
    this.raf = 0;
    this.drawing = false;      // inside frame()
    this.drawn = 0;            // pictures drawn since the start (the tests read it)
    this.moving = false;
    this.onPick = () => {};
    this.pickables = [];
    this._pointer();
    this._loop = () => {
      this.raf = 0;
      const moving = this.frame();
      if (moving || --this.needs > 0) { this.raf = requestAnimationFrame(this._loop); return; }
      this._rest();
    };
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.reset(false);
    onRedraw((n) => this.invalidate(n));
    // anything the visitor does may change the picture
    for (const t of ['pointerdown', 'pointerup', 'click', 'keydown', 'input', 'change']) addEventListener(t, () => this.invalidate(AFTER_INPUT), { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.invalidate(); });
    this.invalidate();
  }

  /**
   * Ask for a fresh picture. `frames`: draw at least this many in a row.
   * `scene`: something in the scene may have changed, so the shadows are drawn again too. A camera move passes false.
   */
  invalidate(frames = 2, scene = true) {
    if (scene) this.sceneChanged = true;
    this.needs = Math.max(this.needs, frames);
    // While a picture is being drawn the loop itself decides what comes next. Asking for another turn here as well
    // would run two loops side by side, and each camera move would double them again.
    if (!this.raf && !this.drawing && !this.held) this.raf = requestAnimationFrame(this._loop);
  }

  /**
   * While the page starts, the ready-made start picture covers the view. Nobody would see what is drawn under it, and each of
   * those pictures stops the page until the graphics chip has built its drawing programs. So nothing is drawn until release().
   */
  hold() { this.held = true; cancelAnimationFrame(this.raf); this.raf = 0; }
  release() { this.held = false; this.frame(); this.invalidate(); }

  /** Nothing moves any more: one last picture at full sharpness if the moving ones were softer, then rest. */
  _rest() {
    this.needs = 0;
    this.last = null;
    this.moving = false;
    if (this.renderer.getPixelRatio() !== this.dprStill) { this._sharpness(this.dprStill); this.frame(); this.last = null; }
  }

  _sharpness(dpr) {
    if (this.renderer.getPixelRatio() === dpr) return;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.el.clientWidth, this.el.clientHeight, false);
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole scene in view on tall, narrow screens
    this.camera.fov = w / h < 0.9 ? 52 : 38;
    this.camera.updateProjectionMatrix();
    this.invalidate(2, false);
  }

  setBackground(color) {
    this.scene.background = new THREE.Color(color);
    this.scene.fog = new THREE.Fog(color, 8, 18);
    this.dome.userData.paint(color);
    this.invalidate(2, false);
  }

  /**
   * How far the camera steps back on this screen. A stock view is made for screens at least `fitAspect` wide
   * (width / height); on a narrower one the scene's width would be cut off, so the distance grows until it fits.
   * The start picture in index.html uses the same sum to line up with the live view.
   */
  stepBack(stock = this.stock) {
    return stock.fitAspect ? Math.max(1, (stock.fitAspect * half(38)) / (this.camera.aspect * half(this.camera.fov))) : 1;
  }

  reset(animate = true) {
    const s = this.stock, target = s.target.clone(), off = s.position.clone().sub(target).multiplyScalar(this.stepBack());
    this._go(target.clone().add(off), target, animate);
  }

  /** Is the camera at the start view, or on its way there? The visitor has not turned the view since. */
  atStart() {
    const s = this.stock, at = s.position.clone().sub(s.target).multiplyScalar(this.stepBack()).add(s.target), a = this.anim;
    return at.distanceTo(a ? a.target.clone().add(a.o1) : this.camera.position) < 0.02;
  }

  /**
   * Glide to a box (the selected unit): look at its middle, from the side the camera is on now. If the box is small
   * in the picture the camera comes closer, to where the box and some of its surroundings fill the view. It never backs away.
   * `all`: the whole box has to be in the picture, so here the camera backs away when it must, and never comes closer.
   */
  focus(box, all = false) {
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const off = this.camera.position.clone().sub(this.controls.target), dist = off.length(), lens = 2 * half(this.camera.fov);
    const want = Math.max(2.0, size.y / 0.4 / lens, Math.max(size.x, size.z) / 0.5 / (lens * this.camera.aspect));
    this._go(c.clone().add(off.normalize().multiplyScalar(all ? Math.max(dist, want * 0.62) : dist > want * 1.2 ? want : dist)), c, true);
  }

  /** Switch to another mode's stock view (and its snap framing). */
  setStock(stock, animate = true) { this.stock = stock; this.reset(animate); }

  snap(view) {
    const d = SNAP[view]; if (!d) return;
    const target = this.stock.snapTarget(view), dist = this.stock.snapDist(view) * this.stepBack();
    this._go(target.clone().add(new THREE.Vector3(...d).normalize().multiplyScalar(dist)), target, true);
  }

  _go(pos, target, animate) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduce) {
      this.camera.position.copy(pos); this.controls.target.copy(target); this.anim = null; this.controls.update(); this.invalidate(2, false); return;
    }
    const t0 = this.controls.target.clone(), o0 = this.camera.position.clone().sub(t0);
    const o1 = pos.clone().sub(target);
    const q = new THREE.Quaternion().setFromUnitVectors(o0.clone().normalize(), o1.clone().normalize());
    this.anim = { start: performance.now(), dur: 550, t0, o0, o1, target, q, r0: o0.length(), r1: o1.length() };
    this.invalidate(2, false);
  }

  /**
   * Bring the shadows up to date: decide who throws and who catches a shadow, and aim the main light's shadow
   * picture at what is on show, as tightly as it fits (a small scene gets finer shadows).
   */
  _shadows() {
    const box = new THREE.Box3(), one = new THREE.Box3();
    this.scene.traverseVisible((o) => {
      if (!o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const solid = m.isMeshStandardMaterial && !m.transparent;
      o.receiveShadow = !!m.isMeshStandardMaterial && !o.userData.noShadow && !o.userData.throwsOnly;
      o.castShadow = (solid || !!o.userData.castsShadow) && !o.userData.noShadow && !o.userData.onlyCatches;
      if (!o.castShadow) return;
      if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); one.copy(o.boundingBox).applyMatrix4(o.matrixWorld); }
      else { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); one.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); }
      box.union(one);
    });
    if (box.isEmpty()) return;
    const ball = box.getBoundingSphere(new THREE.Sphere()), r = Math.max(0.3, ball.radius) * 1.04, cam = this.key.shadow.camera;
    this.key.target.position.copy(ball.center);
    this.key.position.copy(ball.center).addScaledVector(this.keyFrom, r + 2);
    cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.near = 0.5; cam.far = 2 * r + 4;
    cam.updateProjectionMatrix();
    this.key.target.updateMatrixWorld();
    this.renderer.shadowMap.needsUpdate = true;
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
    // a hidden door or side panel is not in the way: what counts is whether the piece and everything it hangs on is shown
    const shown = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; };
    const hits = ray.intersectObjects(this.pickables.filter(shown), false);
    for (const h of hits) {
      if (h.object.userData.cable != null) return { cable: h.object.userData.cable };
      if (h.object.userData.items && h.instanceId != null) return h.object.userData.items[h.instanceId];
      if (h.object.userData.item != null) return h.object.userData.item;
      if (h.object.userData.blocks) return -1;
    }
    return -1;
  }

  /**
   * Did the camera move since the last picture? The controls' own answer cannot be used: at the zoom limits they
   * say "changed" on every call (a rounding wobble), and the view would never rest.
   */
  _cameraMoved() {
    const s = this.seen, c = this.camera, t = this.controls.target;
    const moved = s.p.distanceToSquared(c.position) > 1e-12 || 1 - Math.abs(s.q.dot(c.quaternion)) > 1e-12 || s.t.distanceToSquared(t) > 1e-12 || s.zoom !== c.zoom;
    if (moved) { s.p.copy(c.position); s.q.copy(c.quaternion); s.t.copy(t); s.zoom = c.zoom; }
    return moved;
  }

  /** Draw one picture. -> true while something still moves (camera glide, damping, an animation). */
  frame() {
    this.drawing = true;
    const now = performance.now();
    let moving = !!this.anim;
    this._step(now);
    let animating = false;
    for (const f of this.tickers) if (f(now)) animating = true;
    if (animating) moving = true;
    this.controls.update();
    if (this._cameraMoved()) moving = true;
    // weak graphics chip on a sharp screen: softer while it moves, sharp again when it rests (_rest)
    if (moving && !this.moving) this._sharpness(this.dprMove);
    this.moving = moving;
    const t0 = performance.now();
    const R = this.renderer;
    // shadows: again only if the scene changed, or while something in it moves
    const shadows = this.sceneChanged || animating;
    if (shadows) { this.sceneChanged = false; this._shadows(); }
    R.info.reset();
    R.clear();
    R.render(this.scene, this.camera);
    if (!shadows || this.lastCalls == null) {     // a picture that also drew the shadows counts every piece twice: not the number to show
      this.lastCalls = R.info.render.calls;
      this.lastTriangles = R.info.render.triangles;
    }
    this.cube.render(this.camera, this.controls.target, R.domElement.getBoundingClientRect());
    for (const f of this.afterDraw) f();      // things on the page that follow the picture (the buttons on the selected unit)
    const cpu = performance.now() - t0;
    if (this.last != null) {
      this.frames.push([now - this.last, cpu]);
      if (this.frames.length > 240) this.frames.shift();
      // slow while moving at more pixels than needed: one step softer from now on
      if (moving && this.dprMove > 1 && this.frames.length >= 12) {
        const recent = this.frames.slice(-12), avg = recent.reduce((s, x) => s + x[0], 0) / 12;
        if (avg > SLOW_MS) { this.dprMove = Math.max(1, Math.round((this.dprMove - 0.25) * 4) / 4); this._sharpness(this.dprMove); this.frames.length = 0; }
      }
    }
    this.last = now;
    this.drawn++;
    this.drawing = false;
    return moving;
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

  /**
   * A cut-out picture of `box` (THREE.Box3) seen from direction `dir`: {url (JPEG data URL), w, h}, `px` pixels high
   * (or, for something wide, that many pixels wide). The box fills the picture to its edges.
   * Taken from far away with a long lens, so upright edges stay upright. The caller hides what must not be seen.
   */
  portrait(box, dir, px = 2600) {
    const R = this.renderer, size = R.getSize(new THREE.Vector2()), ratio = R.getPixelRatio(), back = this.scene.background, fog = this.scene.fog, dome = this.dome.visible, from = this.keyFrom.clone();
    const centre = box.getCenter(new THREE.Vector3()), FAR = 14;
    const cam = new THREE.PerspectiveCamera(20, 1, FAR - 4, FAR + 4);
    cam.position.copy(centre).addScaledVector(new THREE.Vector3(...dir).normalize(), FAR);
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    // the edges of the box as this camera sees them, as slopes from the middle of the lens
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = new THREE.Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse);
      l = Math.min(l, p.x / -p.z); r = Math.max(r, p.x / -p.z); b = Math.min(b, p.y / -p.z); t = Math.max(t, p.y / -p.z);
    }
    const scale = px / Math.max(r - l, t - b), w = Math.round((r - l) * scale), h = Math.round((t - b) * scale), n = cam.near;
    cam.projectionMatrix.makePerspective(l * n, r * n, t * n, b * n, n, cam.far, cam.coordinateSystem);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    let url;
    try {
      this.scene.background = new THREE.Color(0xffffff);
      this.scene.fog = new THREE.Fog(0xffffff, 1000, 2000);   // no haze at this distance; taking the fog away would rebuild every drawing program
      this.dome.visible = false;
      if (dir[2] < 0) this.keyFrom.set(-from.x, from.y, -from.z);   // seen from behind: the main light comes along, or the back is in the shade
      R.setPixelRatio(1); R.setSize(w, h, false);
      this._shadows();
      R.clear(); R.render(this.scene, cam);
      url = R.domElement.toDataURL('image/jpeg', 0.9);
    } finally {
      this.scene.background = back; this.scene.fog = fog; this.dome.visible = dome; this.keyFrom.copy(from);
      R.setPixelRatio(ratio); R.setSize(size.x, size.y, false);
    }
    return { url, w, h };
  }

  /**
   * The start picture (index.html shows it until the live 3D is ready), drawn for scripts/render.mjs.
   * It is the stock view, but showing `cover` times the height a screen shows: the page then sizes it so that
   * the scene sits exactly where the live view will draw it, also on screens where the camera steps back.
   * tall: the framing of narrow screens (wider lens). back: how far the camera stands back in this picture.
   * -> a WebP data address, w x h pixels, without the view cube.
   */
  poster(w, h, { tall = false, cover = 1, back = 1 } = {}) {
    const R = this.renderer, size = R.getSize(new THREE.Vector2()), ratio = R.getPixelRatio();
    const s = this.stock, cam = this.camera.clone();
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(cover * half(tall ? 52 : 38)));
    cam.aspect = w / h;
    cam.position.copy(s.target).add(s.position.clone().sub(s.target).multiplyScalar(back));
    cam.lookAt(s.target);
    cam.updateProjectionMatrix();
    let url;
    try {
      R.setPixelRatio(1); R.setSize(w, h, false);
      this._shadows();
      R.clear(); R.render(this.scene, cam);
      url = R.domElement.toDataURL('image/webp', 0.82);
    } finally {
      R.setPixelRatio(ratio); R.setSize(size.x, size.y, false);
      this.invalidate();
    }
    return url;
  }

  /** The numbers that decide how a screen frames the stock view. The start picture's sizing in index.html must use the same. */
  framing() { return { fit: this.stock.fitAspect ?? 0, wide: half(38), tall: half(52), tallBelow: 0.9 }; }

  /** Draw calls of the main scene and recent frame timing. */
  stats() {
    const f = this.frames.slice(1), n = f.length || 1;
    const avg = f.reduce((s, x) => s + x[0], 0) / n, cpu = f.reduce((s, x) => s + x[1], 0) / n;
    const worst = f.reduce((m, x) => Math.max(m, x[0]), 0);
    // the timing is that of the last stretch of pictures drawn in a row
    return { pieces: this.lastCalls, triangles: this.lastTriangles, frameMs: f.length ? avg : 0, fps: f.length ? 1000 / avg : 0, cpuMs: cpu, worstMs: worst,
      width: this.el.clientWidth, height: this.el.clientHeight, dpr: this.renderer.getPixelRatio(), dprMoving: this.dprMove };
  }
}
