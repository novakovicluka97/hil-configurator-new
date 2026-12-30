// The steps of the upload form (modelupload.js) for what does not stand in a rack:
//   card         its place in a slot of the HIL Connect, next to blank panels
//   board        its two HIL connectors, the places where controllers sit, the connectors for cables to a unit beside the HIL devices
//   controller   on a board or beside the HIL devices. On a board: it is laid over one that fits there already
// The app guesses what it can see: the plate of a card, and the HIL connectors of a board, which are always 129 mm apart.
// What is stored, and the frame of each sort: partfit.js. No 3D code here.
import { APART, boxOf, flatFace, findRow, snap, alike, besidePlugs } from './modelfit.js';
import { CABLE_TYPES, MOST_SEATS, MOST_PORTS } from './partfit.js';

const r1 = (v) => Math.round(v * 10) / 10, mm = (v) => Math.round(v);
const sizeOf = (b) => ({ width: r1(b.size[0]), height: r1(b.size[2]), depth: r1(b.size[1]) });
const boxed = (b) => ({ lo: b.lo.map(r1), hi: b.hi.map(r1) });
const spot = (p) => ({ x: r1(p.x), y: r1(p.y), z: r1(p.z) });
const says = (b) => `${mm(b.size[0])} × ${mm(b.size[2])} × ${mm(b.size[1])} mm (width × height × depth)`;
const GONE = 'a 3D model that is gone';

// ---------- HIL Connect card ----------

export function cardPlan({ h, lib, s, view, side, warn, heading, mover, size }) {
  const { anchors, card_envelope_mm: room } = lib.desc('HILConnect_chassis').slots, HIGH = room.z[1];
  return {
    steps: () => ['Slot'],
    titles: { Front: 'Its front plate', Slot: 'Its place in the slot' },
    turn: ['Turn the card until it stands upright and its front plate faces you.', 'The front plate is the side with the connectors. You look at the card from behind the HIL Connect, where the cards go in.\nThe words on the plate have to be the right way up.'],
    settle() {
      const P = view.points(), f = flatFace(P, null, true), b = boxOf(P);
      s.at = f ? [(f.x0 + f.x1) / 2, f.y, f.z0] : [(b.lo[0] + b.hi[0]) / 2, b.hi[1], b.lo[2]];
    },
    load() {},
    warn() {
      const P = view.points(), b = boxOf(P), [w, d, t] = b.size, out = [], say = (text, stop = false) => out.push({ text, stop });
      if (w > 90 || t < 200 || t > 330 || d > 330) say(`The model is ${says(b)}. A card is about 40 × 262 × 242 mm. Check the measure and how it is turned.`, true);
      else {
        const f = flatFace(P, null, true);
        if (!f || f.z1 - f.z0 < 200) say('The app finds no front plate on this side. Turn the card until its plate faces you.');
        else if (b.hi[1] > 90) say('The card stands the wrong way round. Its front plate has to face you.', true);
        const wide = Math.max(room.x[0] - b.lo[0], b.hi[0] - room.x[1]), high = Math.max(-b.lo[2], b.hi[2] - HIGH), long = room.y[0] - b.lo[1];
        if (wide > 0.5) say(`It reaches ${r1(wide)} mm out of its slot, into the card beside it. A slot is ${r1(room.x[1] - room.x[0])} mm wide.`);
        if (high > 1.5) say(`It reaches ${r1(high)} mm above or below its slot. A plate is ${HIGH} mm high.`);
        if (long > 1.5) say(`It is ${r1(long)} mm too long for the HIL Connect.`);
      }
      return out;
    },
    // the other slots with blank panels: so it shows at once when the plate does not line up
    around: (at) => (at !== 'Slot' ? [] : [{ entry: lib.entries.get('HILConnect_chassis'), at: [-anchors.D.x, -anchors.D.y, -anchors.D.z], faint: true },
      ...Object.entries(anchors).filter(([k]) => k !== 'D').map(([, a]) => ({ entry: lib.entries.get('blank-panel'), at: [a.x - anchors.D.x, a.y - anchors.D.y, a.z - anchors.D.z] }))]),
    marks: () => [],
    facts: () => ['A card for one slot of the HIL Connect'],
    store: (P) => { const b = boxOf(P); return { sort: 'card', size: sizeOf(b), box: boxed(b) }; },
    panels: {
      Slot() {
        side.append(h('p', {}, 'Compare its plate with the blank panels beside it.'), heading('Move it (mm)', 'The plate has to lie level with the blank panels, at the same height, without touching them. The app has made a first guess.'),
          mover(['To the right', 'Towards you', 'Up'], true), h('p', { className: 'hint up-size' }, size()));
        view.guide(null);
        return warn() || 'It fits the slot.';
      },
    },
  };
}

