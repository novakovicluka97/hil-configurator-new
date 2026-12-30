// Desk mode in 3D: a lab desk with a stack of one to four HIL devices, the boards in front of it, the dSPACE units on both sides,
// a laptop and a small network switch. The rules are in deskmodel.js, the panel with the 2D view and the clicks in it in
// deskpanel.js, where things stand and the size of the table in desklayout.js, the table itself and the scenery in deskroom.js, the
// cable harness in harness.js, saving in desksaved.js. Nothing here names a board or a device, and every size is read from the
// 3D models: a product that an admin adds needs no change here.
//
// A part is made when it comes on the desk and thrown away when it leaves. Its key: the id of a board, and for a controller the id
// of its board and the place on it ("b3/0", "b3/partner").
//
// A board plugs straight into its device. A board that has no DIN connectors of its own (its HIL connectors lie on top, or
// stand at its back edge) goes with that edge against the row (_plugPoint). With two boards on one device
// _wire looks which of them fits in which row. Only when there is no way for both does one stand on the table, on an IO cable.
//
// Nothing may cut into anything else. When what is plugged into one device needs more height than there is below the board of a
// device above it, that device and all above it move up on a small wooden riser (_lifts). The riser is only for the picture: it is
// no product, it is in no list, and it comes and goes by itself.
//
// Every change is one undo step (Ctrl+Z / Ctrl+Y, or the Undo / Redo buttons).
import * as THREE from 'three';
import { toGLB, highlightBox } from './assembly.js';
import { drawCables } from './cabledraw.js';
import { routeLength, ioCableSets } from './cables.js';
import { buildDimensions } from './dimensions.js';
import { deskParallelCable, hsslOf } from './deskcables.js';
import { TABLE, columns, row, tableFor } from './desklayout.js';
import { table, laptop, networkSwitch, riser } from './deskroom.js';
import { planEnd, planHarness, drawHarness } from './harness.js';
import { pairPorts, portType } from './deskports.js';
import * as M from './deskmodel.js';
import { hilKey } from './rackmodel.js';
import { textPlane, drawLabel } from './textures.js';
import { Library } from './library.js';
import { redraw } from './redraw.js';
import { DeskPanel } from './deskpanel.js';
import { DeskSaved } from './desksaved.js';

const T = TABLE.TOP;
// Units beside the stack: one with its connectors at the front has its front face at AHEAD, level with the front of a board, so the
// harness runs straight across. The others stand with their middle at MIDDLE. BACK: nothing stands further back; the network cables run there.
const AHEAD = 0.09, MIDDLE = 0.05, BACK = -0.28;
// from the corner that the network cables go round (desklayout.js) to the laptop and to the switch
const LAPTOP = { dx: -0.233, z: 0.1, yaw: 0.25 };
// the cables behind the stack run to the left in lanes, each straight into its own jack of the switch
const LANE = { first: -0.352, step: 0.02 };
const SWITCH = { dx: -0.208, z: LANE.first - 2 * LANE.step, w: 0.15, h: 0.032, d: 0.1 };
// Risers: t the thickness of the wood, min the least one lifts by, step the heights they come in, gap the air above what is below.
const RISER = { t: 0.016, min: 0.03, step: 0.01, gap: 0.006 };
// IO cable: half the width of its plugs (both ribbons) and of the ribbons, half their thickness, how far a plug sticks out, and the
// room it needs to come down behind a board on the table.
const IO = { plug: 'io-cable-plug', wide: 0.1215, band: 0.106, plugH: 0.0078, bandH: 0.003, out: 0.036, land: 0.1, width: 81 };
/** The start view: straight at the middle of the table, from a little above. Filled in by _frame, when the size of the table is known. */
export const DESK_VIEW = {
  fitAspect: 1.34,          // the desk is wide: on a narrower screen the camera steps back (viewer.reset)
  position: new THREE.Vector3(0, 2.3, 3.8),
  target: new THREE.Vector3(0, 0.72, 0),
  snapTarget: () => new THREE.Vector3(0, 0.8, 0),
  snapDist: () => 3.7,
};
const MOVE_MS = 950, RIDE_MS = 520;
export const FITS = '#1a8f3c';                    // green: it can go here (the same green as in the rack)

const ease = (k) => k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** glTF metres -> desk millimetres in the FreeCAD axes (x right, y back, z up), for cabledraw. */
const mm = (v) => [v.x * 1000, -v.z * 1000, v.y * 1000];
const dirGLB = ([x, y, z]) => new THREE.Vector3(x, z, -y).normalize();
const quatOf = (rot) => rot?.angle_deg ? new THREE.Quaternion().setFromAxisAngle(dirGLB(rot.axis ?? [0, 0, 1]), THREE.MathUtils.degToRad(rot.angle_deg)) : new THREE.Quaternion();
const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; };
const boxOf = (obj) => { obj.updateMatrixWorld(true); const b = new THREE.Box3(); obj.traverse(m => { if (m.isMesh && shown(m)) b.expandByObject(m); }); return b; };
const union = (boxes) => boxes.reduce((a, b) => a.union(b), new THREE.Box3());
/** The boxes round a cable, piece by piece, along the curve it is drawn with (harness.js). `from`: the connector it starts at. */
const cableBoxes = (pts, r, from = null) => {
  const c = new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(24);
  if (from) c.unshift(from);
  return c.slice(1).map((p, i) => new THREE.Box3().setFromPoints([p, c[i]]).expandByScalar(r));
};
const over = (a, b, k, by = 0.003) => a.min[k] < b.max[k] + by && b.min[k] < a.max[k] + by;
const clash = (A, B) => A.some((a) => B.some((b) => ['x', 'y', 'z'].every((k) => over(a, b, k, -0.0004))));

export class DeskMode {
  /** @param {{viewer, lib, adapter, anchors, compat, passthrough, stack}} o  the packed interfaces/*.json files */
  constructor({ viewer, lib, adapter, anchors, compat, passthrough, stack }) {
    Object.assign(this, { viewer, lib, adapter });
    this.data = M.deskData(lib, anchors, compat, passthrough, stack);
    this.cfg = M.emptyDesk(this.data.deviceChoices.includes('hil404') ? 'hil404' : this.data.deviceChoices[0]);
    this.past = []; this.future = [];
    this.selected = null;            // key of an item, or `dev:<i>`
    this.hold = null;                // what waits for its new place: { key, id, kind }
    this.spots = [];                 // the places it can go (deskmodel.js), green in the 3D view and in the 2D view
    this.devs = []; this.risers = []; this.harness = [];
    this.tpl = new Map();            // id -> its loaded 3D model
    this.objs = new Map();           // key -> { key, id, kind, obj, target, where: { id: of the board, seat }, spot }
    this.plugShift = new Map(); this.space = new Map(); this.wired = new Map();       // worked out once per combination
    this.room = tableFor({});
    this.turn = 0;
    this.group = new THREE.Group(); this.group.name = 'DeskMode'; this.group.visible = false;
    viewer.scene.add(this.group);
    this.anims = new Map();
    this.picks = [];
    this.show = { dims: true, io: true, pc: true, par: true };     // the ticks of the View menu
    this.cablePlan = { par: [], io: [], counts: { subd: 0, bnc: 0, par: 0 } };
    this.onChange = () => {};
    this.onSelect = () => {};
    this.onRackMode = () => {};
    this._tick = (now) => this._animate(now);
    this.panel = new DeskPanel(this);
    this.saved = new DeskSaved(this);
  }

  name(id) { return this.lib.product(id)?.name ?? this.lib.desc(id)?.name ?? id; }
  get cableCount() { return this.cablePlan.counts; }

  // ---------- building ----------

  async _build() {
    return this.built ??= (async () => {
      const { group } = this;
      this.laptop = await laptop(this.adapter, T, { x: 0, z: LAPTOP.z, yaw: LAPTOP.yaw });
      this.netSwitch = networkSwitch(T, { ...SWITCH, x: 0 });
      this.netSwitch.rotation.y = -Math.PI / 2;                 // its jacks look at the stack
      this.stackGroup = new THREE.Group(); this.stackGroup.name = 'DeskStack';
      this.hilite = highlightBox(this.theme?.accent ?? '#e90c17');
      group.add(this.laptop.obj, this.netSwitch, this.stackGroup, this.hilite);
      this._setRoom(tableFor({}));
      this.setShow({});
      if (this.theme) this.setTheme(this.theme);
    })();
  }

