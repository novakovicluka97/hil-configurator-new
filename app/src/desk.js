// Desk mode: a university lab desk with a stack of one to four HIL devices, a
// laptop, an oscilloscope, a pegboard of leads, and a parts area: one mat with every
// interface board that has a model, and beside it one with the controllers. Rules are in deskmodel.js;
// nothing here names a board or a device.
//
// Clicks follow one rule: an item lying in the parts area is put to use (a board
// goes to the chosen row, or the first free row from the top; a controller seats on
// its board or stands beside it); an item in use is selected (info panel). A click
// on a device chooses it (its first free row) for the next board. Removing is
// explicit: the info panel's button, the remove button in the list, or Delete. Every
// change is one undo step (Ctrl+Z / Ctrl+Y, or the Undo / Redo buttons).
//
// Owns its 3D group and the #desk-panel controls; main.js shows it and lists its parts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toGLB, highlightBox } from './assembly.js';
import { drawCables } from './cabledraw.js';
import { deskParallelCable, hsslOf } from './deskcables.js';
import * as M from './deskmodel.js';
import { hilKey } from './rackmodel.js';
import { worksWith } from './fits.js';
import { textPlane, drawLabel } from './textures.js';
import { Library } from './library.js';
import { redraw } from './redraw.js';

// Desk frame in metres. X1 grows in _build until the parts area holds every model (with margins).
export const DESK = { X0: -1.3, X1: 1.2, Z0: -0.5, Z1: 0.5, TOP: 0.75 };
const HIL_AT = { x: -0.45, z: -0.04 };            // stack front face; far enough back for HIL + Breakout + board + controller
const SCOPE = { x: 0.04, z: -0.29 };              // right of the stack (away from the laptop), screen to the stock view
// work spots right of the stack: boards standing on the desk (by cable), their dSPACE unit behind the first
// work spots for boards standing on the desk (by cable): in front of and beside the stack, near its rows;
// a board with a dSPACE unit takes the partner spot in front of the unit
const WORK = { partnerX0: 0.27, partnerZ0: -0.46, partnerSlot: { x: 0.42, z: 0.2 },
  slots: [{ x: HIL_AT.x, z: 0.39 }, { x: 0.0, z: 0.2 }, { x: 0.0, z: 0.39 }, { x: 0.33, z: 0.39 }] };
// the parts area, from X0 to the right: a mat per kind, each as wide as its parts need, with its name along the front edge
const PARTS = { X0: 0.64, MARGIN: 0.025, GAP: 0.022, EDGE: 0.02, BETWEEN: 0.035, NAME: 0.05, mats: [{ kind: 'board', name: 'Interface boards' }, { kind: 'controller', name: 'Controllers' }] };
const SWITCH = { x: -1.02, z: -0.14, w: 0.17, h: 0.032, d: 0.1 };      // small generic network switch (scenery, not a catalogue item)
const STANDOFF = 0.012;                           // a plug-in board on a cable stands on standoffs of this height
export const DESK_VIEW = {
  fitAspect: 1.4,           // the desk is wide: on a narrower screen the camera steps back (viewer.reset)
  position: new THREE.Vector3(0.75, 2.45, 4.7),
  target: new THREE.Vector3(-0.42, 0.62, -0.02),
  snapTarget: (view) => new THREE.Vector3(view === 'top' ? 0 : -0.3, 0.8, 0),
  snapDist: (view) => view === 'top' ? 3.4 : 3.6,
};
const MOVE_MS = 950;

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ease = (k) => k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
/** glTF metres -> desk millimetres in the FreeCAD axes (x right, y back, z up), for cabledraw. */
const mm = (v) => [v.x * 1000, -v.z * 1000, v.y * 1000];
const dirGLB = ([x, y, z]) => new THREE.Vector3(x, z, -y).normalize();
const quatOf = (rot) => rot?.angle_deg ? new THREE.Quaternion().setFromAxisAngle(dirGLB(rot.axis ?? [0, 0, 1]), THREE.MathUtils.degToRad(rot.angle_deg)) : new THREE.Quaternion();
const portType = (p) => (p.type ?? '').replace(/\s*\(.*\)\s*$/, '').trim();
const pathLen = (pts) => pts.slice(1).reduce((s, p, i) => s + p.distanceTo(pts[i]), 0);

function box(w, h, d, x, y, z, ry = 0, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)), new THREE.Vector3(1, 1, 1)));
  return g;
}
function cyl(r, h, x, y, z, axis = 'y') {
  const g = new THREE.CylinderGeometry(r, r, h, 14);
  if (axis === 'z') g.rotateX(Math.PI / 2); else if (axis === 'x') g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}