// ---------- connectors for cables: on a board, and on a unit beside the HIL devices ----------

function cableStep({ h, s, view, side, say, draw, pickList, button, nudge }) {
  Object.assign(s, { cables: [], cableFace: 'top', cableType: 'BNC', cable: null });       // cable: the one that is being moved
  const nameOf = (c) => `${c.type} no. ${s.cables.filter((x) => x.type === c.type).indexOf(c) + 1}`;
  const near = (a, b, d) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < d;
  /** The connectors that look like the last one and are not on the list yet, with the last one's kind: all of them in reading order, or null when there are no more. */
  const others = () => {
    const last = s.cables.at(-1), all = last ? alike(view.boxes(), last) : [], free = all.filter((p) => !s.cables.some((c) => near(c, p, 2)));
    return free.length && s.cables.length + free.length <= MOST_PORTS ? { type: last.type, all, free } : null;
  };
  return {
    places: () => s.cables,
    clear() { s.cables = []; s.cable = null; },
    load(ports) { s.cables = ports.map((p) => ({ ...p })); s.cableFace = ports[0]?.face ?? 'top'; s.cableType = ports[0]?.type ?? 'BNC'; },
    store: () => s.cables.map((c) => ({ type: c.type, face: c.face, ...spot(c) })),
    marks: (on) => s.cables.map((c) => ({ ...c, name: '', size: CABLE_TYPES[c.type], on: on && c === s.cable, text: nameOf(c).replace('no. ', '') })),
    pick(p) {
      if (p.face !== s.cableFace) { say(`These connectors look to the ${s.cableFace}. Press ${s.cableFace === 'front' ? 'Front' : 'Top'} and click there.`); return; }
      const there = s.cables.find((c) => near(c, p, 6));
      if (s.cable) Object.assign(s.cable, snap(view.boxes(), p, CABLE_TYPES[s.cable.type]));
      else if (there) s.cable = there;
      else if (s.cables.length >= MOST_PORTS) { say(`There can be at most ${MOST_PORTS} connectors.`); return; }
      else {
        const at = snap(view.boxes(), p, CABLE_TYPES[s.cableType]), same = s.cables.find((c) => near(c, at, 2));
        if (same) s.cable = same; else s.cables.push({ type: s.cableType, ...at });
      }
      draw();
    },
    panel(order) {
      view.face = s.cableFace === 'top' ? 'top' : null;
      side.append(pickList('Its connectors look', [['top', 'up'], ['front', 'to the front']], s.cableFace, (v) => { const had = s.cables.length; s.cableFace = v; s.cables = []; s.cable = null; draw(); view.look(v); if (had) say('The connectors were on the other side, so they are gone. Click on them again.'); },
        'All connectors for cables have to look the same way. The cables leave them side by side.'),
      pickList('Connector', Object.keys(CABLE_TYPES).map((t) => [t, t]), s.cableType, (v) => { s.cableType = v; s.cable = null; draw(); }, `Choose the kind first, then click on every connector of that kind. Then choose the next kind.\n${order}`),
      h('p', {}, 'Click on each connector in the 3D view. Every click adds one.'));
      const more = others();
      if (more) side.append(h('div', {}, button(`Add ${more.free.length} more that look the same`, () => {
        const mine = (c) => c.type === more.type && more.all.some((p) => near(c, p, 2));          // they all get their number in reading order
        s.cables = [...s.cables.filter((c) => !mine(c)), ...more.all.map((p) => ({ type: more.type, ...p }))];
        s.cable = null; draw();
      })));
      side.append(h('ul', { className: 'up-ports' }, ...s.cables.map((c) => {
        const on = c === s.cable, b = h('button', { type: 'button', className: 'up-port', 'aria-pressed': String(on) }, h('span', {}, nameOf(c)), h('small', {}, on ? 'click its new place' : 'move'));
        b.addEventListener('click', () => { s.cable = on ? null : c; draw(); });
        const x = button('✕', () => { s.cables = s.cables.filter((o) => o !== c); s.cable = null; draw(); });
        x.setAttribute('aria-label', `Remove ${nameOf(c)}`);
        return h('li', { className: 'up-pair' }, b, x, on ? nudge(c) : null);
      })));
    },
  };
}