  /** The 3D models a setup needs. -> the ids whose model could not be loaded */
  async _load(cfg) {
    const ids = new Set(cfg.boards.flatMap((b) => [b.board, ...b.seats, b.partner]).filter(Boolean)), bad = new Set();
    const get = async (id, put) => { try { put(await this.lib.template(id)); } catch (e) { console.warn(`Desk: ${id} has no usable 3D model.`, e); bad.add(id); } };
    await Promise.all([...[...ids].filter((id) => !this.tpl.has(id)).map((id) => get(id, (t) => this.tpl.set(id, t))),
      ...cfg.devices.map((d) => M.modelOf(this.lib, d)).flatMap((m) => [this.lib.loadDesc(m), this.lib.template(m).then((t) => this.tpl.set(m, t))])]);
    return bad;
  }

  /** The table in the size the plan asks for, and what stands at its left end. */
  _setRoom(room) {
    const same = this.table && ['X0', 'X1', 'Z1', 'corner'].every((k) => Math.abs(room[k] - this.room[k]) < 1e-6);
    this.room = room;
    if (same) return;
    const follow = this.group.visible && this.table && this.viewer.atStart();
    this.table?.userData.dispose();
    this.group.add(this.table = table(room));
    this.laptop.obj.position.x = room.corner + LAPTOP.dx;
    this.netSwitch.position.x = room.corner + SWITCH.dx;
    this._frame();
    if (follow) this.viewer.reset();                 // a deeper table: step back, unless the visitor chose a view of their own
    this.sizes();
  }

  /** The start view: the whole table in the middle of the picture, with its sizes beside it while they are shown. */
  _frame() {
    const { X0, X1, Z1 } = this.room, more = Z1 - TABLE.Z1, beside = this.show.dims ? 0.36 : 0, mid = (X0 + X1) / 2;
    const back = ((X1 - X0 + 2 * beside) * 1.07) / (2 * Math.tan(THREE.MathUtils.degToRad(19)) * DESK_VIEW.fitAspect) + 0.3 + more * 0.62, tilt = THREE.MathUtils.degToRad(30);
    DESK_VIEW.target.set(mid, T - 0.02, more / 2);
    DESK_VIEW.position.copy(DESK_VIEW.target).add(V(0, Math.sin(tilt) * back, Math.cos(tilt) * back));
    DESK_VIEW.snapTarget = () => V(mid, T, more / 2);
    DESK_VIEW.snapDist = (view) => (view === 'left' || view === 'right' ? back * 0.75 + more * 0.3 : back);
  }

  setTheme(t) {
    this.theme = t; this.hilite?.userData.setColor(t.accent); this.dims?.setTheme(t);
    this._labels();
  }

  /** The ticks of the View menu: { dims (one tick for all modes), io (cables to a controller), pc (network), par (paralleling) }. */
  setShow(v) {
    Object.assign(this.show, v);
    if (!this.table) return;
    this.dims.group.visible = this.show.dims;
    this.cables?.setVisible({ io: this.show.io, pc: this.show.pc, usb: this.show.pc, par: this.show.par });
    for (const h of this.harness) h.visible = this.show.io;
    if ('dims' in v) { this._frame(); if (v.dims && this.group.visible) this.viewer.setStock(DESK_VIEW); }      // the sizes stand beside the table: step back to show them
    redraw();
  }

  /** The size of the table, drawn in the 3D view. Called again when the table grows, or the visitor changes the units. */
  sizes() {
    if (!this.table) return;
    const { X0, X1, Z0, Z1 } = this.room;
    this.dims?.dispose();
    this.dims = buildDimensions({ outer_mm: { width: (X1 - X0) * 1000, depth: (Z1 - Z0) * 1000, height: T * 1000 }, footprint_mm: { y: [-Z1 * 1000, -Z0 * 1000] } },
      this.theme ?? { label: '#414042', bg: '#e6e7e8' }, { apart: true });
    this.dims.group.position.x = (X0 + X1) / 2;
    this.dims.group.visible = this.show.dims;
    this.group.add(this.dims.group);
  }

  // ---------- the stack ----------

  /** The devices, one on top of another. Rebuilt when the stack changes. y0: where a device stands without any riser. */
  _placeDevices() {
    const sig = this.cfg.devices.join(',');
    if (this.devSig === sig) return;
    this.devSig = sig;
    for (const d of this.devs) { this.anims.delete(d.obj); for (const m of d.meshes) this._unpick(m); }
    this.stackGroup.clear();
    this.devs = [];
    let base = T;
    for (const [i, product] of this.cfg.devices.entries()) {
      const model = M.modelOf(this.lib, product), tpl = this.tpl.get(model), desc = this.lib.desc(model) ?? {}, bx = Library.box(tpl);
      const obj = new THREE.Group(), body = tpl.scene.clone(true), meshes = [];
      body.traverse(o => { if (o.isMesh) { o.userData.item = { desk: `dev:${i}` }; meshes.push(o); this.picks.push(o); } });
      // device ID on the front panel, top left (shown with more than one device: it is how the panel tells them apart)
      const status = desc.front_ports?.find(p => p.name === 'Status_Light');
      const fz = -((status?.center_mm.y ?? -2) / 1000) + 0.0012, w = (desc.dimensions_mm?.width_overall ?? 290) / 1000;
      const label = textPlane(0.05, 0.016, 4000, drawLabel(`ID ${i}`, '#e90c17'), this.viewer.renderer);
      label.position.set(-w / 2 + 0.06, ((desc.dimensions_mm?.height_body ?? 55) - 9) / 1000, fz);
      label.name = `DeviceID${i}`;
      obj.add(body, label);
      const y0 = base - bx.min.y;
      obj.position.set(0, y0, 0);
      this.stackGroup.add(obj);
      this.devs.push({ i, product, model, desc, tpl, obj, box: bx, y0, lift: 0, pos: V(0, y0, 0), meshes, label, devName: this.name(product) });
      base = y0 + bx.max.y;
    }
    this._labels();
  }

  _unpick(m) { const k = this.picks.indexOf(m); if (k >= 0) this.picks.splice(k, 1); }

  _labels() {
    for (const d of this.devs) {
      d.label.visible = this.devs.length > 1;
      d.label.userData.redraw?.(drawLabel(`ID ${d.i}`, this.theme?.accent ?? '#e90c17'));
    }
  }

  // ---------- the plan: where everything goes ----------

  /**
   * Works out a whole setup without drawing it. `lift`: take these heights instead of its own.
   * -> { wire: Map board id -> { row, cabled } for the boards on a device, lift: [per device], poses: Map board id -> pose,
   *      bays: Map board id -> pose of its unit beside the stack, deep: where the boards in the stack end, runs: the boards on an IO cable, room, aisle }
   */
  _plan(cfg, lift = null) {
    const roots = this.devs.map((d) => cfg.boards.filter((b) => M.rowOf(b.anchor)?.device === d.i)), wire = new Map();
    for (const d of this.devs) for (const [id, w] of this._wire(cfg, d, roots[d.i])) wire.set(id, w);
    const boards = roots.flat(), direct = boards.filter((e) => !wire.get(e.id).cabled), hung = boards.filter((e) => wire.get(e.id).cabled);
    const dev = (e) => this.devs[M.rowOf(e.anchor).device];
    const front = this.devs.map(() => []);
    for (const e of direct) front[dev(e).i].push(...this._space(cfg, e, dev(e), wire.get(e.id).row));
    const deep = Math.max(0.06, ...front.flat().map((b) => b.max.z)) + 0.02;
    for (const e of hung) front[dev(e).i].push(...this._band(dev(e), wire.get(e.id).row, deep));
    lift ??= this._lifts(front);

    const poses = new Map(), pose = (e, at) => { poses.set(e.id, at); for (const c of cfg.boards) if (M.hostOf(c.anchor)?.id === e.id) pose(c, this._plug(c.board, this._frontOf(e.board, at))); };
    for (const e of direct) pose(e, this._plug(e.board, this._rowOf(dev(e), wire.get(e.id).row, lift[dev(e).i])));
    // boards on an IO cable stand in front, that of the lowest device first
    const runs = hung.map((e) => {
      const a = this._row(dev(e), wire.get(e.id).row), at = { pos: V((a.position_mm[0] - this._plugPoint(e.board).at[0]) / 1000, T, 0), quat: new THREE.Quaternion() };
      const ground = union(this._around(cfg, e, at, true));
      at.pos.y += T - ground.min.y + 0.0005;
      return { e, at, dev: dev(e), a, ground };
    }).sort((p, q) => p.dev.i - q.dev.i);
    const line = row(runs.map((r) => ({ key: r.e.id, z: [r.ground.min.z, r.ground.max.z] })), { from: deep, land: IO.land });
    for (const r of runs) {
      r.at.pos.z = line.at.get(r.e.id);
      r.at.off = r.at.pos.clone().add(V(0, 0.09, 0.02));
      r.top = r.ground.max.y + (r.at.pos.y - T);
      pose(r.e, r.at);
    }

    let reach = 0;
    const units = cfg.boards.filter((b) => b.partner && poses.has(b.id)).map((e) => {
      const { ground, ahead } = this._unit(e), at = poses.get(e.id), ends = this._ends(e, at), level = M.rootDevice(cfg, e);
      const mouths = ends ? [1, -1].map((s) => planEnd(ends, s).mouth) : [at.pos];
      reach = Math.max(reach, ...mouths.map((p) => Math.abs(p.x)));
      const start = mouths[0].z, far = Math.max(0, start - 0.16);      // a board further out takes its unit along
      const want = Math.max(BACK - ground.min.z, far + (ahead ? AHEAD - this._size(e.partner).max.z : MIDDLE - (ground.min.z + ground.max.z) / 2));
      return { key: e.id, start: Math.round(start / 0.08), level, x: [ground.min.x, ground.max.x], z: [ground.min.z, ground.max.z], want, side: ahead ? 1 : -1 };
    });
    const c = columns(units, { reach }), bays = new Map();
    for (const e of cfg.boards) {
      const u = c.at.get(e.id);
      if (!u) continue;
      const pos = V(u.x, T - this._size(e.partner).min.y, u.z);
      bays.set(e.id, { side: u.side, pos, quat: new THREE.Quaternion(), off: pos.clone().add(V(0, 0.05, 0)) });
    }
    return { wire, lift, poses, bays, deep, runs, aisle: c.aisle, beside: Math.max(...this.devs.map((d) => d.box.max.x)), room: tableFor({ left: c.left, right: c.right, front: Math.max(c.front, line.front) }) };
  }