function tube(points, r, seg = 48) { return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), seg, r, 7, false); }
function merged(list, material, name) {
  const m = new THREE.Mesh(mergeGeometries(list), material);
  list.forEach(g => g.dispose());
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
const mat = (color, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

function scopeScreen() {
  const c = document.createElement('canvas'); c.width = 640; c.height = 400;
  const g = c.getContext('2d');
  g.fillStyle = '#05080b'; g.fillRect(0, 0, 640, 400);
  g.strokeStyle = 'rgba(160,170,180,0.28)'; g.lineWidth = 1;
  for (let i = 0; i <= 10; i++) { g.beginPath(); g.moveTo(20 + i * 60, 20); g.lineTo(20 + i * 60, 380); g.stroke(); }
  for (let j = 0; j <= 8; j++) { g.beginPath(); g.moveTo(20, 20 + j * 45); g.lineTo(620, 20 + j * 45); g.stroke(); }
  const trace = (color, f) => { g.strokeStyle = color; g.lineWidth = 3; g.beginPath(); for (let x = 0; x <= 600; x += 2) { const y = f(x / 600); x ? g.lineTo(20 + x, y) : g.moveTo(20, y); } g.stroke(); };
  trace('#f2d33b', (u) => 110 + 60 * Math.sin(u * Math.PI * 6));
  trace('#39c6e8', (u) => 230 + (Math.sin(u * Math.PI * 24) > 0 ? -30 : 30));
  trace('#e05aa8', (u) => 320 + 40 * Math.sin(u * Math.PI * 6 - 2.1) + 6 * Math.sin(u * Math.PI * 48));
  g.fillStyle = '#c9d1d9'; g.font = '18px Helvetica,Arial,sans-serif';
  g.fillText('CH1 50 V/div', 26, 396); g.fillText('CH2 5 V/div', 196, 396); g.fillText('CH3 10 A/div', 356, 396); g.fillText('2 ms/div', 540, 396);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function pegTexture(wM, hM) {
  const ppm = 400, c = document.createElement('canvas');
  c.width = Math.round(wM * ppm); c.height = Math.round(hM * ppm);
  const g = c.getContext('2d');
  g.fillStyle = '#d9cbb3'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#6d6254';
  for (let x = 12; x < c.width; x += 10) for (let y = 12; y < c.height; y += 10) { g.beginPath(); g.arc(x, y, 2.1, 0, Math.PI * 2); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export class DeskMode {
  /** @param {{viewer, lib, adapter, anchors, compat, passthrough, stack}} o  the packed interfaces/*.json files */
  constructor({ viewer, lib, adapter, anchors, compat, passthrough, stack }) {
    Object.assign(this, { viewer, lib, adapter });
    this.data = M.deskData(lib, anchors, compat, passthrough, stack);
    this.cfg = M.emptyDesk(this.data.deviceChoices.includes('hil404') ? 'hil404' : this.data.deviceChoices[0]);
    this.past = []; this.future = [];
    this.selected = null;            // key of a placed item, or `dev:<i>`
    this.target = null;              // row anchor the next board goes to
    this.devs = [];
    this.lastShift = new Map();
    this.plugShift = new Map();
    this.group = new THREE.Group(); this.group.name = 'DeskMode'; this.group.visible = false;
    viewer.scene.add(this.group);
    this.anims = new Map();
    this.picks = [];
    this.cablePlan = { par: [], io: [], counts: { flat: 0, subd: 0, bnc: 0, par: 0 } };
    this.onChange = () => {};
    this.onSelect = () => {};
    this.onRackMode = () => {};
    this._tick = (now) => this._animate(now);
    this._wire();
  }

  name(id) { return this.lib.product(id)?.name ?? this.lib.desc(id)?.name ?? id; }
  get cableCount() { return this.cablePlan.counts; }

  // ---------- building ----------

  async _build() {
    if (this.built) return;
    this.built = true;
    const { lib } = this;
    const ids = [...this.data.boards, ...this.data.controllers];
    this.tpl = new Map(await Promise.all(ids.map(async id => [id, await lib.template(id)])));
    const items = [...this.data.boards.map(id => ({ id, kind: 'board', copy: 0 })),
      ...this.data.controllers.flatMap(id => Array.from({ length: this.data.copies.get(id) }, (_, k) => ({ id, kind: 'controller', copy: k })))];
    const rests = this._packParts(items);
    const grow = DESK.X1 - 1.2 - (DESK.X0 + 1.2) / 2;
    DESK_VIEW.target.x += grow / 2; DESK_VIEW.position.x += grow / 2; DESK_VIEW.position.z += grow * 0.9; DESK_VIEW.position.y += grow * 0.4;
    this.group.add(await this._furniture());
    this.figure = await this._figure();
    this.group.add(this.figure);
    if (this.theme) this.figure.userData.setTheme?.(this.theme.label);
    this.stackGroup = new THREE.Group(); this.stackGroup.name = 'DeskStack';
    this.group.add(this.stackGroup);
    this.hilite = highlightBox(this.theme?.accent ?? '#e90c17');
    this.group.add(this.hilite);
    this.objs = new Map();
    items.forEach((it, i) => {
      const obj = this.tpl.get(it.id).scene.clone(true);
      const key = `${it.id}#${it.copy}`;
      if (it.kind === 'board' && M.needsGenderChanger(lib, it.id)) obj.add(this._standoffs(it.id));
      obj.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.userData.item = { desk: key }; o.userData.base = { e: o.material.emissive?.clone(), op: o.material.opacity, tr: o.material.transparent }; this.picks.push(o); } });
      obj.name = key;
      obj.position.copy(rests[i].pos); obj.quaternion.copy(rests[i].quat);
      this.group.add(obj);
      this.objs.set(key, { ...it, key, obj, rest: rests[i], target: rests[i], at: 'rest', where: null });
    });
  }

  /** Four small standoffs under a plug-in board, shown while it stands on the desk on a cable. */
  _standoffs(board) {
    const b = this.lib.desc(board)?.bbox_mm ?? { xmin: -100, xmax: 100, ymin: -100, ymax: 0, zmin: 0 };
    const g = [], ins = 8;
    for (const x of [b.xmin + ins, b.xmax - ins]) for (const y of [b.ymin + ins, b.ymax - ins]) {
      const p = toGLB([x, y, b.zmin]);
      g.push(cyl(0.003, STANDOFF, p.x, p.y - STANDOFF / 2, p.z));
    }
    const m = merged(g, mat(0xc9ccd1, 0.35, 0.6), 'DeskStandoffs');
    m.visible = false;
    return m;
  }

  /** Rest poses in the parts area from the models' real mesh footprints (guillotine packing), a mat per kind; sets PARTS.mats and DESK.X1. */
  _packParts(items) {
    const P = PARTS, { TOP } = DESK, rests = [];
    P.Z0 = DESK.Z0 + P.EDGE; P.Z1 = DESK.Z1 - P.EDGE;
    const depth = P.Z1 - P.Z0 - 2 * P.MARGIN - P.NAME;
    const sz = items.map((it, i) => { const b = Library.box(this.tpl.get(it.id)); return { i, kind: it.kind, b, w: b.max.x - b.min.x, d: b.max.z - b.min.z }; });
    let x = P.X0;
    for (const m of P.mats) {
      const order = sz.filter(s => s.kind === m.kind).sort((a, b) => b.w * b.d - a.w * a.d || a.i - b.i);
      const fit = (W) => {
        const free = [{ x: 0, z: 0, w: W, d: depth }], at = [];
        for (const s of order) {
          free.sort((a, b) => a.z - b.z || a.x - b.x);
          const r = free.find(f => s.w <= f.w + 1e-6 && s.d <= f.d + 1e-6);
          if (!r) return null;
          at[s.i] = { x: r.x, z: r.z };
          free.splice(free.indexOf(r), 1);
          if (r.w - s.w - P.GAP > 0.02) free.push({ x: r.x + s.w + P.GAP, z: r.z, w: r.w - s.w - P.GAP, d: s.d });
          if (r.d - s.d - P.GAP > 0.02) free.push({ x: r.x, z: r.z + s.d + P.GAP, w: r.w, d: r.d - s.d - P.GAP });
        }
        return at;
      };
      let W = 0.16, at;
      while (!(at = fit(W))) W += 0.02;
      m.X0 = x; m.X1 = x + W + 2 * P.MARGIN;
      for (const s of order) rests[s.i] = { pos: new THREE.Vector3(x + P.MARGIN + at[s.i].x - s.b.min.x, TOP + 0.003 - s.b.min.y, P.Z0 + P.MARGIN + at[s.i].z - s.b.min.z), quat: new THREE.Quaternion() };
      x = m.X1 + P.BETWEEN;
    }
    DESK.X1 = P.mats[P.mats.length - 1].X1 + P.EDGE;
    return rests;
  }

  async _furniture() {
    const g = new THREE.Group(); g.name = 'LabDesk';
    const { X0, X1, Z0, Z1, TOP } = DESK, cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2;
    const top = mat(0xd8d2c6, 0.75), frame = mat(0x8b9097, 0.45, 0.6), dark = mat(0x26292d, 0.55, 0.05);
    const alu = mat(0xa9adb3, 0.4, 0.5), rubber = mat(0x7d8f9e, 0.9);
    g.add(merged([box(X1 - X0, 0.032, Z1 - Z0, cx, TOP - 0.016, cz)], top, 'DeskTop'));
    const legs = [];
    for (const lx of [X0 + 0.05, X1 - 0.05]) for (const lz of [Z0 + 0.05, Z1 - 0.05]) legs.push(box(0.05, TOP - 0.032, 0.05, lx, (TOP - 0.032) / 2, lz));
    legs.push(box(X1 - X0 - 0.12, 0.06, 0.03, cx, TOP - 0.07, Z0 + 0.05), box(0.03, 0.06, Z1 - Z0 - 0.12, X0 + 0.05, TOP - 0.07, cz), box(0.03, 0.06, Z1 - Z0 - 0.12, X1 - 0.05, TOP - 0.07, cz));
    g.add(merged(legs, frame));
    g.add(merged(PARTS.mats.map(m => box(m.X1 - m.X0, 0.004, PARTS.Z1 - PARTS.Z0, (m.X0 + m.X1) / 2, TOP + 0.002, (PARTS.Z0 + PARTS.Z1) / 2)), rubber, 'PartsMats'));
    this.matNames = PARTS.mats.map(m => {
      const w = Math.min(0.34, m.X1 - m.X0 - 2 * PARTS.MARGIN), t = textPlane(w, 0.042, 2400, drawLabel(m.name, '#ffffff'), this.viewer.renderer);
      t.rotation.x = -Math.PI / 2;
      t.position.set(m.X0 + PARTS.MARGIN + w / 2, TOP + 0.0045, PARTS.Z1 - 0.032);
      t.userData.name = m.name;
      g.add(t);
      return t;
    });

    // pegboard along the back edge with hooks: test leads, BNC cables, scope probes and spare flat HIL IO cables
    const PW = X1 - X0 - 0.3, PH = 0.62, py0 = TOP + 0.16, pz = Z0 + 0.012;
    const peg = new THREE.Mesh(new THREE.BoxGeometry(PW, PH, 0.006), [mat(0xd9cbb3), mat(0xd9cbb3), mat(0xd9cbb3), mat(0xd9cbb3),
      new THREE.MeshStandardMaterial({ map: pegTexture(PW, PH), roughness: 0.85 }), mat(0xd9cbb3)]);
    peg.position.set(cx, py0 + PH / 2, pz);
    g.add(peg, merged([box(0.04, PH + 0.16, 0.03, cx - PW / 2 + 0.06, TOP + (PH + 0.16) / 2, pz - 0.018), box(0.04, PH + 0.16, 0.03, cx + PW / 2 - 0.06, TOP + (PH + 0.16) / 2, pz - 0.018)], frame));
    const hooks = [], lead = { red: [], black: [], blue: [], yellow: [], green: [] }, bnc = [], probe = [], metal = [], plug = [];
    const hy = py0 + PH - 0.07, hz = pz + 0.06;
    const hang = (x, drop, spread, r) => tube([new THREE.Vector3(x - 0.008, hy, hz), new THREE.Vector3(x - spread, hy - drop * 0.5, hz + 0.01),
      new THREE.Vector3(x, hy - drop, hz + 0.018), new THREE.Vector3(x + spread, hy - drop * 0.5, hz + 0.01), new THREE.Vector3(x + 0.008, hy, hz)], r, 64);
    let hx = cx - PW / 2 + 0.16;
    const step = 0.105;
    for (const c of ['red', 'black', 'red', 'black', 'blue', 'yellow', 'green']) {
      lead[c].push(hang(hx, 0.34 + (hx * 7 % 0.05), 0.02, 0.0022));
      plug.push(cyl(0.004, 0.035, hx - 0.03, hy - 0.06, hz + 0.012), cyl(0.004, 0.035, hx + 0.03, hy - 0.07, hz + 0.012));
      hooks.push(hx); hx += step * 0.62;
    }
    hx += step * 0.6;
    for (let k = 0; k < 5; k++) {
      bnc.push(hang(hx, 0.4 + k * 0.012, 0.03, 0.0028));
      metal.push(cyl(0.0065, 0.03, hx - 0.035, hy - 0.08, hz + 0.014), cyl(0.0065, 0.03, hx + 0.035, hy - 0.09, hz + 0.014));
      hooks.push(hx); hx += step * 0.75;
    }
    hx += step * 0.6;
    for (let k = 0; k < 4; k++) {
      probe.push(hang(hx, 0.42, 0.025, 0.0024));
      probe.push(cyl(0.007, 0.11, hx + 0.04, hy - 0.12, hz + 0.02));
      metal.push(cyl(0.0065, 0.026, hx - 0.04, hy - 0.08, hz + 0.014));
      hooks.push(hx); hx += step * 0.8;
    }
    // spare flat HIL IO cables, one pair per hook: a pair leaves the pegboard while a board is on a cable
    hx += step * 0.6;
    this.pegPairs = [];
    for (let k = 0; k < (this.data.stack.pegboard_cable_pairs ?? 4); k++) {
      const loop = (dx, drop) => [[hx + dx - 0.02, hy, hz], [hx + dx - 0.035, hy - drop * 0.6, hz + 0.008], [hx + dx, hy - drop, hz + 0.014], [hx + dx + 0.035, hy - drop * 0.6, hz + 0.008], [hx + dx + 0.02, hy, hz]]
        .map(([x, y, z]) => ({ p: mm(new THREE.Vector3(x, y, z)), w: [0, 0, 1] }));
      const pair = drawCables([{ id: `peg${k}a`, type: 'io', width: 61, route: loop(-0.012, 0.36) }, { id: `peg${k}b`, type: 'io', width: 61, route: loop(0.012, 0.33) }]);
      pair.group.name = `PegboardCables${k}`;
      g.add(pair.group);
      this.pegPairs.push(pair.group);
      hooks.push(hx); hx += step * 0.9;
    }
    for (const x of hooks) metal.push(cyl(0.0025, 0.06, x, hy + 0.002, pz + 0.03, 'z'));
    for (const [c, l] of Object.entries(lead)) if (l.length) g.add(merged(l, mat({ red: 0xc0262d, black: 0x17191c, blue: 0x2a62b8, yellow: 0xe0b622, green: 0x2f8f4e }[c], 0.5)));
    g.add(merged(bnc, mat(0x1b1d20, 0.45)), merged(probe, mat(0x4a4f56, 0.5)), merged(metal, alu), merged(plug, dark));

    // oscilloscope right of the stack, turned toward the stock view, nothing in front of its screen
    const SC = { x: SCOPE.x, z: SCOPE.z, w: 0.36, h: 0.19, d: 0.15, yaw: Math.atan2(DESK_VIEW.position.x - SCOPE.x, DESK_VIEW.position.z - SCOPE.z) };
    const scope = new THREE.Group(); scope.name = 'Oscilloscope';
    scope.add(merged([box(SC.w, SC.h, SC.d, 0, SC.h / 2 + 0.012, 0), box(SC.w * 0.8, SC.h * 0.7, 0.08, 0, SC.h * 0.45, -SC.d / 2 - 0.04)], mat(0x3b4046, 0.55)));
    scope.add(merged([box(0.03, 0.012, 0.03, -SC.w / 2 + 0.03, 0.006, SC.d / 2 - 0.03), box(0.03, 0.012, 0.03, SC.w / 2 - 0.03, 0.006, SC.d / 2 - 0.03),
      box(0.03, 0.012, 0.03, -SC.w / 2 + 0.03, 0.006, -SC.d / 2 + 0.03), box(0.03, 0.012, 0.03, SC.w / 2 - 0.03, 0.006, -SC.d / 2 + 0.03)], dark));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.125), new THREE.MeshBasicMaterial({ map: scopeScreen(), toneMapped: false }));
    scr.position.set(-0.06, SC.h / 2 + 0.022, SC.d / 2 + 0.0015); scr.name = 'ScopeScreen';
    const knobs = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) knobs.push(cyl(0.008, 0.012, 0.075 + i * 0.03, 0.06 + j * 0.04 + 0.012, SC.d / 2 + 0.006, 'z'));
    const chans = [0, 1, 2, 3].map(i => cyl(0.006, 0.016, -0.14 + i * 0.045, 0.03, SC.d / 2 + 0.008, 'z'));
    scope.add(scr, merged(knobs, dark), merged(chans, alu));
    scope.position.set(SC.x, TOP, SC.z); scope.rotation.y = SC.yaw;
    g.add(scope);
    scope.updateMatrixWorld(true);
    const ch1 = new THREE.Vector3(-0.14, 0.03, SC.d / 2 + 0.016).applyMatrix4(scope.matrixWorld);
    const tipAt = new THREE.Vector3(SCOPE.x + 0.1, TOP + 0.006, SCOPE.z + 0.2);          // the probe rests beside the scope
    g.add(merged([tube([ch1, ch1.clone().add(new THREE.Vector3(0, -0.01, 0.04)), new THREE.Vector3(ch1.x + 0.03, TOP + 0.006, ch1.z + 0.12),
      new THREE.Vector3(tipAt.x - 0.08, TOP + 0.006, tipAt.z + 0.02), tipAt], 0.0024, 80)], mat(0x4a4f56, 0.5), 'ProbeLead'));
    const pb = cyl(0.007, 0.1, 0, 0, 0, 'x'); pb.translate(tipAt.x + 0.05, TOP + 0.008, tipAt.z);
    g.add(merged([pb], mat(0x2f3338, 0.5)));

    // laptop, front left, Schematic Editor on screen
    const spec = await this.adapter.loadJSON('packed/scenery/screens/screens.json');
    const loader = new THREE.TextureLoader();
    const shot = async (f) => { const t = await loader.loadAsync(this.adapter.assetURL('packed/scenery/screens/' + f)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
    const LT = { x: -1.02, z: 0.15, w: 0.34, d: 0.235, yaw: 0.25 };
    const lap = new THREE.Group(); lap.name = 'Laptop';
    lap.add(merged([box(LT.w, 0.017, LT.d, 0, 0.0085, 0)], alu));
    lap.add(merged([box(LT.w - 0.04, 0.002, 0.11, 0, 0.0175, -0.02), box(0.1, 0.002, 0.06, 0, 0.0175, 0.08)], dark));
    const lid = new THREE.Group();
    lid.position.set(0, 0.017, -LT.d / 2);
    lid.rotation.x = -THREE.MathUtils.degToRad(15);
    lid.add(merged([box(LT.w, 0.225, 0.007, 0, 0.1125, -0.0035)], alu));
    const ls = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.175), new THREE.MeshStandardMaterial({ map: await shot(spec.left_monitor), roughness: 0.35 }));
    ls.material.emissiveMap = ls.material.map; ls.material.emissive = new THREE.Color(0xffffff); ls.material.emissiveIntensity = 0.5;
    ls.position.set(0, 0.118, 0.0003); ls.name = 'LaptopScreen';
    lid.add(ls);
    lap.add(lid);
    lap.position.set(LT.x, TOP, LT.z); lap.rotation.y = LT.yaw;
    g.add(lap);
    lap.updateMatrixWorld(true);
    this.laptopUsb = new THREE.Vector3(LT.w / 2 + 0.004, 0.009, 0.03).applyMatrix4(lap.matrixWorld);
    this.laptopLan = new THREE.Vector3(LT.w / 2 + 0.004, 0.009, -0.04).applyMatrix4(lap.matrixWorld);

    // small generic network switch (scenery, not a catalogue item): shown when more than one device is on the desk
    const sw = new THREE.Group(); sw.name = 'NetworkSwitch';
    sw.add(merged([box(SWITCH.w, SWITCH.h, SWITCH.d, 0, SWITCH.h / 2, 0)], mat(0x30343a, 0.5, 0.2)));
    const jacks = [];
    for (let k = 0; k < 5; k++) jacks.push(box(0.016, 0.012, 0.004, -0.06 + k * 0.026, SWITCH.h / 2, -SWITCH.d / 2 - 0.001));
    for (let k = 0; k < 5; k++) jacks.push(box(0.004, 0.004, 0.002, -0.06 + k * 0.026, SWITCH.h * 0.8, SWITCH.d / 2 + 0.001));
    sw.add(merged(jacks, mat(0x111214, 0.6)));
    sw.position.set(SWITCH.x, TOP, SWITCH.z);
    sw.visible = false;
    this.netSwitch = sw;
    g.add(sw);

    const sh = blob(3.0, 1.5, 0.13); sh.position.set(cx, 0.001, cz); g.add(sh);   // faint: the real shadow comes from the main light
    return g;
  }

  async _figure() {
    const g = new THREE.Group(); g.name = 'SeatedFigure';
    let spec;
    try { spec = await this.adapter.loadJSON('packed/scenery/tesla-seated.json'); } catch { return g; }
    const img = new Image(); img.src = this.adapter.assetURL('packed/scenery/' + spec.image);
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const cx = c.getContext('2d'); cx.drawImage(img, 0, 0);
    cx.globalCompositeOperation = 'source-in'; cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, toneMapped: false, side: THREE.DoubleSide });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(spec.width_m, spec.height_m), m);
    p.position.y = spec.height_m / 2;
    if (spec.facing === 'left') p.scale.x = -1;
    p.userData.castsShadow = true;
    g.add(p, blob(0.9, 0.4, 0.12));
    const H = spec.height_m, lx = -(spec.width_m / 2 + 0.07);
    const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([[lx, 0], [lx, H], [lx - 0.05, 0], [lx + 0.05, 0], [lx - 0.05, H], [lx + 0.05, H]]
      .map(([x, y]) => new THREE.Vector3(x, y, 0))), new THREE.LineBasicMaterial({ toneMapped: false }));
    const text = () => `${H.toFixed(1)} m`;
    const label = textPlane(0.3, 0.09, 1200, drawLabel(text(), '#000'), this.viewer.renderer);
    label.position.set(lx, H + 0.09, 0);
    const back = label.clone(); back.rotation.y = Math.PI;
    g.add(line, label, back);
    g.position.set(DESK.X0 - 0.04 - spec.width_m / 2, 0, 0.18);
    g.userData.setTheme = (fg) => { m.color.set(fg); line.material.color.set(fg); label.userData.redraw(drawLabel(text(), fg)); };
    return g;
  }

  setTheme(t) {
    this.theme = t; this.figure?.userData.setTheme?.(t.label); this.hilite?.userData.setColor(t.accent);
    for (const o of this.objs?.values() ?? []) o.look = null;
    this._looks(); this._labels();
  }

  // ---------- the stack ----------

  /** The devices on their feet, one on top of another, front faces at HIL_AT. Rebuilt when the stack changes. */
  async _placeDevices() {
    const sig = this.cfg.devices.join(',');
    if (this.devSig === sig) return;
    this.devSig = sig;
    for (const d of this.devs) for (const m of d.meshes) { const k = this.picks.indexOf(m); if (k >= 0) this.picks.splice(k, 1); }
    this.stackGroup.clear();
    this.devs = [];
    this.plugShift.clear();
    let base = DESK.TOP;
    for (const [i, product] of this.cfg.devices.entries()) {
      const model = M.modelOf(this.lib, product);
      const [tpl] = await Promise.all([this.lib.template(model), this.lib.loadDesc(model)]);
      const desc = this.lib.desc(model), bx = Library.box(tpl);
      const pos = new THREE.Vector3(HIL_AT.x, base - bx.min.y, HIL_AT.z);
      const obj = tpl.scene.clone(true);
      obj.position.copy(pos);
      const meshes = [];
      obj.traverse(o => { if (o.isMesh) { o.userData.item = { desk: `dev:${i}` }; meshes.push(o); this.picks.push(o); } });
      this.stackGroup.add(obj);
      // device ID on the front panel, top left (shown while the stack runs as one cluster)
      const status = desc.front_ports?.find(p => p.name === 'Status_Light');
      const fz = -((status?.center_mm.y ?? -2) / 1000) + 0.0012, w = (desc.dimensions_mm?.width_overall ?? 290) / 1000;
      const label = textPlane(0.05, 0.016, 4000, drawLabel(`ID ${i}`, '#e90c17'), this.viewer.renderer);
      label.position.copy(pos).add(new THREE.Vector3(-w / 2 + 0.06, ((desc.dimensions_mm?.height_body ?? 55) - 9) / 1000, fz));
      label.name = `DeviceID${i}`;
      this.stackGroup.add(label);
      this.devs.push({ i, product, model, desc, tpl, obj, pos, meshes, label, devName: this.name(product) });
      base = pos.y + bx.max.y;
    }
    this._labels();
  }

  _labels() {
    for (const d of this.devs) {
      d.label.visible = !!this.cfg.cluster && this.devs.length > 1;
      d.label.userData.redraw?.(drawLabel(`ID ${d.i}`, this.theme?.accent ?? '#e90c17'));
    }
    for (const t of this.matNames ?? []) t.userData.redraw(drawLabel(t.userData.name, '#ffffff'));   // drawn again once the page font is in
  }

  // ---------- poses ----------

  _hidden(board) { return this.lib.desc(board)?.desk_pose?.hide_when_plugged ?? []; }

  /** World pose of an anchor: a device row, or the host anchor on the front of a pass-through board. */
  _anchorPose(name, cfg = this.cfg) {
    const r = M.rowOf(name);
    if (r) {
      const d = this.devs[r.device], a = d && M.hilAnchors(this.data, d.model).find(x => x.name === r.name);
      return a ? { a, pos: d.pos.clone().add(toGLB(a.position_mm)), quat: quatOf(a.rotation), dir: dirGLB(a.approach_dir), host: null, dev: d } : null;
    }
    const h = M.hostOf(name), e = h && M.placedBoard(cfg, h.board), a = h && M.hostAnchor(this.data, h.board);
    if (!e || !a) return null;
    const hp = this._boardPose(e, cfg);
    return { a, pos: toGLB(a.position_mm).applyQuaternion(hp.quat).add(hp.pos), quat: hp.quat.clone().multiply(quatOf(a.rotation)),
      dir: dirGLB(a.approach_dir).applyQuaternion(hp.quat), host: { board: h.board, pose: hp, mode: e.mode } };
  }

  /** How far a plugged board may move toward its host beyond the anchor (engagement, unless something would cut in). */
  _shift(board, anchorName, ap) {
    const key = `${board}@${ap.dev?.model ?? ''}@${anchorName}@${ap.host?.mode ?? ''}@${ap.host ? M.rowOf(this.cfg.boards.find(b => b.board === ap.host.board)?.anchor)?.device : ''}`;
    if (this.plugShift.has(key)) return this.plugShift.get(key);
    const want = ap.a.engagement_mm ?? 0, d = ap.dir;
    const axis = ['x', 'y', 'z'].reduce((a, k) => Math.abs(d[k]) > Math.abs(d[a]) ? k : a, 'x');
    const sgn = Math.sign(d[axis]), others = ['x', 'y', 'z'].filter(k => k !== axis);
    const mating = (this.lib.desc(board)?.mating_connectors ?? []).map(c => c.name), hide = this._hidden(board);
    const skipB = (m) => mating.some(n => m.name.startsWith(n)) || m.name.startsWith('Panel_') || hide.includes(m.group);
    let hostTpl, hostPos, hostQuat, skipH;
    if (!ap.host) {
      hostTpl = ap.dev.tpl; hostPos = ap.dev.pos; hostQuat = new THREE.Quaternion();
      skipH = (m) => (ap.a.connectors ?? []).some(c => m.name.startsWith(c)) || m.name.startsWith('Panel_');
    } else {
      const ports = this.lib.desc(ap.host.board)?.ports ?? [];
      const objs = (ap.a.connectors ?? []).map(n => ports.find(p => p.name === n)?.object ?? n);
      const hidden = ap.host.mode === 'desk' ? [] : this._hidden(ap.host.board);
      hostTpl = this.tpl.get(ap.host.board); hostPos = ap.host.pose.pos; hostQuat = ap.host.pose.quat;
      skipH = (m) => objs.some(c => m.name.startsWith(c)) || m.name.startsWith('Panel_') || hidden.includes(m.group);
    }
    const bb = this._boxes(this.tpl.get(board), skipB, ap.pos, ap.quat), hb = this._boxes(hostTpl, skipH, hostPos, hostQuat);
    let s = want / 1000;
    const eps = 1e-5;
    for (const b of bb) for (const h of hb) {
      if (others.some(k => b.max[k] <= h.min[k] + eps || b.min[k] >= h.max[k] - eps)) continue;
      const gap = sgn > 0 ? h.min[axis] - b.max[axis] : b.min[axis] - h.max[axis];
      if (gap < -eps) continue;
      s = Math.min(s, Math.max(0, gap));
    }
    const out = { m: s, mm: Math.round(s * 10000) / 10, want, limitedBy: s * 1000 < want - 0.05, host: ap.host?.board ?? null };
    this.plugShift.set(key, out);
    return out;
  }

  /** Per-mesh world boxes of a template placed at (pos, quat), skipping some meshes. */
  _boxes(tpl, skip, pos, quat) {
    return tpl.meshes.filter(m => !skip(m)).map(m => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      return m.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)).multiply(m.matrix));
    });
  }

  /** Pose of a placed board: plugged into its anchor, or standing on the desk in a work spot. */
  _boardPose(entry, cfg = this.cfg) {
    if (entry.mode === 'desk') {
      const d = this.lib.desc(entry.board) ?? {}, b = d.bbox_mm ?? { xmin: -100, xmax: 100, ymin: -50, ymax: 50, zmin: 0 };
      const o = d.desk_pose?.desk_origin_in_model_mm ?? [(b.xmin + b.xmax) / 2, (b.ymin + b.ymax) / 2, b.zmin];
      const lift = M.needsGenderChanger(this.lib, entry.board) ? STANDOFF : 0;
      // spots: right in front of the stack when no board hangs from the bottom device (shortest cables), then the work spots;
      // a board with a dSPACE unit goes first
      const near = !cfg.boards.some(x => x.mode === 'plug' && this._rootDevice(x, cfg) === 0);
      const withPartner = (x) => M.partnersOf(this.data, x.board).length > 0;
      // the highest rows (longest way down) get the nearest spots
      const order = cfg.boards.filter(x => x.mode === 'desk').sort((p, q) => withPartner(q) - withPartner(p) || this._rootDevice(q, cfg) - this._rootDevice(p, cfg));
      const spots = [...(near ? [{ x: HIL_AT.x + 0.06, zBack: HIL_AT.z + 0.08 }] : []), ...(order.some(withPartner) && !near ? [WORK.partnerSlot] : []), ...WORK.slots];
      const slot = spots[Math.min(order.indexOf(entry), spots.length - 1)];
      const z = slot.zBack != null ? slot.zBack + (b.ymax - b.ymin) / 2000 : slot.z;
      const pos = new THREE.Vector3(slot.x, DESK.TOP + lift, z).sub(toGLB(o));
      return { pos, quat: new THREE.Quaternion(), off: pos.clone().add(new THREE.Vector3(0, 0.05, 0)) };
    }
    const ap = this._anchorPose(entry.anchor, cfg);
    const sh = this._shift(entry.board, entry.anchor, ap);
    if (cfg === this.cfg) this.lastShift.set(entry.board, sh);
    const pos = ap.pos.clone().addScaledVector(ap.dir, sh.m);
    return { pos, quat: ap.quat, off: pos.clone().addScaledVector(ap.dir, -(ap.a.travel_mm ?? 80) / 1000) };
  }

  /** `before`: the controllers that already stand there; the next one stands in front of them. */
  _partnerPose(device, before = []) {
    const taken = before.reduce((z, c) => { const b = this.lib.desc(c)?.bbox_mm; return z + (b ? (b.ymax - b.ymin) / 1000 : 0.2) + 0.02; }, 0);
    const d = this.lib.desc(device)?.bbox_mm ?? { xmin: -100, xmax: 100, ymin: -100, ymax: 100, zmin: 0 };
    const pos = new THREE.Vector3(WORK.partnerX0 - d.xmin / 1000, DESK.TOP - d.zmin / 1000, WORK.partnerZ0 + taken + d.ymax / 1000);
    return { pos, quat: new THREE.Quaternion(), off: pos.clone().add(new THREE.Vector3(0, 0.05, 0)) };
  }

  _seatPose(entry, i, cfg = this.cfg) {
    const s = M.seatsOf(this.lib, entry.board)[i], bp = this._boardPose(entry, cfg);
    const q = bp.quat.clone().multiply(quatOf(s.rotation));
    const pos = toGLB(s.position_mm).applyQuaternion(bp.quat).add(bp.pos);
    const d = dirGLB(s.approach_dir).applyQuaternion(bp.quat);
    return { pos, quat: q, off: pos.clone().addScaledVector(d, -(s.travel_mm ?? 60) / 1000) };
  }

  /** The two connectors a row's flat cables start from: a device row's front connectors, or J3/J4 of a pass-through board. {p, d} each. */
  _rowConnectors(anchorName) {
    const r = M.rowOf(anchorName);
    if (r) {
      const d = this.devs[r.device], a = d && M.hilAnchors(this.data, d.model).find(x => x.name === r.name);
      return (a?.connectors ?? []).map(n => d.desc.front_ports?.find(p => p.name === n)).filter(Boolean)
        .map(p => ({ p: d.pos.clone().add(toGLB([p.center_mm.x, p.center_mm.y - 4, p.center_mm.z])), d: new THREE.Vector3(0, 0, 1) }));
    }
    const h = M.hostOf(anchorName), ho = this.objs.get(`${h.board}#0`), a = M.hostAnchor(this.data, h.board), ports = this.lib.desc(h.board)?.ports ?? [];
    return (a?.connectors ?? []).map(n => ports.find(p => p.name === n)).filter(Boolean).map(p => this._port(ho, p));
  }

  /** The device a board's row belongs to (following pass-through boards down to the device row). */
  _rootDevice(entry, cfg = this.cfg) {
    let a = entry.anchor;
    for (let n = 0; n < 6; n++) { const r = M.rowOf(a); if (r) return r.device; const h = M.hostOf(a); a = cfg.boards.find(b => b.board === h?.board)?.anchor; }
    return -1;
  }

  // ---------- space check for a direct plug ----------

  /** World boxes of a plugged board with its controllers (seated ones, else the first that fits each seat). */
  _envelope(entry, cfg) {
    const mating = (this.lib.desc(entry.board)?.mating_connectors ?? []).map(c => c.name), hide = this._hidden(entry.board);
    const bp = this._boardPose(entry, cfg);
    const out = this._boxes(this.tpl.get(entry.board), (m) => mating.some(n => m.name.startsWith(n)) || m.name.startsWith('Panel_') || hide.includes(m.group) || m.name.startsWith('DeskStandoffs'), bp.pos, bp.quat);
    M.seatsOf(this.lib, entry.board).forEach((s, i) => {
      const c = entry.seats[i] ?? (s.accepts ?? []).find(x => this.tpl.has(x));
      if (!c) return;
      const sp = this._seatPose(entry, i, cfg);
      out.push(...this._boxes(this.tpl.get(c), (m) => m.name.startsWith('Panel_'), sp.pos, sp.quat));
    });
    return out;
  }

  /**
   * Would `board`, plugged directly in `cfg`, cut into another device of the stack or another plugged
   * board (each with its controllers)? -> the name of what it hits, or null.
   */
  _clash(cfg, board) {
    const e = M.placedBoard(cfg, board);
    if (!e || e.mode !== 'plug') return null;
    const own = this._rootDevice(e, cfg), mine = this._envelope(e, cfg).map(b => b.clone().expandByScalar(-0.001));
    const hits = (boxes) => boxes.some(o => mine.some(b => b.intersectsBox(o)));
    for (const d of this.devs) {
      if (d.i === own) continue;
      if (hits(this._boxes(d.tpl, (m) => m.name.startsWith('Panel_'), d.pos, new THREE.Quaternion()))) return `the ${d.devName}${this.devs.length > 1 ? ` (ID ${d.i})` : ''} ${d.i > own ? 'above' : 'below'}`;
    }
    const chain = (x) => { const s = new Set([x.board]); let a = x.anchor; for (let n = 0; n < 6; n++) { const h = M.hostOf(a); if (!h) break; s.add(h.board); a = cfg.boards.find(b => b.board === h.board)?.anchor; } return s; };
    const mineChain = chain(e);
    for (const o of cfg.boards) {
      if (o.board === board || o.mode !== 'plug' || mineChain.has(o.board) || chain(o).has(board)) continue;
      if (hits(this._envelope(o, cfg))) return `the ${this.name(o.board)} on ${M.rowLabel(this.data, cfg, o.anchor)}`;
    }
    return null;
  }

  // ---------- open / close / state ----------

  async open(cfg) {
    await this._build();
    this.group.visible = true;
    this.viewer.tickers.add(this._tick);
    $('#desk-panel').hidden = false;
    await this.apply(cfg ?? this.cfg, false);
  }

  close() {
    this.group.visible = false;
    this.viewer.tickers.delete(this._tick);
    this._finish();
    $('#desk-panel').hidden = true;
  }

  commit(cfg, message = null) {
    this.past.push(this.cfg);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    return this.apply(cfg, true, message);
  }
  undo() { if (this.past.length) { this.future.push(this.cfg); this.apply(this.past.pop(), true, ['Undone.', 'ok']); } }
  redo() { if (this.future.length) { this.past.push(this.cfg); this.apply(this.future.pop(), true, ['Redone.', 'ok']); } }

  async apply(cfg, animate = true, message = null) {
    cfg = M.normalizeDesk(this.data, cfg);
    const stackChanged = cfg.devices.join(',') !== this.cfg.devices.join(',') || !this.devs.length;
    this.cfg = cfg;
    await this._placeDevices();
    this.netSwitch.visible = cfg.devices.length > 1;
    this._labels();
    if (this.target && !M.rows(this.data, cfg).some(r => r.anchor === this.target)) this.target = null;
    this._layout(animate && !stackChanged);
    if (this.selected?.startsWith('dev:') ? +this.selected.slice(4) >= this.devs.length : this.selected && this.objs.get(this.selected)?.at !== 'placed') this.select(null);
    this._looks();
    if (!this.anims.size) this._cables(); else this._clearCables();
    this._render(message);
    this.onChange(this.cfg);
    if (this.selected) this.onSelect(this.selected);
    this._showSelection();
  }

  _layout(animate) {
    const seen = new Set();
    const copies = (c) => [...this.objs.values()].filter(o => o.id === c && o.kind === 'controller');
    const place = (o, pose, how, where) => {
      seen.add(o.key);
      o.where = where;
      if (o.kind === 'board') this._boardLook(o, how);
      this._moveTo(o, pose, animate, how);
    };
    for (const e of this.cfg.boards) {
      const b = this.objs.get(`${e.board}#0`);
      if (b) place(b, this._boardPose(e), e.mode === 'desk' ? 'desk' : 'plug', { board: e.board });
      const pick = (c, at) => { const all = copies(c).filter(x => !seen.has(x.key)); return all.find(x => x.where?.board === e.board && x.where?.seat === at) ?? all.find(x => x.at === 'rest') ?? all[0]; };
      e.seats.forEach((c, i) => { const o = c && pick(c, i); if (o) place(o, this._seatPose(e, i), 'seat', { board: e.board, seat: i }); });
      if (e.partner) { const o = pick(e.partner, 'partner'); if (o) place(o, this._partnerPose(e.partner, this.cfg.boards.slice(0, this.cfg.boards.indexOf(e)).map(b => b.partner).filter(Boolean)), 'desk', { board: e.board, seat: 'partner' }); }
    }
    for (const o of this.objs.values()) {
      if (seen.has(o.key)) continue;
      if (o.kind === 'board') this._boardLook(o, 'rest');
      if (o.at !== 'rest') this._moveTo(o, o.rest, animate, 'rest');
      o.where = null;
    }
  }

  /** Standoffs hidden when plugged (desk_pose), extra standoffs shown while on a cable. */
  _boardLook(o, how) {
    for (const n of this._hidden(o.id)) { const g = o.obj.getObjectByName(n); if (g) g.visible = how !== 'plug'; }
    const s = o.obj.getObjectByName('DeskStandoffs');
    if (s) s.visible = how === 'desk';
  }

  _moveTo(o, pose, animate, how) {
    o.target = pose;
    const from = o.obj.position.clone(), to = pose.pos;
    const done = from.distanceTo(to) < 1e-5 && o.obj.quaternion.angleTo(pose.quat) < 1e-4;
    o.at = how === 'rest' ? 'rest' : 'placed';
    if (done) return;
    const lift = 0.09, pts = [];
    if (how === 'rest') {
      const back = o.offBack ?? from;
      pts.push(back, new THREE.Vector3(back.x, Math.max(back.y, to.y) + lift, back.z), new THREE.Vector3(to.x, to.y + lift, to.z), to);
    } else {
      const off = pose.off;
      pts.push(new THREE.Vector3(from.x, Math.max(from.y, off.y) + lift, from.z), new THREE.Vector3(off.x, off.y + (how === 'plug' ? lift * 0.6 : 0.02), off.z), off, to);
    }
    o.offBack = how === 'rest' ? null : pose.off;
    if (!animate) { o.obj.position.copy(to); o.obj.quaternion.copy(pose.quat); this.anims.delete(o.obj); return; }
    const all = [from, ...pts];
    const lens = all.slice(1).map((p, i) => p.distanceTo(all[i]));
    const L = lens.reduce((a, b) => a + b, 0) || 1;
    this.anims.set(o.obj, { all, lens, L, q0: o.obj.quaternion.clone(), q1: pose.quat.clone(), t0: performance.now(), dur: MOVE_MS * Math.min(1.4, 0.6 + L) });
    redraw();
  }

  /** One step of the running moves. -> true while something still moves (the view keeps drawing meanwhile). */
  _animate(now) {
    const had = this.anims.size;
    for (const [obj, a] of this.anims) {
      const k = Math.min(1, (now - a.t0) / a.dur), s = ease(k) * a.L;
      let acc = 0, i = 0;
      while (i < a.lens.length - 1 && acc + a.lens[i] < s) acc += a.lens[i++];
      const f = a.lens[i] ? (s - acc) / a.lens[i] : 1;
      obj.position.lerpVectors(a.all[i], a.all[i + 1], Math.min(1, f));
      obj.quaternion.slerpQuaternions(a.q0, a.q1, ease(k));
      if (k >= 1) this.anims.delete(obj);
    }
    if (had && !this.anims.size) this._cables();
    if (this.selected && had) this._showSelection();
    return had > 0;
  }

  _finish() {
    for (const [obj, a] of this.anims) { obj.position.copy(a.all[a.all.length - 1]); obj.quaternion.copy(a.q1); }
    if (this.anims.size) { this.anims.clear(); this._cables(); }
  }

  _looks() {
    if (!this.objs) return;
    const accent = new THREE.Color(this.theme?.accent ?? '#e90c17');
    const any = this.cfg.boards.length > 0;
    const ok = new Map(this.data.controllers.map(c => [c, any && M.fits(this.data, this.cfg, c)]));
    for (const o of this.objs.values()) {
      let look = 'normal';
      if (any && o.kind === 'controller' && o.at === 'rest') look = ok.get(o.id) ? 'hot' : 'dim';
      if (o.look === look) continue;
      o.look = look;
      o.obj.traverse(m => {
        if (!m.isMesh || !m.userData.base) return;
        const b = m.userData.base, x = m.material;
        if (x.emissive) { x.emissive.copy(look === 'hot' ? accent : b.e); x.emissiveIntensity = look === 'hot' ? 0.45 : 1; }
        x.transparent = look === 'dim' ? true : b.tr;
        x.opacity = look === 'dim' ? 0.28 : b.op;
        x.needsUpdate = true;
      });
    }
  }

  // ---------- cables ----------

  _clearCables() { this.cables?.dispose(); this.cables = null; }

  _port(o, port) {
    const t = o.target;
    return { p: toGLB(port.position_mm).applyQuaternion(t.quat).add(t.pos), d: dirGLB(port.facing ?? [0, 0, 1]).applyQuaternion(t.quat) };
  }

  /** The board's ends of the two flat cables: HIL_* ports, else the ports on its mating connectors, else the mating connectors themselves. */
  _hilPorts(board) {
    const d = this.lib.desc(board), ports = d?.ports ?? [];
    const named = ports.filter(p => /^HIL_/.test(p.name));
    if (named.length) return named;
    const mates = d?.mating_connectors ?? [];
    const byObj = mates.map(m => ports.find(p => p.object === m.name)).filter(Boolean);
    if (byObj.length === mates.length && byObj.length) return byObj;
    return mates.map(m => ({ name: m.name, position_mm: m.face_centre_mm, facing: m.face_normal ?? [0, 1, 0] }));
  }

  _devPoint(d, c) { return d.pos.clone().add(toGLB([c.x, c.y, c.z])); }

  /**
   * Network (USB for one device; through the switch for more), paralleling cables, flat cables of boards on
   * the desk, Sub-D cables one by one and the BNC bundle to a desk partner. Records the cable plan for the parts list.
   */
  _cables() {
    this._clearCables();
    const list = [], T = DESK.TOP + 0.004, plan = { par: [], io: [], counts: { flat: 0, subd: 0, bnc: 0, par: 0 } };
    const tubeAbove = (v, r) => v.clone().setY(Math.max(v.y, T + r));
    const back = (d, name) => d.desc.back_ports?.find(p => p.name === name);
    if (this.devs.length === 1) {
      const d = this.devs[0], usb = back(d, 'Port_USB') ?? back(d, 'Port_Ethernet');
      if (usb && this.laptopUsb) {
        const p = this._devPoint(d, { ...usb.center_mm, y: usb.center_mm.y + 4 }), L = this.laptopUsb;
        const pts = [p, p.clone().add(new THREE.Vector3(0, 0, -0.04)), new THREE.Vector3(p.x - 0.02, T, p.z - 0.08),
          new THREE.Vector3(HIL_AT.x - 0.3, T, p.z - 0.06), new THREE.Vector3(L.x + 0.1, T, L.z - 0.02), new THREE.Vector3(L.x + 0.03, T + 0.004, L.z), L];
        list.push({ id: 'usb', type: 'pc', radius: 2, route: pts.map(v => ({ p: mm(tubeAbove(v, 0.0025)) })) });
      }
    } else {
      // every device's Ethernet port to the switch at the back left, the switch to the laptop
      const swBack = new THREE.Vector3(SWITCH.x, DESK.TOP + SWITCH.h / 2, SWITCH.z - SWITCH.d / 2);
      this.devs.forEach((d, k) => {
        const eth = back(d, 'Port_Ethernet');
        if (!eth) return;
        const p = this._devPoint(d, { ...eth.center_mm, y: eth.center_mm.y + 4 }), jack = swBack.clone().add(new THREE.Vector3(-0.06 + k * 0.026, 0, -0.002));
        const pts = [p, p.clone().add(new THREE.Vector3(0, 0, -0.05)), new THREE.Vector3(p.x - 0.03 - k * 0.01, T, p.z - 0.09 - k * 0.01),
          new THREE.Vector3(jack.x + 0.05, T, jack.z - 0.08 - k * 0.012), new THREE.Vector3(jack.x, T + 0.006, jack.z - 0.04), jack];
        list.push({ id: `lan${k}`, type: 'pc', radius: 2.2, route: pts.map(v => ({ p: mm(tubeAbove(v, 0.0025)) })) });
      });
      const up = swBack.clone().add(new THREE.Vector3(0.05, 0, 0)), L = this.laptopLan;
      const pts = [up, up.clone().add(new THREE.Vector3(0, 0, -0.03)), new THREE.Vector3(up.x + 0.12, T, up.z - 0.02), new THREE.Vector3(L.x + 0.08, T, L.z - 0.05), L];
      list.push({ id: 'lan-pc', type: 'pc', radius: 2.2, route: pts.map(v => ({ p: mm(tubeAbove(v, 0.0025)) })) });
    }
    // paralleling: HSSL1 of device n to HSSL2 of device n+1, behind the stack (rack cable rules and products)
    if (this.cfg.cluster && this.devs.length > 1) {
      for (let k = 0; k < this.devs.length - 1; k++) {
        const a = this.devs[k], b = this.devs[k + 1], ha = hsslOf(a.desc), hb = hsslOf(b.desc);
        if (!ha || !hb) continue;
        const pa = mm(this._devPoint(a, { x: ha.hssl1[0], y: ha.hssl1[1], z: ha.hssl1[2] })), pb = mm(this._devPoint(b, { x: hb.hssl2[0], y: hb.hssl2[1], z: hb.hssl2[2] }));
        const c = deskParallelCable(this.lib, hilKey(this.lib, a.product), hilKey(this.lib, b.product), pa, pb, Math.max(pa[1], pb[1]) + 34 + k * 6);
        list.push({ id: `par${k}`, type: 'par', radius: 3.5, route: c.route });
        plan.par.push({ product: c.product, name: c.productName ?? `paralleling cable, ${c.lengthM.toFixed(2)} m (no ${c.hssl} cable that long)`, lengthM: c.fitM ?? c.lengthM, hssl: c.hssl });
        plan.counts.par++;
      }
    }
    const out = (q, dist) => q.p.clone().addScaledVector(q.d, dist);
    for (const e of this.cfg.boards) {
      const bo = this.objs.get(`${e.board}#0`);
      if (!bo) continue;
      if (e.mode === 'desk') {
        const ports = this._hilPorts(e.board), conns = this._rowConnectors(e.anchor);
        const centre = conns.reduce((c, x) => c.add(x.p), new THREE.Vector3()).divideScalar(Math.max(1, conns.length));
        let need = 0;
        conns.forEach((sc, i) => {
          const bp = ports[i];
          if (!bp) return;
          const s = sc.p, q = this._port(bo, bp), q1 = out(q, 0.03);
          const h = new THREE.Vector3(s.x - q1.x, 0, s.z - q1.z), far = h.length() > 0.2;
          h.normalize();
          const side = new THREE.Vector3(-h.z, 0, h.x), sgn = Math.sign(s.clone().sub(centre).dot(side)) || (i ? 1 : -1);
          const off = side.clone().multiplyScalar(sgn * 0.034), lift = T + i * 0.0015;
          const s1 = s.clone().addScaledVector(sc.d, 0.03), s9 = s.clone().addScaledVector(sc.d, 0.09);
          const mids = far ? [new THREE.Vector3(s9.x + off.x, lift, s9.z + off.z), new THREE.Vector3(q1.x + h.x * 0.08 + off.x, lift, q1.z + h.z * 0.08 + off.z)]
            : [Object.assign(s1.clone().lerp(q1, 0.5), { y: Math.max(T, Math.min(s1.y, q1.y) - 0.012) })];
          const pts = [s, s1, ...mids, q1, q.p];
          let last = [-h.z, -h.x, 0];
          const ws = pts.map((v, k) => {
            const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
            const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz);
            if (l > 0.004) last = [-tz / l, -tx / l, 0];
            return last;
          });
          list.push({ id: `flat:${e.board}:${i}`, type: 'io', width: 61, floor: DESK.TOP + 0.0015, route: pts.map((v, k) => ({ p: mm(v), w: ws[k] })) });
          need = Math.max(need, pathLen(pts) * 1.08);
          plan.counts.flat++;
        });
        if (conns.length) plan.io.push({ board: e.board, needM: need });
      }
      const po = e.partner && [...this.objs.values()].find(o => o.where?.board === e.board && o.where?.seat === 'partner');
      if (!po) continue;
      const bPorts = this.lib.desc(e.board)?.ports ?? [], dPorts = this.lib.desc(e.partner)?.ports ?? [];
      const used = new Set();
      for (const bp of bPorts.filter(p => /^Sub-D/i.test(portType(p)))) {
        const dp = dPorts.find(p => !used.has(p.name) && portType(p) === portType(bp));
        if (!dp) continue;
        used.add(dp.name);
        const a = this._port(bo, bp), b = this._port(po, dp), a1 = out(a, 0.05), b1 = out(b, 0.06);
        const mid = a1.clone().lerp(b1, 0.5); mid.y = Math.max(a1.y, b1.y) + 0.04;
        list.push({ id: `subd${plan.counts.subd}`, type: 'par', radius: 3.6, route: [a.p, a1, mid, b1, b.p].map(v => ({ p: mm(v) })) });
        plan.counts.subd++;
      }
      const bnc = (o, ports) => {
        const qs = ports.filter(p => portType(p) === 'BNC').map(p => this._port(o, p));
        if (!qs.length) return null;
        return { p: qs.reduce((s, q) => s.add(q.p), new THREE.Vector3()).divideScalar(qs.length), d: qs.reduce((s, q) => s.add(q.d), new THREE.Vector3()).normalize(), n: qs.length };
      };
      const fa = bnc(bo, bPorts), fb = bnc(po, dPorts);
      if (fa && fb) {
        const n = Math.min(fa.n, fb.n), a1 = out(fa, 0.07), b1 = out(fb, 0.08);
        const mid = a1.clone().lerp(b1, 0.5); mid.y = Math.max(a1.y, b1.y) + 0.06;
        list.push({ id: 'bnc', type: 'par', radius: Math.min(16, 2.4 * Math.sqrt(n)), route: [fa.p, a1, mid, b1, fb.p].map(v => ({ p: mm(v) })) });
        plan.counts.bnc += n;
      }
    }
    // spare pairs on the pegboard: one leaves for each board on a cable
    const onCable = this.cfg.boards.filter(b => b.mode === 'desk').length;
    this.pegPairs?.forEach((g, k) => { g.visible = k >= onCable; });
    for (const c of list) if (c.type !== 'io') c.floor = DESK.TOP + 0.0015;      // nothing dips into the desk
    this.cables = drawCables(list);
    this.group.add(this.cables.group);
    const sig = JSON.stringify(plan);
    if (sig !== JSON.stringify(this.cablePlan)) { this.cablePlan = plan; this.onChange(this.cfg); }
  }

  /**
   * Cable products for the parts list: one paralleling cable per pair in a cluster, and one HIL IO cable
   * set per board on a cable, of a fitting length (none when the board's package includes one long enough).
   * -> [{product, name, qty, lengthM}]
   */
  cableItems() {
    const items = new Map(), R = this.lib.rules.io_connection, sets = R?.cable_variants?.[R.default_variant] ?? {};
    const inc = this.data.stack.cabling?.included_cable_set_m ?? {}, slack = this.data.stack.cabling?.slack_m ?? 0.05;
    const add = (product, name, lengthM) => {
      const k = `${product}@${lengthM}`, e = items.get(k) ?? { product, name, qty: 0, lengthM };
      e.qty++; items.set(k, e);
    };
    for (const c of this.cablePlan.par) if (c.product) add(c.product, c.name, c.lengthM);
    for (const c of this.cablePlan.io) {
      const need = c.needM + slack;
      if (inc[c.board] && need <= inc[c.board]) continue;
      const fit = Object.keys(sets).map(Number).sort((a, b) => a - b).find(l => l >= need);
      if (fit != null) add(sets[String(fit)] ?? sets[fit.toFixed(1)], this.name(sets[String(fit)] ?? sets[fit.toFixed(1)]), fit);
      else add('hil-io-cable-set', this.name('hil-io-cable-set'), Math.ceil(need * 10) / 10);
    }
    return [...items.values()];
  }

  // ---------- clicks, selection, removing ----------

  click(key) {
    if (key?.startsWith('dev:')) return this.selectDevice(+key.slice(4));
    const o = this.objs?.get(key);
    if (!o) return;
    if (o.at !== 'rest') { this.select(this.selected === key ? null : key); return; }
    const { data } = this;
    if (o.kind === 'board') return this._place(o.id, null);
    const r = M.canSeat(data, this.cfg, o.id);
    if (!r.ok) return this._render([r.reason, 'warn']);
    const seats = M.seatsOf(this.lib, r.board);
    this.commit(M.seat(data, this.cfg, o.id), [r.partner ? `${this.name(o.id)} beside the ${this.name(r.board)}, cabled to it.`
      : `${this.name(o.id)} seated on the ${this.name(r.board)}${seats.length > 1 ? `, seat ${r.seat + 1} (${seats[r.seat].name})` : ''}.`, 'ok']);
  }

  /** Put a board on the target row (or the first free one); a direct plug that would collide is refused with the cable offered. */
  _place(board, mode) {
    const { data } = this, target = this.target;
    const r = M.canPlug(data, this.cfg, board, mode, target);
    if (!r.ok) return this._render([r.reason, 'warn']);
    const next = M.plug(data, this.cfg, board, mode, target), where = M.rowLabel(data, next, r.anchor);
    if (r.mode === 'plug') {
      const hit = this._clash(next, board);
      if (hit) {
        const withC = M.seatsOf(this.lib, board).length ? ' with its controller' : '';
        const cable = M.mountings(this.lib, board).includes('desk');
        return this._render([`Plugged straight into ${where}, the ${this.name(board)}${withC} would cut into ${hit}.${cable ? ' Connect it by HIL IO cable instead: it then stands on the desk.' : ''}`, 'warn',
          cable ? { label: 'Connect by cable', run: () => this._place(board, 'desk') } : null]);
      }
    }
    this.target = null;
    const gc = r.mode === 'desk' && M.needsGenderChanger(this.lib, board) ? ' (with a DIN41612 gender changer set)' : '';
    this.commit(next, [r.mode === 'plug' ? `${this.name(board)} plugged into ${where}.` : `${this.name(board)} on the desk, flat cables to ${where}${gc}.`, 'ok']);
  }

  /** Choose a device: its first free row (top first) takes the next board. */
  selectDevice(i) {
    const rows = M.rows(this.data, this.cfg).filter(r => r.device === i);
    this.target = (rows.find(r => !this.cfg.boards.some(b => b.anchor === r.anchor)) ?? rows[0])?.anchor ?? null;
    this.selected = `dev:${i}`;
    this._showSelection();
    this._render();
    this.onSelect(this.selected);
  }

  setTarget(anchor) {
    this.target = this.target === anchor ? null : anchor;
    if (this.selected && !this.selected.startsWith('dev:')) this.selected = null;
    this._showSelection(); this._render();
    this.onSelect(this.selected);
  }

  select(key) {
    this.selected = key && (key.startsWith('dev:') || this.objs.get(key)?.at === 'placed') ? key : null;
    this._showSelection();
    for (const li of document.querySelectorAll('.desk-parts li[data-key]')) li.classList.toggle('sel', li.dataset.key === this.selected);
    this.onSelect(this.selected);
  }

  _showSelection() {
    if (!this.hilite) return;
    const sel = this.selected, o = sel && !sel.startsWith('dev:') && this.objs.get(sel);
    if (o) return this.hilite.userData.show(new THREE.Box3().setFromObject(o.obj));
    if (this.target) {
      // the target row: a box around its two connectors
      const r = M.rowOf(this.target), d = r && this.devs[r.device], a = d && M.hilAnchors(this.data, d.model).find(x => x.name === r.name);
      if (a) {
        const b = new THREE.Box3();
        for (const n of a.connectors ?? []) {
          const p = d.desc.front_ports?.find(x => x.name === n);
          if (!p) continue;
          const c = this._devPoint(d, p.center_mm), s = p.size_mm ?? { x: 90, y: 4, z: 12 };
          b.expandByPoint(c.clone().add(new THREE.Vector3(s.x / 2000, s.z / 2000, 0.004))).expandByPoint(c.clone().sub(new THREE.Vector3(s.x / 2000, s.z / 2000, 0.004)));
        }
        return this.hilite.userData.show(b.isEmpty() ? null : b);
      }
    }
    if (sel?.startsWith('dev:')) return this.hilite.userData.show(new THREE.Box3().setFromObject(this.devs[+sel.slice(4)]?.obj ?? new THREE.Object3D()));
    this.hilite.userData.show(null);
  }

  remove(key = this.selected) {
    const o = key && this.objs.get(key);
    if (!o || o.at !== 'placed') return;
    if (o.kind === 'board') {
      const kept = M.unplug(this.cfg, o.id).boards, all = this.cfg.boards.filter(b => !kept.includes(b));
      const n = all.reduce((k, b) => k + [...b.seats, b.partner].filter(Boolean).length, 0) + all.length - 1;
      this.commit(M.unplug(this.cfg, o.id), [`${this.name(o.id)} back in the parts area${n ? `, with ${n > 1 ? `the ${n} items` : 'the item'} on it` : ''}.`, 'ok']);
    } else this.commit(M.unseat(this.cfg, o.where.board, o.where.seat), [`${this.name(o.id)} back in the parts area.`, 'ok']);
  }

  /** Plugged <-> by HIL IO cable; a switch to plugged gets the same space check as a new plug. */
  setMounting(key, mode) {
    const o = this.objs.get(key);
    if (!o) return;
    const next = M.setMounting(this.data, this.cfg, o.id, mode), e = M.placedBoard(next, o.id), where = M.rowLabel(this.data, next, e.anchor);
    if (mode === 'plug') {
      const hit = this._clash(next, o.id);
      if (hit) return this._render([`Plugged straight into ${where}, the ${this.name(o.id)} would cut into ${hit}. It stays on the cable.`, 'warn']);
    }
    this.commit(next, [mode === 'desk' ? `${this.name(o.id)} on the desk, flat cables to ${where}.` : `${this.name(o.id)} plugged into ${where}.`, 'ok']);
  }

  // ---------- the stack ----------

  /** Set the number of devices (1 to max); a fifth is refused with the way to rack mode. */
  setCount(n) {
    const devs = this.cfg.devices;
    const next = n > devs.length ? [...devs, ...Array(n - devs.length).fill(devs[devs.length - 1])] : devs.slice(0, Math.max(1, n));
    const r = M.canStack(this.data, next);
    if (!r.ok) return this._render([r.reason + (r.rack ? '.' : ''), 'warn', r.rack ? { label: 'Switch to rack mode', run: () => this.onRackMode() } : null]);
    const lost = this.cfg.boards.filter(b => !M.setDevices(this.data, this.cfg, next).boards.some(x => x.board === b.board)).length;
    this.commit({ ...this.cfg, devices: next, cluster: this.cfg.cluster && M.canCluster(this.data, next) },
      [`${next.length} device${next.length > 1 ? 's' : ''} on the desk.${lost ? ` ${lost} board${lost > 1 ? 's' : ''} went back to the parts area.` : ''}`, 'ok']);
  }

  /** Every device of the stack becomes `product`. */
  setModel(product) {
    const next = this.cfg.devices.map(() => product);
    this.commit({ ...this.cfg, devices: next, cluster: this.cfg.cluster && M.canCluster(this.data, next) }, [`${next.length > 1 ? `${next.length} × ` : ''}${this.name(product)} on the desk.`, 'ok']);
  }

  /** One device of a mixable stack becomes `product`. */
  setDevice(i, product) {
    const next = this.cfg.devices.map((d, k) => k === i ? product : d), r = M.canStack(this.data, next);
    if (!r.ok) return this._render([r.reason, 'warn']);
    this.commit({ ...this.cfg, devices: next }, [`ID ${i} is now a ${this.name(product)}.`, 'ok']);
  }

  // ---------- what the info panel shows ----------

  describe(key) {
    const o = this.objs.get(key);
    if (!o) return null;
    const d = this.lib.desc(o.id) ?? {}, det = this.lib.details.products[o.id];
    const e = o.where && M.placedBoard(this.cfg, o.where.board);
    let kind;
    const actions = [];
    if (o.kind === 'board') {
      const where = M.rowLabel(this.data, this.cfg, e?.anchor);
      kind = `Interface board · ${e?.mode === 'desk' ? `on the desk, flat cables to ${where}` : `plugged into ${where}`}`;
      const front = M.frontOf(this.cfg, o.id);
      if (front.length) kind += ` · the ${front.map(f => this.name(f.board)).join(', ')} in its front`;
      actions.push({ label: e?.mode === 'desk' ? 'Remove from the desk' : 'Unplug', run: () => this.remove(key) });
      const can = M.mountings(this.lib, o.id);
      if (can.length > 1) {
        const byDesign = M.declared(this.lib, o.id).includes('desk');
        actions.push(e?.mode === 'desk' ? { label: 'Plug in directly', run: () => this.setMounting(key, 'plug') }
          : { label: byDesign ? 'Stand on the desk instead' : 'Connect by cable', run: () => this.setMounting(key, 'desk') });
      }
    } else {
      const seat = o.where?.seat, seats = M.seatsOf(this.lib, o.where?.board);
      kind = seat === 'partner' ? `Controller · beside the ${this.name(o.where.board)}` : `Controller · seated on the ${this.name(o.where?.board)}${seats.length > 1 ? ` (${seats[seat]?.name})` : ''}`;
      actions.push({ label: 'Remove', run: () => this.remove(key) });
    }
    const types = {};
    for (const p of d.ports ?? []) types[portType(p)] = (types[portType(p)] ?? 0) + 1;
    const pairs = this.data.onBoard.filter(p => p.board === o.id || p.controller === o.id).map(p => this.name(p.board === o.id ? p.controller : p.board));
    const rows = [['Part number', det?.sku ?? d.sku ?? null], ['Manufacturer', d.manufacturer ?? null], ['Mounting', d.mounting ?? (o.kind === 'controller' ? 'seated on a board' : null)],
      ['Seats', (d.seat_anchors ?? []).map(s => s.name)], ['Ports', Object.entries(types).map(([t, n]) => `${n} × ${t}`)], ['Goes with', [...new Set(pairs)]], ['Works with', o.kind === 'board' ? worksWith(this.lib, o.id) : []]];
    if (o.kind === 'board' && e?.mode === 'desk') rows.push(['Cable', M.needsGenderChanger(this.lib, o.id) ? 'HIL IO cable set and a DIN41612 gender changer set' : 'HIL IO cable set']);
    const notes = [...(d.notes ?? []), ...(d.not_modelled ? [`Not modelled: ${d.not_modelled}`] : []), ...(d.note ? [d.note] : [])];
    return { id: o.id, title: this.name(o.id), kind, rows, notes, actions,
      hide: o.kind === 'board' && e?.mode !== 'desk' ? this._hidden(o.id) : [] };
  }

  // ---------- checks ----------

  /** Problems on the desk as it stands: a footprint crossing a desk edge, below or floating above the desk top, overlaps. */
  check() {
    this._finish();
    const out = [], eps = 0.001, T = DESK.TOP;
    const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; };
    const boxOf = (obj) => { obj.updateMatrixWorld(true); const b = new THREE.Box3(); obj.traverse(m => { if (m.isMesh && shown(m)) b.expandByObject(m); }); return b; };
    const units = [];
    for (const d of this.devs) units.push({ name: `${d.devName} (ID ${d.i})`, box: boxOf(d.obj), ground: d.i === 0, key: `dev:${d.i}`, dev: d });
    for (const n of ['Oscilloscope', 'Laptop', 'NetworkSwitch']) { const o = this.group.getObjectByName(n); if (o && shown(o)) units.push({ name: n, box: boxOf(o), ground: true, key: n }); }
    for (const o of this.objs.values()) {
      const e = o.where && M.placedBoard(this.cfg, o.where.board);
      const ground = o.at === 'rest' || o.where?.seat === 'partner' || (o.kind === 'board' && e?.mode === 'desk');
      units.push({ name: `${this.name(o.id)}${o.copy ? ` (${o.copy + 1})` : ''}`, box: boxOf(o.obj), ground, key: o.key, o, e });
    }
    for (const u of units) {
      const b = u.box;
      if (b.min.x < DESK.X0 - eps || b.max.x > DESK.X1 + eps || b.min.z < DESK.Z0 - eps || b.max.z > DESK.Z1 + eps) out.push(`${u.name} crosses a desk edge`);
      if (b.min.y < T - eps) out.push(`${u.name} cuts into the desk top`);
      if (u.ground && b.min.y > T + 0.012 + (u.o?.kind === 'board' ? STANDOFF : 0)) out.push(`${u.name} floats ${Math.round((b.min.y - T) * 1000)} mm above the desk`);
    }
    // stacked devices rest on the one below
    for (const d of this.devs.slice(1)) { const below = units[d.i - 1].box, me = units[d.i].box; if (Math.abs(me.min.y - below.max.y) > 0.002) out.push(`${d.devName} (ID ${d.i}) doesn't rest on the device below (${Math.round((me.min.y - below.max.y) * 1000)} mm)`); }
    const related = (a, b) => {
      const r = (x, y) => (x.dev && y.o?.kind === 'board' && y.e?.mode === 'plug' && M.rowOf(y.e.anchor)?.device === x.dev.i)
        || (y.o?.kind === 'board' && y.e?.mode === 'plug' && M.hostOf(y.e.anchor)?.board === x.o?.id)
        || (y.o?.kind === 'controller' && y.o.where?.seat !== 'partner' && y.o.where?.board === x.o?.id)
        || (x.dev && y.dev && Math.abs(x.dev.i - y.dev.i) === 1);
      return r(a, b) || r(b, a);
    };
    const shrink = (b) => b.clone().expandByScalar(-0.0015);
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      const a = units[i], b = units[j];
      if (related(a, b)) continue;
      if (shrink(a.box).intersectsBox(shrink(b.box))) out.push(`${a.name} overlaps ${b.name}`);
    }
    return out;
  }

  // ---------- panel ----------

  _wire() {
    const hil = $('#desk-hil');
    for (const id of this.data.deviceChoices) {
      const b = el('button', '', this.name(id)); b.type = 'button'; b.dataset.hil = id;
      b.addEventListener('click', () => { if (this.cfg.devices.some(d => d !== id)) this.setModel(id); });
      hil.append(b);
    }
    $('#desk-count-minus').addEventListener('click', () => this.setCount(this.cfg.devices.length - 1));
    $('#desk-count-plus').addEventListener('click', () => this.setCount(this.cfg.devices.length + 1));
    $('#desk-cluster').addEventListener('change', (e) => this.commit({ ...this.cfg, cluster: e.target.checked },
      [e.target.checked ? `The ${this.cfg.devices.length} devices run as one cluster: paralleling cables at the back, IDs 0 to ${this.cfg.devices.length - 1}.` : 'The devices run independently: no paralleling cables.', 'ok']));
    $('#desk-clear').addEventListener('click', () => this.commit({ ...this.cfg, boards: [] }, ['Everything back in the parts area. Undo brings it back.', 'ok']));
    $('#desk-undo').addEventListener('click', () => this.undo());
    $('#desk-redo').addEventListener('click', () => this.redo());
    addEventListener('keydown', (e) => {
      if ($('#desk-panel').hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      // capture phase, and stopped here: in desk mode these keys never reach the rack editor
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected && !this.selected.startsWith('dev:')) { stop(); this.remove(); return; }
      if (e.key === 'Escape' && (this.selected || this.target)) { this.target = null; this.select(null); this._render(); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.stopImmediatePropagation(); return; }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { stop(); this.undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { stop(); this.redo(); }
    }, true);
  }

  _render(message) {
    const c = this.cfg, n = c.devices.length;
    for (const b of document.querySelectorAll('#desk-hil button')) b.setAttribute('aria-pressed', String(c.devices.every(d => d === b.dataset.hil)));
    $('#desk-count').textContent = String(n);
    $('#desk-count-minus').disabled = n <= 1;
    $('#desk-cluster').checked = !!c.cluster;
    $('#desk-cluster').disabled = n < 2 || !M.canCluster(this.data, c.devices);
    $('#desk-cluster').title = n > 1 && $('#desk-cluster').disabled ? 'These HIL devices can\'t be paralleled with each other.' : '';
    $('#desk-undo').disabled = !this.past.length;
    $('#desk-redo').disabled = !this.future.length;
    const msg = $('#desk-msg');
    if (message) {
      msg.replaceChildren(el('span', '', message[0]));
      if (message[2]) { const b = el('button', 'btn small', message[2].label); b.type = 'button'; b.addEventListener('click', message[2].run); msg.append(' ', b); }
      msg.className = `note ${message[1] ?? ''}`; msg.hidden = false;
    }
    // rows of the stack, top device first, and what occupies them; a click chooses the row for the next board
    const rowsUl = $('#desk-rows'), rowEls = [];
    for (let i = n - 1; i >= 0; i--) {
      const head = el('li', 'dev-head'), d = c.devices[i];
      head.append(el('span', 'nm', `${n > 1 ? `ID ${i} · ` : ''}${this.name(d)}`));
      const group = this.data.deviceChoices.filter(x => x !== d && M.canStack(this.data, c.devices.map((y, k) => (k === i ? x : y))).ok);
      if (n > 1 && group.length) {
        const sel = el('select', 'dev-model'); sel.setAttribute('aria-label', `Model of device ID ${i}`);
        for (const x of [d, ...group]) { const op = el('option', '', this.name(x)); op.value = x; sel.append(op); }
        sel.value = d;
        sel.addEventListener('change', () => this.setDevice(i, sel.value));
        head.append(sel);
      }
      rowEls.push(head);
      for (const r of M.rows(this.data, c).filter(x => x.device === i)) {
        const occ = c.boards.find(b => b.anchor === r.anchor), front = occ && c.boards.find(b => M.hostOf(b.anchor)?.board === occ.board);
        const li = el('li', 'row'), b = el('button', 'part-row'); b.type = 'button';
        const label = M.rowLabel(this.data, c, r.anchor).split(' · ').pop();
        const what = !occ ? 'free' : `${this.name(occ.board)}${occ.mode === 'desk' ? ' (by cable)' : ''}${front ? ` → ${this.name(front.board)}` : ''}`;
        b.append(el('span', 'nm', label), el('span', 'where', what));
        b.addEventListener('click', () => this.setTarget(r.anchor));
        li.classList.toggle('sel', this.target === r.anchor);
        li.append(b);
        rowEls.push(li);
      }
    }
    rowsUl.replaceChildren(...rowEls);
    for (const [list, kind] of [['#desk-boards', 'board'], ['#desk-controllers', 'controller']]) {
      const all = [...this.objs?.values() ?? []].filter(o => o.kind === kind), parts = [];
      for (const o of [...all.filter(x => x.at === 'placed'), ...all.filter(x => x.at !== 'placed')]) {
        const li = el('li'); li.dataset.key = o.key;
        const b = el('button', 'part-row'); b.type = 'button';
        const k = this.data.copies.get(o.id) > 1 ? ` (${o.copy + 1})` : '';
        const e = o.where && M.placedBoard(c, o.where.board);
        const where = o.at !== 'placed' ? 'parts area'
          : o.kind === 'board' ? `${e?.mode === 'desk' ? 'by cable to ' : ''}${M.rowLabel(this.data, c, e?.anchor)}`
          : o.where.seat === 'partner' ? `beside the ${this.name(o.where.board)}` : `on the ${this.name(o.where.board)}`;
        b.append(el('span', 'nm', this.name(o.id) + k), el('span', 'where', where));
        if (o.look === 'hot') b.classList.add('fits'); else if (o.look === 'dim') b.classList.add('dim');
        b.addEventListener('click', () => this.click(o.key));
        li.append(b);
        if (o.at === 'placed') {
          const x = el('button', 'btn small rm', '✕'); x.type = 'button';
          x.title = o.kind === 'board' ? 'Unplug (Delete)' : 'Remove (Delete)';
          x.setAttribute('aria-label', `${o.kind === 'board' ? 'Unplug' : 'Remove'} ${this.name(o.id)}`);
          x.addEventListener('click', () => this.remove(o.key));
          li.append(x);
          li.classList.add('placed');
        }
        li.classList.toggle('sel', o.key === this.selected);
        parts.push(li);
      }
      $(list).replaceChildren(...parts);
    }
    $('#desk-note').textContent = this.target ? `The next board goes to ${M.rowLabel(this.data, c, this.target)}. Esc clears the choice.`
      : !c.boards.length ? 'Click a board to put it on the first free row from the top, or choose a row (or a device) first.'
      : 'Click an item in use to select it; Delete removes it.';
  }
}