// ---------- controllers that sit on a board ----------

/** The controllers with a foot of their own, that is: the ones a place on a board can be made for. -> [{ id, name, entry }] */
function feet(lib) {
  const own = new Set(lib.boardFacts.controller_on_board.filter((x) => x.seat).map((x) => x.controller));
  return lib.models.filter((m) => m.kind === 'controller' && (m.uploaded ? m.info.stands === 'board' && !m.info.like : own.has(m.id))).map((m) => ({ id: m.id, name: m.name, entry: m }));
}
/** A board that has a place for this foot, with that place: { entry, seat }, or null. */
function boardFor(lib, foot) {
  const known = lib.boardFacts.controller_on_board.find((x) => x.seat && x.controller === foot);
  const entry = known ? lib.entries.get(known.board) : lib.models.find((m) => m.uploaded && m.kind === 'hil-interface-board' && lib.desc(m.id).seat_anchors.some((x) => x.accepts.includes(foot)));
  const seat = entry && lib.desc(entry.id)?.seat_anchors?.find((x) => x.accepts.includes(foot));
  return seat ? { entry, seat } : null;
}

// ---------- interface board ----------

const PAIRS = [['Conn_Analog', 'Conn_Digital'], ['Conn_FrontAnalog', 'Conn_FrontDigital']];