  /** Every board with what hangs in its front: [e, ...]. */
  _tree(cfg, e) { return [e, ...cfg.boards.filter((b) => M.hostOf(b.anchor)?.id === e.id).flatMap((b) => this._tree(cfg, b))]; }
  /** What is the same for two boards that look alike: the products, not their ids. */
  _sig(cfg, e) { return this._tree(cfg, e).map((b) => [b.board, ...b.seats, b.partner].join(',')).join('/'); }

  /**
   * The boards of one device and their rows: Map id -> { row, cabled }. One board: the lower row. Two boards: both straight in when
   * there is a way (a flat one below, a tall one above); if not, one of them goes on the table, on an IO cable. That is rather a board that is
   * made to stand there. The cable leaves below the board that stays, or above it.
   */
  _wire(cfg, d, list) {
    const rows = M.boardRows(this.data, d.model).map((a) => a.name), out = new Map();
    if (!list.length) return out;
    if (list.length === 1 || rows.length < 2) { list.forEach((e, i) => out.set(e.id, { row: rows[Math.min(i, rows.length - 1)], cabled: i > 0 })); return out; }
    const [p, q] = list, key = `${d.model}|${this._sig(cfg, p)}|${this._sig(cfg, q)}`, [low, up] = rows;
    let way = this.wired.get(key);
    if (!way) {
      const space = (e, r) => this._space(cfg, e, d, r), band = (stays, r) => this._band(d, r, union(stays).max.z + 0.02);
      const stands = (e) => this.lib.desc(e.board)?.mounting === 'desk', hang = stands(p) && !stands(q) ? [0, 1] : [1, 0];
      const ways = [[[low, false], [up, false]], [[up, false], [low, false]], ...hang.flatMap((h) => [[low, up], [up, low]].map(([out_, stay]) => { const w = []; w[h] = [out_, true]; w[1 - h] = [stay, false]; return w; }))];
      way = ways.find(([a, b]) => {
        const A = a[1] ? null : space(p, a[0]), B = b[1] ? null : space(q, b[0]);
        return !clash(A ?? band(B, a[0]), B ?? band(A, b[0]));
      }) ?? ways[2];
      this.wired.set(key, way);
    }
    list.forEach((e, i) => out.set(e.id, i < 2 ? { row: way[i][0], cabled: way[i][1] } : { row: up, cabled: true }));
    return out;
  }

  /** The space in front of a device that a board and all on it take, while the device stands without a riser. */
  _space(cfg, e, d, rowName) {
    const key = `${this.devSig}|${d.i}|${rowName}|${this._sig(cfg, e)}`;
    if (!this.space.has(key)) this.space.set(key, this._around(cfg, e, this._plug(e.board, this._rowOf(d, rowName, 0))));
    return this.space.get(key);
  }

  /** The boxes round a board at `at` and everything on it: the controllers, the boards in its front, the cables that leave them on either side. `free`: it stands on the table, on its own feet. */
  _around(cfg, e, at, free = false) {
    const mating = (this.lib.desc(e.board)?.mating_connectors ?? []).map(c => c.name), hide = free ? [] : this._hidden(e.board);
    const out = this._boxes(this.tpl.get(e.board), (m) => (!free && mating.some(n => m.name.startsWith(n))) || m.name.startsWith('Panel_') || hide.includes(m.group), at.pos, at.quat);
    e.seats.forEach((c, i) => { if (c) { const sp = this._seatPose(e, i, at); out.push(...this._boxes(this.tpl.get(c), (m) => m.name.startsWith('Panel_'), sp.pos, sp.quat)); } });
    const ends = e.partner && this._ends(e, at);
    if (ends) for (const s of [1, -1]) for (const c of planEnd(ends, s).cables) out.push(...cableBoxes(c.pts, Math.max(c.r, 0.004), c.at));
    for (const b of cfg.boards) if (M.hostOf(b.anchor)?.id === e.id) out.push(...this._around(cfg, b, this._plug(b.board, this._frontOf(e.board, at))));
    return out;
  }

  /** The space an IO cable takes from a row to `deep`, where the boards of the stack end. */
  _band(d, rowName, deep) {
    const a = this._row(d, rowName), y = d.y0 + a.position_mm[2] / 1000, z = -a.position_mm[1] / 1000;
    const flat = (w, h, to) => new THREE.Box3(V(-w, y - h, z), V(w, y + h, to));
    return [flat(IO.wide, IO.plugH, z + IO.out + 0.006), flat(IO.band, IO.bandH, Math.max(deep, z + 0.06))];
  }

  /**
   * How far each device has to move up so that nothing cuts into anything. Two things in front of the stack need air between
   * them only when they stand over one another. From the bottom to the top: a device that moves takes all above it along.
   */
  _lifts(front) {
    const out = [];
    let lift = 0;
    for (const d of this.devs) {
      let need = lift;
      for (let k = 0; k < d.i; k++) for (const a of front[k]) for (const b of front[d.i]) {
        if (over(a, b, 'x') && over(a, b, 'z')) need = Math.max(need, a.max.y + out[k] + RISER.gap - b.min.y);
      }
      if (need > lift + 1e-5) lift += Math.max(RISER.min, Math.ceil((need - lift) / RISER.step - 1e-6) * RISER.step);
      out.push(lift);
    }
    return out;
  }

  /** The real size of a part (its own frame, metres). */
  _size(id) { const t = this.tpl.get(id); return t.size ??= Library.box(t); }

  /** A unit beside the stack: the ground it needs, with the plugs in its front, and whether its connectors are there. */
  _unit(e) {
    const key = `unit|${e.board}|${e.partner}`;
    if (!this.space.has(key)) {
      const ground = this._size(e.partner).clone(), at = { pos: V(0, 0, 0), quat: new THREE.Quaternion() }, ends = this._pairs(e).map(([, q]) => this._port(at, q));
      for (const s of ends.length ? [1, -1] : []) for (const c of planEnd(ends, s).cables) for (const b of cableBoxes(c.pts, c.r)) { ground.min.z = Math.min(ground.min.z, b.min.z); ground.max.z = Math.max(ground.max.z, b.max.z); }
      this.space.set(key, { ground, ahead: ends.some((p) => p.d.z > 0.7) });
    }
    return this.space.get(key);
  }

  /**
   * The wooden risers: one under every device that moved up more than the one below it. A riser stands on the desk, or on the
   * riser below it, and goes over all devices in between. The lower ones are a little wider, so each has a firm stand.
   */
  _risers() {
    for (const r of this.risers) { r.obj.removeFromParent(); r.obj.geometry.dispose(); }
    const up = this.devs.filter((d) => d.lift > (this.devs[d.i - 1]?.lift ?? 0) + 1e-5), wide = (d) => (d.desc.dimensions_mm?.width_overall ?? 300) / 1000;
    let outer = 0;
    const out = [];
    for (const [k, d] of [...up.entries()].reverse()) {
      const under = this.devs.slice(up[k - 1]?.i ?? 0, d.i), foot = k ? up[k - 1].pos.y + up[k - 1].box.min.y : T;
      outer = Math.max(Math.max(...under.map(wide), wide(d) - 0.03) + 0.022 + 2 * RISER.t, outer ? outer + 0.04 : 0);
      const deep = Math.max(...[...under, d].map((x) => (x.desc.dimensions_mm?.depth_body ?? x.desc.dimensions_mm?.depth_overall ?? 200) / 1000)), h = d.pos.y + d.box.min.y - foot;
      const obj = riser(outer, h, deep - 0.012, RISER.t);
      obj.position.set(0, foot, -0.008);
      this.stackGroup.add(obj);
      out.push({ obj, dev: d, foot, h });
    }
    this.risers = out;
    this._growRisers();
  }

  /** While a device still moves up, its riser grows along with it. */
  _growRisers() { for (const r of this.risers) r.obj.scale.y = Math.max(0.02, Math.min(1, (r.dev.obj.position.y + r.dev.box.min.y - r.foot) / r.h)); }

  // ---------- poses ----------

  /** Parts of a board's model that are only there while it lies on the desk. */
  _hidden(board) { return ['Standoffs', ...(this.lib.desc(board)?.desk_pose?.hide_when_plugged ?? [])]; }

  /** An anchor of a device: the row with this name, or its lowest one. */
  _row(d, name) { const all = M.hilAnchors(this.data, d.model); return all.find((x) => x.name === name) ?? all.at(-1); }
  /** Where a device row is in the picture, with the device `lift` higher than it stands by itself. */
  _rowOf(d, name, lift) {
    const a = this._row(d, name);
    return { a, pos: V(0, d.y0 + lift, 0).add(toGLB(a.position_mm)), quat: quatOf(a.rotation), dir: dirGLB(a.approach_dir), host: null, dev: d };
  }
  /** The same for the front of a pass-through board that is at `at`. */
  _frontOf(board, at) {
    const a = M.hostAnchor(this.data, board);
    return { a, pos: toGLB(a.position_mm).applyQuaternion(at.quat).add(at.pos), quat: at.quat.clone().multiply(quatOf(a.rotation)), dir: dirGLB(a.approach_dir).applyQuaternion(at.quat), host: { board, pose: at } };
  }

  /** The connectors of a board that go to the HIL device, analog (left) first: [{ p: mm in its own frame, up: does it look up? }]. */
  _hilPorts(board) {
    const d = this.lib.desc(board) ?? {}, own = d.mating_connectors?.map((c) => ({ p: c.face_centre_mm, up: false })), ports = (d.ports ?? []).filter(p => /^HIL_/.test(p.name) || p.facing?.[1] > 0.9);
    return (own?.length ? own : ports.map((p) => ({ p: p.position_mm, up: !(p.facing?.[1] > 0.9) }))).filter((c) => c.p).sort((a, b) => a.p[0] - b.p[0]);
  }

  /**
   * The point of a board (its own frame, mm) that goes onto the row's anchor. A board with DIN connectors has its origin there.
   * On the others it is worked out from the connectors to the HIL device: when they look back, the middle between them; when they
   * look up, the back edge of the board at the height of the connectors.
   */
  _plugPoint(board) {
    const d = this.lib.desc(board) ?? {}, hil = this._hilPorts(board);
    if (d.mating_connectors?.length || !hil.length) return { at: [0, 0, 0], push: null };
    const mid = (k) => hil.reduce((s, c) => s + c.p[k], 0) / hil.length;
    return hil[0].up ? { at: [mid(0), d.bbox_mm?.ymax ?? mid(1), mid(2) - 7], push: 0 } : { at: [mid(0), mid(1), mid(2)], push: null };
  }

  /** How far a plugged board may move toward its host beyond the anchor (engagement, unless something would cut in), in metres. */
  _shift(board, ap, at) {
    const key = `${board}@${ap.dev?.model ?? ap.host.board}@${ap.a.name}`;
    if (this.plugShift.has(key)) return this.plugShift.get(key);
    const want = ap.a.engagement_mm ?? 0, d = ap.dir;
    const axis = ['x', 'y', 'z'].reduce((a, k) => Math.abs(d[k]) > Math.abs(d[a]) ? k : a, 'x');
    const sgn = Math.sign(d[axis]), others = ['x', 'y', 'z'].filter(k => k !== axis);
    const own = this.lib.desc(board), mating = [...(own?.mating_connectors ?? []).map(c => c.name), ...(own?.ports ?? []).filter(p => p.facing?.[1] > 0.9).map(p => p.object ?? p.name)], hide = this._hidden(board);
    const skipB = (m) => mating.some(n => m.name.startsWith(n)) || m.name.startsWith('Panel_') || hide.includes(m.group);
    let hostTpl, hostPos, hostQuat, skipH;
    if (!ap.host) {
      hostTpl = ap.dev.tpl; hostPos = ap.pos.clone().sub(toGLB(ap.a.position_mm)); hostQuat = new THREE.Quaternion();
      skipH = (m) => (ap.a.connectors ?? []).some(c => m.name.startsWith(c)) || m.name.startsWith('Panel_');
    } else {
      const ports = this.lib.desc(ap.host.board)?.ports ?? [];
      const objs = (ap.a.connectors ?? []).map(n => ports.find(p => p.name === n)?.object ?? n), hidden = this._hidden(ap.host.board);
      hostTpl = this.tpl.get(ap.host.board); hostPos = ap.host.pose.pos; hostQuat = ap.host.pose.quat;
      skipH = (m) => objs.some(c => m.name.startsWith(c)) || m.name.startsWith('Panel_') || hidden.includes(m.group);
    }
    // an uploaded board can be one single piece, plugs and all. What of it must not cut in is measured at the upload (partfit.js)
    const rest = own?.rest_mm && new THREE.Box3().setFromPoints([toGLB(own.rest_mm.lo), toGLB(own.rest_mm.hi)]).applyMatrix4(new THREE.Matrix4().compose(at, ap.quat, V(1, 1, 1)));
    const bb = rest ? [rest] : this._boxes(this.tpl.get(board), skipB, at, ap.quat), hb = this._boxes(hostTpl, skipH, hostPos, hostQuat);
    let s = want / 1000;
    const eps = 1e-5;
    for (const b of bb) for (const h of hb) {
      if (others.some(k => b.max[k] <= h.min[k] + eps || b.min[k] >= h.max[k] - eps)) continue;
      const gap = sgn > 0 ? h.min[axis] - b.max[axis] : b.min[axis] - h.max[axis];
      if (gap < -eps) continue;
      s = Math.min(s, Math.max(0, gap));
    }
    this.plugShift.set(key, s);
    return s;
  }