export function boardPlan(u) {
  const { h, lib, s, view, side, draw, say, warn, pickList, tick, button, heading, numbers, portList, portPick, portMarks } = u, cable = cableStep(u);
  Object.assign(s, { face: 'back', plugs: new Map(), front: false, seats: [], seat: null, found: false });
  const need = () => [{ name: 'Conn_Analog', label: 'Analog IO', face: s.face }, { name: 'Conn_Digital', label: 'Digital IO', face: s.face },
    ...(s.front ? [{ name: 'Conn_FrontAnalog', label: 'Analog IO for the next board', face: 'front' }, { name: 'Conn_FrontDigital', label: 'Digital IO for the next board', face: 'front' }] : [])];
  /** Analog is always on the left, so the app sorts the two by itself. */
  const sort = () => { for (const [a, d] of PAIRS) { const p = s.plugs.get(a), q = s.plugs.get(d); if (p && q && p.x > q.x) { s.plugs.set(a, q); s.plugs.set(d, p); } } };
  const middle = () => { const [a, d] = PAIRS[0].map((n) => s.plugs.get(n)); return a && d ? ['x', 'y', 'z'].map((k) => (a[k] + d[k]) / 2) : null; };
  /** Everything but the two plugs, which go into the device. */
  const rest = (P) => besidePlugs(P, view.boxes(), PAIRS[0].map((n) => s.plugs.get(n)));
  /** The two HIL connectors are easy to find: two long ones, 129 mm apart. -> are they there? */
  const find = (face) => {
    const two = findRow(view.boxes(), face);
    s.found = !!two;
    if (two) { s.face = face; two.forEach((p, i) => s.plugs.set(PAIRS[0][i], p)); }
    return s.found;
  };
  const problem = () => {
    const list = need(), open = list.find((p) => !s.plugs.has(p.name));
    if (open) return { text: `Click on the model where this connector is: ${open.label}.`, stop: true };
    const wrong = list.find((p) => s.plugs.get(p.name).face !== p.face);
    if (wrong) return { text: `${wrong.label} has to be ${wrong.face === 'top' ? 'on top' : `at the ${wrong.face}`} of the board. Press ${wrong.face[0].toUpperCase()}${wrong.face.slice(1)} and click there.`, stop: true };
    for (const [a, d] of PAIRS) {
      const p = s.plugs.get(a), q = s.plugs.get(d);
      if (!p || !q || p.face === 'top') continue;            // flat cables reach any connector
      const apart = q.x - p.x, off = Math.abs(apart - APART);
      if (off > 4) return { text: `The two connectors are ${mm(apart)} mm apart. On a HIL device they are ${APART} mm apart. Check the size of the file, or move them.`, stop: off > 12 };
      if (Math.abs(p.z - q.z) > 3) return { text: 'The two connectors are not at the same height. Check them.', stop: false };
    }
    const far = s.face === 'back' ? rest(view.points()).hi[1] - middle()[1] : 0;
    return far > 2 ? { text: `Something on the board reaches ${mm(far)} mm further back than its connectors. It would push into the HIL device.`, stop: false } : null;
  };
  const seatName = (x) => feet(lib).find((f) => f.id === x.foot)?.name ?? GONE;
  let hil = null;
  view.adapter.loadJSON('packed/interfaces/hil_front_row_anchors.json').then((d) => { hil = d.devices.HIL404.anchors[0]; });
  return {
    steps: () => ['Plugs', 'Controllers', 'Cables'],
    titles: { Front: 'How it lies', Plugs: 'Its HIL connectors', Controllers: 'Controllers on it', Cables: 'Connectors for cables' },
    trail: { Plugs: 'HIL connectors' },
    turn: ['Turn the board until it lies flat, with its parts on top and its HIL connectors at the back, away from you.', 'The HIL connectors are the two long ones that go to the HIL device. You sit at the desk, and the HIL device stands behind the board.'],
    side: (at) => (at === 'Plugs' ? (need().every((p) => s.plugs.has(p.name)) ? 'angle' : s.face) : at === 'Controllers' ? 'top' : at === 'Cables' ? s.cableFace : 'angle'),
    places: () => [...s.plugs.values(), ...s.seats.filter((x) => x.x != null), ...cable.places()],
    origin: middle,
    settle() {
      const b = boxOf(view.points());
      s.at = [(b.lo[0] + b.hi[0]) / 2, b.hi[1], b.lo[2]];
      Object.assign(s, { plugs: new Map(), front: false, face: 'back', seats: [], seat: null, found: false });
      cable.clear();
    },
    load(f) {
      Object.assign(s, { face: f.face, front: !!f.front, seats: f.seats.map((x) => ({ ...x, foot: x.accepts[0], from: [x.x, x.y, x.z] })) });
      s.seat = s.seats[0] ?? null;
      [f.plugs, f.front ?? []].forEach((two, k) => two.forEach((p, i) => s.plugs.set(PAIRS[k][i], { ...p, face: k ? 'front' : f.face })));
      cable.load(f.ports);
    },
    warn() {
      const b = boxOf(view.points()), [w, d, t] = b.size;
      if (w > 450 || w < 60 || d > 450 || d < 20 || t > 200) return [{ text: `The model is ${says(b)}. A board is about 260 × 30 × 150 mm. Check the measure and how it is turned.`, stop: true }];
      return t > d ? [{ text: 'The board stands upright. It has to lie flat.', stop: false }] : [];
    },
    enter(at) {
      s.active = null;
      if (at !== 'Plugs' || s.plugs.size || !(find('back') || find('top'))) return;
      const front = findRow(view.boxes(), 'front');
      if (front) { s.front = true; front.forEach((p, i) => s.plugs.set(PAIRS[1][i], p)); }
    },
    around(at) {
      if (at === 'Plugs' && s.face === 'back' && hil && middle()) { const m = middle(), a = hil.position_mm; return [{ entry: lib.entries.get('HIL404'), at: [m[0] - a[0], m[1] - a[1] - hil.engagement_mm, m[2] - a[2]], faint: true }]; }
      if (at !== 'Controllers' && at !== 'Cables') return [];
      const all = feet(lib);
      return s.seats.filter((x) => x.x != null).flatMap((x) => { const f = all.find((y) => y.id === x.foot); return f ? [{ entry: f.entry, at: [x.x, x.y, x.z], turn: x.turn }] : []; });
    },
    marks: (at) => [...(at === 'Plugs' || at === 'Save' ? portMarks(need(), s.plugs, (p) => p.label.split(' ')[0]) : []), ...(at === 'Cables' || at === 'Save' ? cable.marks(at === 'Cables') : [])],
    pick(p, at) {
      if (at === 'Plugs') { s.found = false; portPick(need(), s.plugs, p); sort(); draw(); }
      else if (at === 'Controllers' && s.seat) { Object.assign(s.seat, spot(p)); s.seat.from = [s.seat.x, s.seat.y, s.seat.z]; draw(); }
      else if (at === 'Cables') cable.pick(p);
    },
    facts: () => [s.face === 'back' ? 'Plugs straight into a HIL device' : 'HIL connectors on top', ...(s.front ? ['Another board plugs into its front'] : []),
      ...s.seats.map((x) => `A place for the ${feet(lib).find((f) => f.id === x.foot)?.name ?? GONE}`), ...(s.cables.length ? [`${s.cables.length} connectors for cables`] : [])],
    store(P) {
      const two = (k) => PAIRS[k].map((n) => spot(s.plugs.get(n))), b = boxOf(P);
      return { sort: 'board', size: sizeOf(b), box: boxed(b), rest: boxed(s.face === 'back' ? rest(P) : b), face: s.face, plugs: two(0), ...(s.front ? { front: two(1) } : {}),
        seats: s.seats.map((x) => ({ ...spot(x), turn: x.turn, accepts: [x.foot] })), ports: cable.store() };
    },
    panels: {
      Plugs() {
        view.face = s.face === 'top' && !s.active?.startsWith('Conn_Front') ? 'top' : null;
        side.append(pickList('Its HIL connectors', [['back', 'at the back edge, they plug straight in'], ['top', 'on top, for flat cables']], s.face, (v) => { s.face = v; for (const n of PAIRS[0]) s.plugs.delete(n); s.active = null; find(v); draw(); view.look(s.found ? 'angle' : v); },
          'Most boards plug straight into the HIL device. A board that is joined with two flat cables has its sockets on top.'));
        side.append(portList(need(), s.plugs), h('p', { className: 'hint' }, 'Analog is on the left, seen from the front. The app sorts the two by itself.'),
          tick('Another board plugs into its front', s.front, (on) => { s.front = on; if (!on) for (const n of PAIRS[1]) s.plugs.delete(n); s.active = null; draw(); if (on) view.look('front'); },
            'A breakout board is such a board: it has the same two connectors once more at its front edge, for the next board.'));
        view.guide(null);
        const bad = problem();
        s.stop = !!bad?.stop;
        return bad?.text ?? (s.found ? 'The app found the connectors by itself. Check that they are right.' : 'The connectors are in place.');
      },
      Controllers() {
        const all = feet(lib);
        view.face = 'top';
        side.append(h('div', { className: 'with-hint' }, h('p', {}, 'Where does a controller sit on this board?'), u.hint('Where does a controller sit', 'Add one place for each controller that plugs into the board. No controller on it? Then just press Next.\nIs your controller not in the list? Upload it first: add it as a product of the type Controller. Then come back and use “Change this 3D model” on the board.')));
        const list = h('ul', { className: 'up-ports' });
        s.seats.forEach((x) => {
          const on = x === s.seat, b = h('button', { type: 'button', className: 'up-port', 'aria-pressed': String(on) }, h('span', {}, seatName(x)), h('small', {}, x.x == null ? 'not yet' : 'done'));
          b.addEventListener('click', () => { s.seat = x; draw(); });
          const li = h('li', {}, b);
          if (on) {
            const known = all.some((f) => f.id === x.foot);
            li.append(h('div', { className: 'up-more' }, pickList('Controller', [...all.map((f) => [f.id, f.name]), ...(known ? [] : [[x.foot, GONE]])], x.foot, (v) => { x.foot = v; draw(); },
              'The place is made for this controller, and for every other one that plugs in the same way.'),
            ...(x.x == null ? [] : [h('div', { className: 'up-buttons' }, button('Turn by 90°', () => { x.turn = (x.turn + 90) % 360; draw(); })),
              heading('Move it (mm)', 'Look from the front and from above. The controller has to sit on its connectors, not in the air and not inside the board.'),
              numbers(['To the right', 'To the back', 'Up'].map((label, k) => { const key = ['x', 'y', 'z'][k]; return [label, x[key] - x.from[k], (v) => { x[key] = x.from[k] + v; draw(); }]; }))]),
            button('Remove this place', () => { s.seats = s.seats.filter((o) => o !== x); s.seat = s.seats[0] ?? null; draw(); })));
          }
          list.append(li);
        });
        side.append(list);
        if (s.seats.length < MOST_SEATS && all.length) side.append(h('div', {}, button(s.seats.length ? 'Add another place' : 'Add a place for a controller', () => { s.seats.push(s.seat = { x: null, turn: 0, foot: s.seat?.foot ?? all[0].id }); draw(); view.look('top'); })));
        view.guide(null);
        const open = s.seats.find((x) => x.x == null), b = boxOf(view.points()), out = s.seats.find((x) => x.x < b.lo[0] || x.x > b.hi[0] || x.y < b.lo[1] || x.y > b.hi[1]);
        s.stop = !!open;
        return open ? 'Click on the board, in the middle of where the controller sits.' : !s.seats.length ? 'No controller sits on this board. Press Next to go on.' : out ? 'A controller stands beside the board. Check its place.' : 'Turn the view and check that the controller sits right.';
      },
      Cables() {
        side.append(h('div', { className: 'with-hint' }, h('p', {}, 'Do cables go from this board to a unit beside the HIL devices?'), u.hint('Cables to a unit beside', 'Some controllers are too big to sit on a board, like a dSPACE MicroLabBox. They stand beside the HIL devices, and cables join them to the board.\nNo such cables? Then just press Next.')));
        cable.panel('The first connector of a kind on the board goes to the first one of that kind on the unit, the second one to the second, and so on.');
        view.guide(null);
        return s.cables.length ? `${s.cables.length} connector${s.cables.length > 1 ? 's' : ''} for cables.` : 'No connectors for cables. Press Next to go on.';
      },
    },
  };
}