  /** Per-mesh world boxes of a template placed at (pos, quat), skipping some meshes. */
  _boxes(tpl, skip, pos, quat) {
    const at = new THREE.Matrix4().compose(pos, quat, V(1, 1, 1)), m4 = new THREE.Matrix4();
    return tpl.meshes.filter(m => !skip(m)).map(m => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      return m.geometry.boundingBox.clone().applyMatrix4(m4.multiplyMatrices(at, m.matrix));
    });
  }

  /** Pose of a board plugged into `ap` (_rowOf, _frontOf). off: where it waits right before it is pushed in. */
  _plug(board, ap) {
    const plug = this._plugPoint(board), at = ap.pos.clone().sub(toGLB(plug.at).applyQuaternion(ap.quat));
    const pos = at.clone().addScaledVector(ap.dir, plug.push ?? this._shift(board, ap, at));
    return { pos, quat: ap.quat, off: pos.clone().addScaledVector(ap.dir, -(ap.a.travel_mm ?? 80) / 1000) };
  }

  /** Pose of a controller on seat i of a board that is at `bp`. */
  _seatPose(entry, i, bp) {
    const s = M.seatsOf(this.lib, entry.board)[i];
    const pos = toGLB(s.position_mm).applyQuaternion(bp.quat).add(bp.pos), d = dirGLB(s.approach_dir ?? [0, 0, -1]).applyQuaternion(bp.quat);
    return { pos, quat: bp.quat.clone().multiply(quatOf(s.rotation)), off: pos.clone().addScaledVector(d, -(s.travel_mm ?? 60) / 1000) };
  }

  _port(pose, port) {
    return { p: toGLB(port.position_mm).applyQuaternion(pose.quat).add(pose.pos), d: dirGLB(port.facing ?? [0, 0, 1]).applyQuaternion(pose.quat), type: portType(port) };
  }

  /** The connectors of a board and of its unit that a cable joins, in pairs. */
  _pairs(e) { return pairPorts(this.lib.desc(e.board)?.ports ?? [], this.lib.desc(e.partner)?.ports ?? []); }
  /** The board's end of them, with the board at `at`; null when nothing joins the two. */
  _ends(e, at) { const l = this._pairs(e); return l.length ? l.map(([p]) => this._port(at, p)) : null; }
  /** Both ends, as the setup stands: { a, b } or null. */
  _joined(e) {
    const at = this.plan.poses.get(e.id), bay = this.plan.bays.get(e.id), l = bay ? this._pairs(e) : [];
    return l.length ? { a: l.map(([p]) => this._port(at, p)), b: l.map(([, q]) => this._port(bay, q)) } : null;
  }

  // ---------- open / close / state ----------

  async open(cfg) {
    await this._build();
    this.group.visible = true;
    this.viewer.tickers.add(this._tick);
    this.panel.el.hidden = false;
    await this.apply(cfg ?? this.cfg, false);
  }

  close() {
    this.release();
    this.group.visible = false;
    this.viewer.tickers.delete(this._tick);
    this._finish();
    this.panel.el.hidden = true;
  }

  commit(cfg, message = null) {
    cfg = this.saved.named(cfg);
    this.saved.note('');
    this.past.push(this.cfg);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    return this.apply(cfg, true, message);
  }
  /** Start over from a saved or a sent setup: undo starts afresh. */
  load(cfg, message = null) {
    this.release();
    this.past = []; this.future = []; this.selected = null;
    this.saved.opened = this.saved.savedAs = null;
    return this.apply(cfg, false, message).then(() => { if (this.group.visible) this.viewer.reset(); });
  }
  undo() { if (this.past.length) { this.future.push(this.cfg); this.apply(this.past.pop(), true, ['Undone.', 'ok']); } }
  redo() { if (this.future.length) { this.past.push(this.cfg); this.apply(this.future.pop(), true, ['Redone.', 'ok']); } }

  async apply(cfg, animate = true, message = null) {
    this.cfg = cfg = M.normalizeDesk(this.data, cfg);
    const turn = ++this.turn, bad = await this._load(cfg);
    if (turn !== this.turn) return;                    // the visitor went on meanwhile: the newer setup draws itself
    if (bad.size) {
      const ok = (c) => (bad.has(c) ? null : c);
      this.cfg = cfg = M.normalizeDesk(this.data, { ...cfg, boards: cfg.boards.filter((b) => !bad.has(b.board)).map((b) => ({ ...b, seats: b.seats.map(ok), partner: ok(b.partner) })) });
      message = [`The 3D model of the ${[...bad].map((id) => this.name(id)).join(', ')} could not be loaded. Check your connection and try again.`, 'warn'];
    }
    this.hold = null; this.panel.open = null; this._showSpots([]);
    const stackChanged = this.devSig !== cfg.devices.join(',');
    this._placeDevices();
    this.netSwitch.visible = cfg.devices.length > 1;
    this.plan = this._plan(cfg);
    for (const d of this.devs) { d.lift = this.plan.lift[d.i]; d.pos.y = d.y0 + d.lift; }
    this._setRoom(this.plan.room);
    this._layout(animate && !stackChanged);
    if (this.selected?.startsWith('dev:') ? +this.selected.slice(4) >= this.devs.length : !this.objs.has(this.selected)) this.selected = null;
    if (!this.anims.size) this._cables(); else this._clearCables();
    this.panel.render(message);
    this.onChange(this.cfg);
    this.onSelect(this.selected);
    this._showSelection();
    redraw();
  }

  /** Everything glides to where the plan has it. What already has its place rides along when its device moves up or down. */
  _layout(animate) {
    const { poses, bays, wire } = this.plan, old = this.objs, want = [];
    for (const d of this.devs) this._ride(d, d.obj, d.pos, null, animate);
    this._risers();
    for (const e of [...this.cfg.boards].sort((a, b) => !M.rowOf(a.anchor) - !M.rowOf(b.anchor))) {
      const h = M.hostOf(e.anchor), cabled = !!wire.get(e.id)?.cabled;
      want.push({ key: e.id, id: e.board, kind: 'board', pose: poses.get(e.id), spot: `${e.anchor}${cabled ? ' cable' : ''}`, where: { id: e.id }, host: h?.id, free: cabled });
      e.seats.forEach((c, i) => { if (c) want.push({ key: `${e.id}/${i}`, id: c, kind: 'controller', pose: this._seatPose(e, i, poses.get(e.id)), spot: `${e.id}:${i}`, where: { id: e.id, seat: i }, host: e.id }); });
      if (e.partner) want.push({ key: `${e.id}/partner`, id: e.partner, kind: 'controller', pose: bays.get(e.id), spot: `${e.id}:partner`, where: { id: e.id, seat: 'partner' } });
    }
    // the same thing in the same place first; then a controller that went somewhere else; what is left is new, or gone
    const left = new Map(old), found = new Map();
    for (const w of want) if (left.get(w.key)?.id === w.id) { found.set(w, left.get(w.key)); left.delete(w.key); }
    for (const w of want) if (!found.has(w) && w.kind === 'controller') { const o = [...left.values()].find((x) => x.id === w.id && x.kind === 'controller'); if (o) { found.set(w, o); left.delete(o.key); } }
    for (const o of left.values()) this._drop(o);
    this.objs = new Map();
    for (const w of want) {
      const o = found.get(w) ?? this._make(w), fresh = !found.has(w), same = !fresh && o.spot === w.spot;
      Object.assign(o, { key: w.key, where: w.where, spot: w.spot, free: w.free });
      o.item.desk = w.key;
      this.objs.set(w.key, o);
      if (o.kind === 'board') for (const n of this._hidden(o.id)) { const g = o.obj.getObjectByName(n); if (g) g.visible = !!w.free; }      // its feet: only while it stands on the table
      this._moveTo(o, w.pose, animate, same ? this.objs.get(w.host) ?? 'ride' : null, fresh);
    }
  }

  _make({ id, kind, pose }) {
    const obj = this.tpl.get(id).scene.clone(true), item = { desk: '' }, meshes = [];
    obj.traverse(o => { if (o.isMesh) { o.userData.item = item; meshes.push(o); this.picks.push(o); } });
    obj.name = id;
    obj.position.copy(pose.off ?? pose.pos).y += 0.08;
    obj.quaternion.copy(pose.quat);
    this.group.add(obj);
    return { id, kind, obj, item, meshes, target: pose };
  }

  /** It leaves the desk. Its shapes and materials belong to the model and stay loaded. */
  _drop(o) { o.obj.removeFromParent(); this.anims.delete(o.obj); for (const m of o.meshes) this._unpick(m); }

  /** Straight to a new place, in step with the others that do the same. */
  _ride(o, obj, to, quat, animate) {
    if (obj.position.distanceTo(to) < 1e-6) { this.anims.delete(obj); return; }
    if (!animate) { obj.position.copy(to); if (quat) obj.quaternion.copy(quat); this.anims.delete(obj); return; }
    this._run(obj, [obj.position.clone(), to.clone()], obj.quaternion.clone(), (quat ?? obj.quaternion).clone(), RIDE_MS);
  }

  _run(obj, all, q0, q1, dur) {
    const lens = all.slice(1).map((p, i) => p.distanceTo(all[i]));
    this.anims.set(obj, { all, lens, L: lens.reduce((a, b) => a + b, 0) || 1, q0, q1, t0: performance.now(), dur });
    redraw();
  }

  /** `along`: 'ride' or the board it stands on, when it had this place already. `fresh`: it is new and comes in from close by. */
  _moveTo(o, pose, animate, along, fresh) {
    const from = o.obj.position.clone(), to = pose.pos, was = o.target;
    o.target = pose;
    if (from.distanceTo(to) < 1e-5 && o.obj.quaternion.angleTo(pose.quat) < 1e-4) { this.anims.delete(o.obj); return; }
    if (!animate) { o.obj.position.copy(to); o.obj.quaternion.copy(pose.quat); this.anims.delete(o.obj); return; }
    if (along) {
      const a = along !== 'ride' && this.anims.get(along.obj);
      if (!a) return this._ride(o, o.obj, to, pose.quat, true);
      const by = to.clone().sub(along.target.pos);            // on a board that moves: the same way, side by side
      this.anims.set(o.obj, { ...a, all: a.all.map((p, i) => (i ? p.clone().add(by) : from)), q0: o.obj.quaternion.clone(), q1: pose.quat.clone() });
      return;
    }
    if (fresh) return this._run(o.obj, [from, pose.off.clone(), to.clone()], pose.quat.clone(), pose.quat.clone(), MOVE_MS * 0.7);
    const LIFT = 0.2, pts = was?.off ? [was.off.clone()] : [], start = pts[0] ?? from, top = Math.max(start.y, to.y) + LIFT;
    pts.push(V(start.x, top, start.z), V(pose.off.x, Math.max(pose.off.y + 0.05, top - LIFT * 0.6), pose.off.z), pose.off.clone(), to.clone());
    const all = [from, ...pts], L = all.slice(1).reduce((s, p, i) => s + p.distanceTo(all[i]), 0);
    this._run(o.obj, all, o.obj.quaternion.clone(), pose.quat.clone(), MOVE_MS * Math.min(1.4, 0.6 + L * 0.7));
  }

  /** One step of the running moves. -> true while something still moves (the view keeps drawing meanwhile). */
  _animate(now) {
    const had = this.anims.size;
    for (const [obj, a] of this.anims) {
      const k = Math.min(1, Math.max(0, now - a.t0) / a.dur), s = ease(k) * a.L;
      let acc = 0, i = 0;
      while (i < a.lens.length - 1 && acc + a.lens[i] < s) acc += a.lens[i++];
      const f = a.lens[i] ? (s - acc) / a.lens[i] : 1;
      obj.position.lerpVectors(a.all[i], a.all[i + 1], Math.min(1, f));
      obj.quaternion.slerpQuaternions(a.q0, a.q1, ease(k));
      if (k >= 1) this.anims.delete(obj);
    }
    if (had) this._growRisers();
    if (had && !this.anims.size) this._cables();
    if (this.selected && had) this._showSelection();
    return had > 0;
  }

  _finish() {
    for (const [obj, a] of this.anims) { obj.position.copy(a.all[a.all.length - 1]); obj.quaternion.copy(a.q1); }
    if (this.anims.size) { this.anims.clear(); this._growRisers(); this._cables(); }
  }

  // ---------- cables ----------

  _clearCables() { this.cables?.dispose(); this.cables = null; for (const h of this.harness.splice(0)) h.userData.dispose(); }

  /**
   * The two ribbons of an IO cable, from a row to a board on the table: straight out below (or above) the boards in the stack, over
   * the boards that stand closer, and down behind its own. `lift`: how high the device stands on risers. In cabledraw's millimetres.
   */
  _ribbons(r, lift) {
    const { deep, runs } = this.plan, d = r.dev, mmz = (z) => -z * 1000;
    const from = (r.a.connectors ?? []).map((n) => d.desc.front_ports?.find((p) => p.name === n)?.center_mm).filter(Boolean).map((c) => [c.x, c.y, c.z]).sort((a, b) => a[0] - b[0]);
    const to = this._hilPorts(r.e.board), base = (d.y0 + lift) * 1000, floor = T * 1000 + 3;
    const near = runs.slice(0, runs.indexOf(r)), past = near.length ? Math.max(...near.map((x) => x.at.pos.z + x.ground.max.z)) * 1000 : 0, fly = near.length ? Math.max(...near.map((x) => x.top)) * 1000 + 14 : 0;
    return from.slice(0, to.length).map((c, i) => {
      const { p, up } = to[i], end = [r.at.pos.x * 1000 + p[0], mmz(r.at.pos.z) + p[1], r.at.pos.y * 1000 + p[2]], z0 = -c[1], y0 = base + c[2], x0 = c[0], zb = -end[1], pts = [];
      const add = (z, y, k = 0) => pts.push({ p: [x0 + (end[0] - x0) * k, -z, Math.max(floor, y)], w: [1, 0, 0] });
      add(z0 + 34, y0); add(z0 + 58, y0); add(Math.max(z0 + 80, deep * 1000), y0);
      if (near.length) { add(deep * 1000 + 45, Math.max(y0, fly)); add(past + 4, Math.max(y0, fly), 0.4); }
      if (up) { add(zb - 62, Math.max(floor, end[2] + 20), 0.7); add(zb - 30, end[2] + 72, 1); add(zb - 4, end[2] + 66, 1); add(zb, end[2] + 34, 1); }
      else { add(zb - 66, end[2] + 6, 1); add(zb - 52, end[2], 1); add(zb - 34, end[2], 1); }
      return { route: pts, plugs: [{ p: [c[0], c[1], y0], face: 'front' }, { p: end, face: up ? 'top' : 'rear' }] };
    });
  }

  /** Network or USB to the laptop, paralleling, IO cables, and a harness to every unit beside the stack. Records the cable plan for the parts list. */
  _cables() {
    this._clearCables();
    const list = [], plan = { par: [], io: [], counts: { subd: 0, bnc: 0, par: 0 } };
    const at = (d, c, y = d.pos.y) => mm(V(0, y, 0).add(toGLB([c.x ?? c[0], c.y ?? c[1], c.z ?? c[2]])));
    const back = (d, name) => d.desc.back_ports?.find(p => p.name === name);
    const floor = T * 1000 + 3, lane = (k) => -(LANE.first - k * LANE.step) * 1000, corner = this.room.corner * 1000;
    // out of the port, down behind the stack, and to the left in a lane of its own
    const down = (d, port, k) => {
      const [x, y, z] = at(d, port.center_mm), L = lane(k);
      return [[x, y + 4, z], [x, y + 42, z], [x - 8, L - 4, Math.max(floor, z - 44)], [x - 26, L, floor], [Math.min(x - 120, -330), L, floor]];
    };
    const lap = mm(this.laptop.port()), out = mm(this.laptop.out.clone().multiplyScalar(0.001)), near = (n) => [lap[0] + out[0] * n, lap[1] + out[1] * n, lap[2] + out[2] * n];
    const add = (id, type, radius, pts, heads = false) => list.push({ id, type, radius, heads, floor: T + 0.001, route: pts.map(p => ({ p })) });
    if (this.devs.length === 1) {
      const d = this.devs[0], usb = back(d, 'Port_USB') ?? back(d, 'Port_Ethernet');
      if (usb) add('usb', 'usb', 2, [...down(d, usb, 1), [corner + 50, lane(1), floor], [corner, lane(1) - 50, floor], [corner, near(60)[1] + 60, floor], near(34), near(2)]);
    } else {
      const sx = (this.room.corner + SWITCH.dx) * 1000, jack = (k) => [sx + (SWITCH.d / 2) * 1000 + 4, lane(k), T * 1000 + SWITCH.h * 500];
      this.devs.forEach((d, k) => {
        const eth = back(d, 'Port_Ethernet'), j = jack(k + 1);
        if (eth) add(`lan${k}`, 'pc', 2.2, [...down(d, eth, k + 1), [j[0] + 90, j[1], floor], [j[0] + 40, j[1], j[2]], j], true);
      });
      const j = jack(0);
      add('lan-pc', 'pc', 2.2, [j, [j[0] + 40, j[1], j[2]], [corner - 8, j[1] - 30, floor], [corner, near(60)[1] + 50, floor], near(40), near(4)], true);
    }
    // paralleling: each device to the next one, and with the ring closed the last one back to the first
    if (this.cfg.ring) {
      const n = this.devs.length;
      const link = (a, b, o) => {
        const ha = hsslOf(a.desc), hb = hsslOf(b.desc);
        if (!ha || !hb) return;
        const c = deskParallelCable(this.lib, hilKey(this.lib, a.product), hilKey(this.lib, b.product), at(a, ha.hssl1), at(b, hb.hssl2), { a: at(a, ha.hssl1, a.y0), b: at(b, hb.hssl2, b.y0) }, o);
        list.push({ id: `par${plan.counts.par}`, type: 'par', radius: 3.2, heads: true, route: c.route });
        plan.par.push({ product: c.product, name: c.productName ?? `paralleling cable, ${c.lengthM.toFixed(2)} m (no ${c.hssl} cable that long)`, lengthM: c.fitM ?? c.lengthM, hssl: c.hssl });
        plan.counts.par++;
      };
      for (let k = 0; k < n - 1; k++) link(this.devs[k], this.devs[k + 1], { side: k % 2 ? -1 : 1 });
      if (n > 2) link(this.devs[n - 1], this.devs[0], { side: 1, ring: true });
    }
    // IO cables to the boards on the table. The length to buy is that of a stack without risers: they are only in the picture
    this.ribbons = [];
    for (const r of this.plan.runs) {
      const two = this._ribbons(r, r.dev.lift);
      two.forEach((x, i) => list.push({ id: `io${r.e.id}${i}`, type: 'io', width: IO.width, floor: T + 0.001, ...x }));
      this.ribbons.push({ e: r.e, dev: r.dev, two });
      if (this.lib.desc(r.e.board)?.mounting === 'desk') continue;                 // such a board comes with its own two flat cables
      const need = Math.max(0, ...this._ribbons(r, 0).map((x) => routeLength(x.route) / 1000 + 0.07)), sets = ioCableSets(this.lib.rules, hilKey(this.lib, r.dev.product));
      const fit = Object.keys(sets).map(Number).sort((a, b) => a - b).find((l) => l >= need), product = fit ? Object.entries(sets).find(([l]) => +l === fit)[1] : 'hil-io-cable-set', lengthM = fit ?? Math.ceil(need * 10) / 10;
      plan.io.push({ product, name: `${this.name(product)}${fit ? '' : `, ${lengthM.toFixed(1)} m`}`, lengthM });
    }
    this.plans = [];
    for (const e of this.cfg.boards) {
      const j = this._joined(e);
      if (!j) continue;
      const h = planHarness(j.a, j.b, { floor: T + 0.002, aisle: this.plan.aisle, beside: this.plan.beside }), g = drawHarness(h);
      this.plans.push({ id: e.id, board: e.board, unit: e.partner, plan: h });
      this.harness.push(g);
      this.group.add(g);
      for (const c of j.a) plan.counts[c.type === 'BNC' ? 'bnc' : 'subd']++;
    }
    const draw = (plug) => { this.cables = drawCables(list, plug); this.group.add(this.cables.group); this.setShow({}); };
    if (!this.ribbons.length || this.plugTpl) draw(this.plugTpl?.drawParts([]));
    else {
      // the first IO cable: its plug has to be fetched
      const turn = this.turn;
      draw(null);
      this.lib.template(IO.plug).then((t) => { this.plugTpl = t; if (turn === this.turn && this.cables && !this.anims.size) { this.cables.dispose(); draw(t.drawParts([])); } }, (e) => console.warn('Desk: no plug for the IO cable.', e));
    }
    const sig = JSON.stringify(plan);
    if (sig !== JSON.stringify(this.cablePlan)) { this.cablePlan = plan; this.onChange(this.cfg); }
  }

  /** Cable products for the parts list: the paralleling and the IO cables. -> [{product, name, qty, lengthM}] */
  cableItems() {
    const items = new Map();
    for (const c of [...this.cablePlan.par, ...this.cablePlan.io]) {
      if (!c.product) continue;
      const k = `${c.product}@${c.lengthM}`, e = items.get(k) ?? { product: c.product, name: c.name, qty: 0, lengthM: c.lengthM };
      e.qty++; items.set(k, e);
    }
    return [...items.values()];
  }

  // ---------- placing, moving, selecting ----------

  /** A click in the 3D view. */
  click(key) {
    if (key == null) return this.release() || this.select(null);
    if (key.startsWith('spot:')) return this.drop(this.spots[+key.slice(5)]);
    this.release();
    this.select(this.selected === key ? null : key);
  }

  /** The places a board or a controller that is on the desk can move to. The place it has now is left out. */
  spotsOf(key) {
    const o = this.objs.get(key);
    if (!o) return [];
    return o.kind === 'board' ? M.boardSpots(this.data, this.cfg, o.id, key) : M.controllerSpots(this.data, this.cfg, o.id);
  }

  /** Pick an item up: its places turn green, in the 3D view and in the 2D view, until one is chosen or Esc. */
  pickUp(key, look = true) {
    const o = this.objs.get(key), spots = this.spotsOf(key);
    if (!spots.length) { this.release(); this.panel.render([(o.kind === 'board' && M.whyNoSpot(this.data, this.cfg, o.id, key)) || `There is no other free place for the ${this.name(o.id)}.`, 'warn']); return false; }
    this.hold = { key, id: o.id, kind: o.kind };
    this.panel.open = null;
    this._showSpots(spots);
    this._showSelection();
    this.panel.render();
    if (look) this.viewer.focus(union(this.spotBoxes.map((b) => b.userData.place)));      // close enough to click them
    return true;
  }

  /** Put it down again without a change. -> was something in hand, or a place open? */
  release() {
    if (!this.hold && !this.panel.open) return false;
    this.hold = null;
    this.panel.open = null;
    this._showSpots([]);
    this._showSelection();
    this.panel.render();
    return true;
  }

  /** A new board or controller goes to this place. What stood there leaves: the visitor picked that place. */
  place(id, spot) {
    if (spot.kind === 'controller') { this.commit(M.seatAt(this.cfg, id, spot)).then(() => this._lookAt(`${spot.id}/${spot.seat}`)); return; }
    const r = M.putBoard(this.data, this.cfg, id, spot.anchor);
    if (r.error) return this.panel.render([r.error, 'warn']);
    this.selected = null;
    this.commit(r.cfg).then(() => { this.select(r.id); this._lookAt(r.id); });
  }

  /** The item in hand goes to this place. Said in words only when something else had to move. */
  drop(spot, key = this.hold?.key) {
    const o = key && this.objs.get(key);
    if (!o || !spot) return;
    if (o.kind === 'board') {
      const r = M.putBoard(this.data, this.cfg, o.id, spot.anchor, key);
      if (r.error) return this.panel.render([r.error, 'warn']);
      this.selected = key;
      const other = r.traded && this.name(M.entryOf(this.cfg, spot.swap).board);
      this.commit(r.cfg, other ? [`The ${this.name(o.id)} and the ${other} traded places.`, 'ok'] : null).then(() => this._lookAt(key));
    } else {
      this.selected = null;
      this.commit(M.seatAt(M.unseat(this.cfg, o.where.id, o.where.seat), o.id, spot)).then(() => this._lookAt(`${spot.id}/${spot.seat}`));
    }
  }

  /** One device up (+1) or down (-1). */
  step(key, by) { const s = M.nextSpot(this.data, this.cfg, key, by); if (s) this.drop(s, key); }

  /** The selected board once more, with its controllers, on the nearest free place. */
  copy(key = this.selected) {
    const r = M.copyBoard(this.data, this.cfg, key);
    if (!r) return this.panel.render(['There is no free place for a copy. Add a HIL device first.', 'warn']);
    this.commit(r.cfg).then(() => { this.select(r.id); this._lookAt(r.id); });
  }

  /** The camera glides to what was just put down, when it is far away from it. */
  _lookAt(key) {
    const o = this.objs.get(key);
    if (o) this.viewer.focus(this._itemBox(o).union(new THREE.Box3(V(-0.24, T, 0), V(0.24, T + 0.1, 0.1))));
  }

  /** The box of an item where it belongs, also while it is still on its way. */
  _itemBox(o, pose = o.target, free = o.free) { const hide = o.kind === 'board' && !free ? this._hidden(o.id) : []; return union(this._boxes(this.tpl.get(o.id), (m) => hide.includes(m.group), pose.pos, pose.quat)); }

  select(key) {
    this.selected = key && (key.startsWith('dev:') || this.objs.has(key)) ? key : null;
    this._showSelection();
    this.panel.render();
    this.onSelect(this.selected);
  }

  /** The box round the selected thing. */
  selectedBox() {
    const sel = this.selected, o = this.objs.get(sel);
    return o ? boxOf(o.obj) : sel?.startsWith('dev:') && this.devs[+sel.slice(4)] ? boxOf(this.devs[+sel.slice(4)].obj) : null;
  }
  _showSelection() { this.hilite?.userData.show(this.selectedBox()); redraw(); }

  /** Green boxes on the places, each to click. */
  _showSpots(spots) {
    this.spots = spots;
    for (const b of this.spotBoxes ?? []) { b.removeFromParent(); this._unpick(b.children[0]); b.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); }
    const o = this.hold && this.objs.get(this.hold.key);
    this.spotBoxes = !o ? [] : spots.map((s, i) => {
      const b = highlightBox(FITS, 2.5);
      b.children[0].material.opacity = 0.2;
      b.children[0].userData.item = { desk: `spot:${i}` };
      b.userData.show(b.userData.place = this._spotBox(o, s));
      this.group.add(b);
      this.picks.unshift(b.children[0]);
      return b;
    });
    redraw();
  }

  /** Where the item in hand would be on this place, with the stack as high as it is now. */
  _spotBox(o, s) {
    const cfg = o.kind === 'board' ? M.putBoard(this.data, this.cfg, o.id, s.anchor, o.key) : { cfg: M.seatAt(M.unseat(this.cfg, o.where.id, o.where.seat), o.id, s) };
    if (cfg.error) return this._itemBox(this.objs.get(s.swap) ?? o);
    const p = this._plan(cfg.cfg, this.plan.lift);
    if (o.kind === 'board') return this._itemBox(o, p.poses.get(o.key), !!p.wire.get(o.key)?.cabled);
    return this._itemBox(o, s.seat === 'partner' ? p.bays.get(s.id) : this._seatPose(M.entryOf(cfg.cfg, s.id), s.seat, p.poses.get(s.id)));
  }

  remove(key = this.selected) {
    if (key?.startsWith('dev:')) return this.removeDevice(+key.slice(4));
    const o = this.objs.get(key);
    if (!o) return;
    if (o.kind === 'board') {
      const next = M.unplug(this.cfg, key), gone = this.cfg.boards.filter(b => !next.boards.includes(b));
      const n = gone.reduce((k, b) => k + [...b.seats, b.partner].filter(Boolean).length, 0) + gone.length - 1;
      this.commit(next, n ? [`What was on the ${this.name(o.id)} is gone too. Undo brings it back.`, 'ok'] : null);
    } else this.commit(M.unseat(this.cfg, o.where.id, o.where.seat));
  }

  // ---------- the stack, changed ----------

  /** Set the number of devices (1 to max); a fifth is refused with the way to rack mode. */
  setCount(n) {
    const devs = this.cfg.devices;
    this.setStack(n > devs.length ? [...devs, ...Array(n - devs.length).fill(devs[devs.length - 1])] : devs.slice(0, Math.max(1, n)));
  }

  setStack(next, boards = this.cfg.boards) {
    const r = M.canStack(this.data, next);
    if (!r.ok) return this.panel.render([r.reason, 'warn', r.rack ? { label: 'Switch to rack mode', run: () => this.onRackMode() } : null]);
    const cfg = M.normalizeDesk(this.data, { ...this.cfg, devices: next, boards }), lost = this.cfg.boards.length - cfg.boards.length;
    this.commit(cfg, lost ? [`${lost > 1 ? `${lost} boards have` : 'One board has'} no place any more and left the desk. Undo brings ${lost > 1 ? 'them' : 'it'} back.`, 'ok'] : null);
  }

  /** Take one device out of the stack: its boards go with it, the devices above it and their boards move down. */
  removeDevice(i) {
    if (this.cfg.devices.length < 2) return this.panel.render(['The desk needs at least one HIL device.', 'warn']);
    const boards = this.cfg.boards.filter(b => M.rootDevice(this.cfg, b) !== i).map(b => { const r = M.rowOf(b.anchor); return r && r.device > i ? { ...b, anchor: `${r.device - 1}:${r.name}` } : b; });
    this.selected = null;
    this.setStack(this.cfg.devices.filter((_, k) => k !== i), boards);
  }

  /** Every device of the stack becomes `product`. */
  setModel(product) { this.setStack(this.cfg.devices.map(() => product)); }
  /** One device of a mixable stack becomes `product`. */
  setDevice(i, product) { this.setStack(this.cfg.devices.map((d, k) => k === i ? product : d)); }

  // ---------- checks ----------

  /** Problems on the desk as it stands: something over a desk edge, in or above the desk top, in one another, or a cable through something. */
  check() {
    this._finish();
    const out = [], eps = 0.001, R = this.room, units = [], named = (o) => `${this.name(o.id)} (${o.key})`;
    for (const d of this.devs) { const box = boxOf(d.obj); box.max.z = Math.min(box.max.z, 0.01); units.push({ name: `${d.devName} (ID ${d.i})`, box, ground: d.i === 0, dev: d }); }      // without its handles: they stand out left and right of the boards
    for (const n of ['Laptop', 'NetworkSwitch']) { const o = this.group.getObjectByName(n); if (o && shown(o)) units.push({ name: n, box: boxOf(o), ground: true }); }
    for (const o of this.objs.values()) units.push({ name: named(o), box: boxOf(o.obj), ground: o.free || o.where.seat === 'partner', o, e: M.entryOf(this.cfg, o.where.id) });
    for (const u of units) {
      const b = u.box;
      if (b.min.x < R.X0 - eps || b.max.x > R.X1 + eps || b.min.z < R.Z0 - eps || b.max.z > R.Z1 + eps) out.push(`${u.name} crosses a desk edge`);
      if (b.min.y < T - eps) out.push(`${u.name} cuts into the desk top`);
      if (u.ground && b.min.y > T + 0.012) out.push(`${u.name} floats ${Math.round((b.min.y - T) * 1000)} mm above the desk`);
    }
    // a device rests on the one below it, or on its riser
    for (const d of this.devs.slice(1)) {
      const r = this.risers.find(x => x.dev === d), under = r ? r.foot + r.h : units[d.i - 1].box.max.y, gap = units[d.i].box.min.y - under;
      if (Math.abs(gap) > 0.002) out.push(`${d.devName} (ID ${d.i}) doesn't rest on what is below it (${Math.round(gap * 1000)} mm)`);
    }
    for (const r of this.risers) for (const u of units) {
      if (u.dev === r.dev || !u.box.clone().expandByScalar(-0.001).intersectsBox(boxOf(r.obj))) continue;
      // under the riser is where the lower devices belong; a leg or the top must not touch them
      const half = boxOf(r.obj).max.x - RISER.t, inside = u.box.max.x < half && u.box.min.x > -half && u.box.max.y < r.foot + r.h - RISER.t + 0.0005;
      if (!inside && !(u.dev && u.dev.i > r.dev.i)) out.push(`The riser under ID ${r.dev.i} cuts into ${u.name}`);
    }
    // what is plugged into one another may touch
    const related = (a, b) => {
      const r = (x, y) => (x.dev && y.o?.kind === 'board' && M.rowOf(y.e?.anchor)?.device === x.dev.i)
        || (y.o?.kind === 'board' && !!x.o && M.hostOf(y.e?.anchor)?.id === x.o.key)
        || (y.o?.kind === 'controller' && y.o.where.seat !== 'partner' && y.o.where.id === x.o?.key)
        || (x.dev && y.dev && Math.abs(x.dev.i - y.dev.i) === 1);
      return r(a, b) || r(b, a);
    };
    const shrink = (b) => b.clone().expandByScalar(-0.0015);
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      if (!related(units[i], units[j]) && shrink(units[i].box).intersectsBox(shrink(units[j].box))) out.push(`${units[i].name} overlaps ${units[j].name}`);
    }
    // the harnesses and the IO cables: from the plugs on, no cable goes through anything
    const solid = units.flatMap(u => {
      const o = u.o, d = u.dev, skip = o?.kind === 'board' && !o.free ? this._hidden(o.id) : [];
      const tpl = d ? d.tpl : o ? this.tpl.get(o.id) : null, pose = d ? { pos: d.pos, quat: new THREE.Quaternion() } : o?.target;
      return (tpl ? this._boxes(tpl, (m) => skip.includes(m.group), pose.pos, pose.quat) : [u.box]).map(b => ({ name: u.name, b }));
    }).concat(this.risers.flatMap((r) => { const b = boxOf(r.obj), leg = (x0, x1) => new THREE.Box3(V(x0, b.min.y, b.min.z), V(x1, b.max.y, b.max.z)); return [leg(b.min.x, b.min.x + RISER.t), leg(b.max.x - RISER.t, b.max.x)].map((x) => ({ name: `the riser under ID ${r.dev.i}`, b: x })); }));
    const lines = [];                                      // every cable as points with a radius, for the last check
    for (const h of this.plans ?? []) {
      const hit = new Set(), name = `The cables of the ${this.name(h.board)} (${h.id})`;
      for (const l of h.plan.lines) {
        const trunk = l === h.plan.lines[0], c = new THREE.CatmullRomCurve3(l.pts, false, 'centripetal').getSpacedPoints(60);
        for (const p of c.slice(trunk ? 0 : 8)) for (const s of solid) if (s.b.distanceToPoint(p) < l.r - 0.0008) hit.add(s.name);
        lines.push({ owner: h.id, name, trunk, r: l.r, pts: c.slice(trunk ? 0 : 4) });
      }
      for (const n of hit) out.push(`${name} go through ${n}`);
    }
    for (const r of this.ribbons ?? []) {
      const hit = new Set(), name = `The IO cable of the ${this.name(r.e.board)} (${r.e.id})`;
      for (const { route } of r.two) {
        const c = new THREE.CatmullRomCurve3(route.map(({ p }) => toGLB(p)), false, 'centripetal').getSpacedPoints(90), wide = [-0.04, -0.02, 0, 0.02, 0.04].map((x) => c.map((p) => V(p.x + x, Math.max(p.y, T + 0.001), p.z)));
        for (const l of wide) { for (const p of l) for (const s of solid) if (s.b.distanceToPoint(p) < 0.0008) hit.add(s.name); lines.push({ owner: `io ${r.e.id}`, name, r: 0.001, pts: l }); }
      }
      for (const n of hit) out.push(`${name} goes through ${n}`);
    }
    const boxes = lines.map((l) => new THREE.Box3().setFromPoints(l.pts).expandByScalar(l.r)), met = new Set();
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j], key = `${a.name} touch ${b.name}`, min = (a.r + b.r - 0.0005) ** 2;
      if (a.owner === b.owner || met.has(key) || !boxes[i].intersectsBox(boxes[j])) continue;
      if (a.pts.some((p) => boxes[j].distanceToPoint(p) < a.r && b.pts.some((q) => p.distanceToSquared(q) < min))) { met.add(key); out.push(key); }
    }
    return out;
  }
}