// ---------- controller ----------

export function controllerPlan(u) {
  const { h, lib, product, entry, s, view, side, settle, draw, warn, pickList, button, heading, mover, size } = u, cable = cableStep(u);
  const all = () => feet(lib).filter((f) => f.id !== entry?.id), OWN = 'own';
  const beside = lib.boardFacts.controller_on_board.some((x) => !x.seat && x.controller === product);
  Object.assign(s, { stands: beside ? 'beside' : 'board', like: all().some((f) => f.id === product) ? product : '' });      // like: a foot id, 'own', or '' while nobody chose
  const fits = () => (s.stands === 'board' && s.like && s.like !== OWN ? all().find((f) => f.id === s.like) ?? null : null);
  const nameOf = (id) => all().find((f) => f.id === id)?.name ?? GONE;
  return {
    steps: () => ['Place', ...(s.stands === 'beside' ? ['Cables'] : [])],
    titles: { Front: 'How it stands', Place: 'Where it stands', Cables: 'Its connectors' },
    trail: { Cables: 'Connectors' },
    turn: ['Turn the controller until it stands the way it is used, with its front facing you.', 'A flat card lies with its parts on top. A box stands on its feet, and the side with the connectors faces you or looks up.'],
    side: (at) => (at === 'Cables' ? s.cableFace : 'angle'),
    places: () => cable.places(),
    settle() { const b = boxOf(view.points()); s.at = [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, b.lo[2]]; cable.clear(); },
    load(f) { Object.assign(s, { stands: f.stands, like: f.like ?? OWN }); cable.load(f.ports); },
    enter() { s.cable = null; },
    warn() {
      const b = boxOf(view.points()), most = Math.max(...b.size);
      return most > 700 || most < 20 ? [{ text: `The model is ${says(b)}. No controller has that size. Check the measure.`, stop: true }] : [];
    },
    around(at) {
      const f = at === 'Place' && fits();
      if (!f) return [];
      const at0 = { entry: f.entry, at: [0, 0, 0], faint: true }, b = boardFor(lib, f.id);
      if (!b) return [at0];
      // the board lies so that its place is where the controller stands
      const turn = -(b.seat.rotation?.angle_deg ?? 0), t = turn * Math.PI / 180, [x, y, z] = b.seat.position_mm;
      return [at0, { entry: b.entry, at: [-(x * Math.cos(t) - y * Math.sin(t)), -(x * Math.sin(t) + y * Math.cos(t)), -z], turn }];
    },
    marks: (at) => (s.stands === 'beside' && (at === 'Cables' || at === 'Save') ? cable.marks(at === 'Cables') : []),
    pick(p, at) { if (at === 'Cables') cable.pick(p); },
    facts: () => (s.stands === 'beside' ? ['Stands beside the HIL devices', s.cables.length ? `${s.cables.length} connectors for cables` : 'No connectors: no cable is drawn'] : [`Sits on an interface board${s.like === OWN ? '' : `, like the ${nameOf(s.like)}`}`]),
    store(P) {
      const b = boxOf(P);
      return { sort: 'controller', size: sizeOf(b), box: boxed(b), stands: s.stands, ...(s.stands === 'board' && s.like !== OWN ? { like: s.like } : {}), ports: s.stands === 'beside' ? cable.store() : [] };
    },
    panels: {
      Place() {
        side.append(pickList('It stands', [['board', 'on an interface board'], ['beside', 'beside the HIL devices, with cables']], s.stands, (v) => { s.stands = v; s.move = [0, 0, 0]; u.put(); draw(); view.look('angle'); },
          'A small controller card plugs into an interface board. A big one, like a dSPACE MicroLabBox, stands on the table and is joined to a board with cables.'));
        const list = all(), known = !s.like || s.like === OWN || list.some((f) => f.id === s.like);
        if (s.stands === 'board') side.append(pickList('It plugs in like', [...(s.like ? [] : [['', 'Choose…']]), ...list.map((f) => [f.id, `the ${f.name}`]), ...(known ? [] : [[s.like, GONE]]), [OWN, 'none of these: in its own way']], s.like, (v) => { s.like = v; s.move = [0, 0, 0]; u.put(); draw(); view.look('angle'); },
          'Pick the controller with the same plugs in the same places. Then this one fits every board that takes that controller.\nWith plugs of its own it needs a board with a place for it. Upload that board after this controller, and show there where it sits.'));
        side.append(h('div', { className: 'up-buttons' }, button('Turn by 90°', () => { s.turn.premultiply(new u.THREE.Matrix4().makeRotationY(Math.PI / 2)); settle(); draw(); })));
        if (fits()) side.append(heading('Move it (mm)', 'The gray shadow is the controller that fits there already. Lay this one over it, so that the plugs of both are in the same place.'), mover(['To the right', 'To the back', 'Up']));
        side.append(h('p', { className: 'hint up-size' }, size()));
        view.guide(s.stands === 'beside' || s.like === OWN ? { mount: 'desk' } : null);
        const bad = warn();
        if (s.stands === 'board' && !s.like) { s.stop = true; return 'Choose what it plugs in like.'; }
        return bad || (fits() ? 'Lay it over the gray shadow, so that its plugs go into the board.' : s.stands === 'board' ? 'After this, upload the interface board it sits on.' : '');
      },
      Cables() {
        cable.panel('The first connector of a kind goes to the first one of that kind on the interface board, the second one to the second, and so on.');
        view.guide(null);
        return s.cables.length ? `${s.cables.length} connector${s.cables.length > 1 ? 's' : ''}.` : 'Without connectors no cable is drawn. Click on them, or press Next.';
      },
    },
  };
}
