// "Upload your own 3D model" in the admin panel: a guided form over the whole page.
//   1. File         a small .glb, and what it is. Too big is refused; nothing is made smaller (glbfile.js). The type is never picked beforehand:
//                   the admin has to say it, because the steps after it depend on it. The product takes over the type.
//   2. Front        turn it the way it stands in real life
//   3. to the last  its place and its connectors. These steps depend on the type, see below
//   4. Save
// The frame of the form is here, with the steps of what stands in a rack (rackPlan). The steps of HIL Connect cards, interface boards and
// controllers are in uploadparts.js. A plan says: { steps, turn: what to do in step 2, settle: guess the place, warn: what looks wrong,
// panels: one function per step that fills the left side and answers with the message, ... }. Racks cannot be uploaded: their doors have to open.
// The model is stored in the database (api/admin/models.php). This file holds no 3D code; modelview.js does.
import { api } from './session.js';
import { hintButton } from './hint.js';
import { readGlb, checkGlb, writeGlb, LIMITS_TEXT } from './glbfile.js';
import { guess, guessScale, look, portsFor, portProblem, apartText, portSize, factsOf, isIo, boxOf, snap, MOST_UNITS } from './modelfit.js';
import { SORT_OF } from './partfit.js';
import { cardPlan, boardPlan, controllerPlan } from './uploadparts.js';

/** Accessories and extras are one choice in the form: both only fill a place in the rack, and no cable ever goes to them. */
const OTHER = ['Other rack unit', 'takes up space, no cables'];
/** What can be uploaded: type of the product -> its name in step 1, and where it goes. */
const TYPES = { 'hil-device': ['HIL device', 'in the rack and on the desk'], 'hil-compatible': ['HIL Compatible® device', 'in the rack'], 'hil-connect': ['HIL Connect card', 'in a HIL Connect'],
  'hil-interface-board': ['Interface board', 'on the desk'], controller: ['Controller', 'on the desk'], accessory: OTHER, 'third-party': OTHER };
/** The product types whose model can be uploaded. */
export const CAN_UPLOAD = Object.keys(TYPES);
const PLANS = { card: cardPlan, board: boardPlan, controller: controllerPlan };
/** While nobody has said what it is: the steps in the middle are not known yet. */
const NO_PLAN = { steps: () => ['Later'], titles: {}, trail: { Later: '…' }, panels: {}, settle() {}, warn: () => [], marks: () => [] };
const MEASURES = [[1000, 'meters'], [10, 'centimeters'], [1, 'millimeters'], [25.4, 'inches']];
const NAME_MAX = 120;

/** Squeeze and write as base64. */
async function packed(bytes) {
  let gz;
  if (typeof CompressionStream === 'function') gz = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  else gz = new Blob([(await import('fflate')).gzipSync(bytes)]);
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => bad(new Error('The file could not be read.')); r.readAsDataURL(gz); });
}

/**
 * Open the form. product: the product's id, when there is one already. entry: an uploaded model to change, or null for a new one.
 * kind: the type of the product. A saved model (entry) stays what it is, and an accessory stays one. name: a first name for it.
 * -> { model: what the server stored ({ id, name, version, info }), kind: the type the admin chose }, or null when the admin gave up.
 */
export async function uploadModel({ h, lib, adapter, kind, product = null, entry = null, name = '' }) {
  const THREE = await import('three'), { ModelView } = await import('./modelview.js');
  const before = document.activeElement;
  let type = null, sort = null, plan = NO_PLAN;       // type: what the admin says it is. The other two follow from it, see choose()
  const title = entry ? `Change “${entry.name}”` : 'Upload your own 3D model';
  // at: the point of the turned model that becomes 0, 0, 0. move: what the admin adds to that. active: the connector that is being placed
  const s = { glb: null, file: entry?.name ?? '', triangles: 0, turn: new THREE.Matrix4(), scale: 1000, at: [0, 0, 0], move: [0, 0, 0], feet: true, active: null, name: entry?.name ?? name, stop: false };
  let step = 0, busy = false, done = null;

  const msg = h('span', { className: 'adm-studio-msg', role: 'status' });
  const cancel = h('button', { type: 'button', className: 'btn' }, 'Cancel'), back = h('button', { type: 'button', className: 'btn' }, 'Back'), next = h('button', { type: 'button', className: 'btn primary' }, 'Next');
  const trail = h('ol', { className: 'up-steps' }), side = h('div', { className: 'up-side' }), stage = h('div', { className: 'up-view' });
  const looks = Object.fromEntries([['front', 'Front'], ['back', 'Back'], ['top', 'Top'], ['angle', 'Angle']].map(([k, t]) => { const b = h('button', { type: 'button', className: 'btn small' }, t); b.addEventListener('click', () => view.look(k)); return [k, b]; }));
  const views = h('div', { className: 'up-looks' }, ...Object.values(looks));
  const box = h('div', { className: 'adm-studio up', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { className: 'adm-studio-head' }, h('strong', {}, title), trail, cancel, back, next), h('div', { className: 'up-body' }, side, h('div', { className: 'up-right' }, stage, views, msg)));
  const view = new ModelView(adapter, (p) => { if (s.glb && !busy) plan.pick?.(p, now()); });
  view.el.setAttribute('aria-label', '3D view. Drag to turn, scroll to zoom.');
  stage.append(view.el);

  const matrix = () => {      // turn and size first, then the chosen point goes to 0, 0, 0
    const k = s.scale / 1000, [x, y, z] = s.at.map((v, i) => v - s.move[i]);
    return new THREE.Matrix4().makeTranslation(-x / 1000, -z / 1000, y / 1000).multiply(s.turn).multiply(new THREE.Matrix4().makeScale(k, k, k));
  };
  const put = () => view.place(matrix(), s.feet);
  /** Guess the place again: after a new file, a turn or another measure. */
  const settle = () => { s.at = [0, 0, 0]; s.move = [0, 0, 0]; s.feet = true; s.active = null; put(); plan.settle(); put(); };
  const say = (text) => { msg.textContent = text; };

  // ---------- pieces of a panel ----------

  const labelled = (el, label, hint, id = label) => { el.id = `up-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`; return h('div', { className: 'tf' }, h('div', { className: 'with-hint' }, h('label', { htmlFor: el.id }, label), hint ? hintButton(label, hint) : null), el); };
  const pickList = (label, options, value, change, hint = null) => {
    const el = h('select', {}, ...options.map(([v, t]) => h('option', { value: String(v) }, t)));
    el.value = String(value);
    el.addEventListener('change', () => change(el.value));
    return labelled(el, label, hint);
  };
  const button = (text, run, cls = '') => { const b = h('button', { type: 'button', className: `btn small ${cls}` }, text); b.addEventListener('click', run); return b; };
  const tick = (label, on, change, hint = null) => {
    const el = h('input', { type: 'checkbox', checked: on });
    el.addEventListener('change', () => change(el.checked));
    return h('div', { className: 'with-hint' }, h('label', { className: 'adm-check' }, el, h('span', {}, label)), hint ? hintButton(label, hint) : null);
  };
  const heading = (label, hint) => h('div', { className: 'with-hint' }, h('p', { className: 'adm-sub' }, label), hint ? hintButton(label, hint) : null);
  const size = () => { const [w, d, t] = boxOf(view.points()).size; return `${Math.round(w)} × ${Math.round(t)} × ${Math.round(d)} mm (width × height × depth)`; };
  /** Number fields that shift something. fields: [[label, value, change(new value)]] */
  const numbers = (fields) => h('div', { className: 'adm-size' }, ...fields.map(([label, value, change]) => {
    const el = h('input', { type: 'number', step: '1', value: String(Math.round(value * 10) / 10) });
    el.addEventListener('change', () => change(Math.max(-500, Math.min(500, Number(el.value) || 0))));
    return h('label', { className: 'tf' }, h('span', {}, label), el);
  }));
  /** Everything that lies on the model moves: the zero point goes to `by`. */
  const shift = (by) => { s.at = s.at.map((v, i) => v + by[i]); for (const p of plan.places?.() ?? []) { p.x -= by[0]; p.y -= by[1]; p.z -= by[2]; } put(); };
  /** The fields that move the model in its guide. `turned`: the admin looks at it from behind, so right is left. */
  const mover = (labels, turned = false) => numbers(labels.map((label, i) => {
    const sign = turned && i < 1 ? -1 : 1;
    return [label, s.move[i] * sign, (v) => {
      const was = s.move[i], to = v * sign;
      s.move[i] = to;
      for (const p of plan.places?.() ?? []) p[['x', 'y', 'z'][i]] += to - was;       // the connectors move along
      put(); draw();
    }];
  }));
  /** Buttons to move a place by 1 mm: `at` is { x, y, z, face }. */
  const nudge = (at) => {
    const by = (dx, dv) => () => { at.x += dx * (at.face === 'back' ? -1 : 1); if (at.face === 'top') at.y += dv; else at.z += dv; draw(); };
    return h('div', { className: 'up-nudge' }, h('span', { className: 'hint' }, 'Move by 1 mm'), ...[['◀', 'left', -1, 0], ['▶', 'right', 1, 0], ['▲', at.face === 'top' ? 'back' : 'up', 0, 1], ['▼', at.face === 'top' ? 'forward' : 'down', 0, -1]]
      .map(([t, w, x, v]) => { const n = button(t, by(x, v)); n.setAttribute('aria-label', `Move ${w} by 1 mm`); return n; }));
  };
  /** Connectors that all have to be placed, one line each. need: [{ name, label, face? }], ports: Map name -> { x, y, z, face } */
  const portList = (need, ports) => {
    if (!need.some((p) => p.name === s.active)) s.active = need.find((p) => !ports.has(p.name))?.name ?? need[0]?.name ?? null;
    return h('ul', { className: 'up-ports' }, ...need.map((p) => {
      const at = ports.get(p.name), on = p.name === s.active;
      const b = h('button', { type: 'button', className: 'up-port', 'aria-pressed': String(on), 'data-port': p.name }, h('span', {}, p.label), h('small', {}, at ? `done, ${at.face}` : 'not yet'));
      b.addEventListener('click', () => { s.active = p.name; const f = at?.face ?? p.face; draw(); if (f) view.look(f); });
      return h('li', {}, b, on && at ? nudge(at) : null);
    }));
  };
  /** A click places the connector that is active, and the next one follows. */
  const portPick = (need, ports, p) => {
    if (!s.active) return;
    ports.set(s.active, snap(view.boxes(), p, portSize(s.active)));
    const left = need.find((x) => !ports.has(x.name));
    if (left) s.active = left.name;
    draw();
    if (left?.face && left.face !== p.face) view.look(left.face);
  };
  const portMarks = (need, ports, text) => need.filter((p) => ports.has(p.name)).map((p) => ({ ...ports.get(p.name), name: p.name, on: p.name === s.active && now() !== 'Save', text: text(p) }));

  /** What looks wrong with the place, in words. Some of it stops the form. */
  const warn = () => { const all = plan.warn(); s.stop = all.some((x) => x.stop); return all.map((x) => x.text).join(' '); };

  const u = { h, hint: hintButton, lib, product, entry, s, view, THREE, side, put, settle, warn, draw: () => draw(), say, pickList, tick, button, heading, size, numbers, mover, nudge, portList, portPick, portMarks };
  /** The admin says what it is: from here on the form has the steps of that type. A file that is there already gets its place again. */
  const choose = (t) => {
    if (t === type) return;
    type = t; sort = SORT_OF[t] ?? null;
    view.behind = sort === 'card';
    plan = (PLANS[sort] ?? rackPlan)({ ...u, kind: t });
    if (s.glb) settle();
  };
  const steps = () => ['File', 'Front', ...plan.steps(), 'Save'], now = () => steps()[step];

  async function take(file) {
    if (!file || busy) return;
    busy = true; say('Reading the file…');
    try {
      const bytes = await file.arrayBuffer(), glb = readGlb(bytes), { triangles } = checkGlb(glb, bytes.byteLength);
      await view.open(bytes.slice(0));
      Object.assign(s, { glb, file: file.name, triangles, turn: new THREE.Matrix4() });
      s.scale = guessScale(boxOf(view.raw).size);
      settle();
      if (!s.name) s.name = file.name.replace(/\.glb$/i, '').replace(/[_-]+/g, ' ').slice(0, NAME_MAX);
      busy = false; go(0);
    } catch (e) { busy = false; s.glb = null; s.file = ''; draw(); say(/^(This|There)/.test(e.message) ? e.message : `This file could not be opened. ${e.message}`); }
  }

  const panels = {
    File() {
      const input = h('input', { type: 'file', accept: '.glb', className: 'adm-file-input', 'aria-label': 'Choose a .glb file' });
      input.addEventListener('change', () => take(input.files[0]));
      const drop = h('div', { className: `adm-drop up-drop${s.file ? ' has-file' : ''}` }, h('strong', {}, s.file || 'Drop a .glb file here, or click to choose'), h('span', {}, s.file ? 'Drop another file here, or click to change it' : `${LIMITS_TEXT[0].toUpperCase()}${LIMITS_TEXT.slice(1)}`), input);
      drop.addEventListener('dragover', (e) => e.preventDefault());
      drop.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer.files[0]); });
      side.append(drop, h('div', { className: 'with-hint' }, h('p', {}, 'How to make a good file'), hintButton('How to make a good file', 'Most 3D programs can save a model as .glb. FreeCAD does it with File, Export.\nTake out what nobody sees: inner parts, screws, chips. Then the file gets small. A board that plugs in needs no feet.\nLeave the connectors as parts of their own. The app then finds their middle by itself.')),
        ...(entry ? [h('p', {}, 'Type: ', h('b', {}, TYPES[type][0]))] : [heading('What is it?', 'Every type has its own steps after this one. The product gets the same type.\nAn "Other rack unit" is saved as an Extra. A product that is already an Accessory stays one.'),
          h('ul', { className: 'up-ports up-types', 'aria-label': 'What is it?' }, ...Object.entries(TYPES).filter(([k]) => k !== 'accessory').map(([k, [label, where]]) => {
            const b = h('button', { type: 'button', id: `up-type-${k}`, className: 'up-port', 'aria-pressed': String(k === type) }, h('span', {}, label), h('small', {}, where));
            b.addEventListener('click', () => { if (busy) return; choose(k); draw(); if (s.glb) { view.fit(); view.look('angle'); } });
            return h('li', {}, b);
          }))]),
        h('p', { className: 'adm-preview' }, h('b', {}, 'Anyone can download an uploaded model, '), 'also while its product is hidden. Leave secret inner parts out of it.'));
      s.stop = !type;
      return s.glb ? (type ? 'Press Next to go on.' : 'Now choose what it is.') : type ? 'Now choose a file.' : '';
    },
    Front() {
      const turn = (axis, sign) => () => { s.turn.premultiply(new THREE.Matrix4()[`makeRotation${axis}`](sign * Math.PI / 2)); settle(); draw(); view.look('angle'); }, way = sort === 'card' ? -1 : 1;      // a card is seen from behind
      side.append(h('p', {}, plan.turn[0], ...(plan.turn[1] ? [' ', hintButton('How it has to lie', plan.turn[1])] : [])),
        h('div', { className: 'up-buttons' }, button('Turn left', turn('Y', -1)), button('Turn right', turn('Y', 1)), button('Tip forward', turn('X', way)), button('Tip back', turn('X', -way)), button('Roll', turn('Z', -way))),
        pickList('The file is in', MEASURES, s.scale, (v) => { s.scale = Number(v); settle(); draw(); view.look('angle'); }, 'A .glb file should be in meters, but some programs write millimeters. The size below tells you which one is right.'),
        h('p', { className: 'hint up-size' }, size()));
      view.guide(null);
      return warn();
    },
    Save() {
      const input = h('input', { type: 'text', value: s.name, maxLength: NAME_MAX });
      input.addEventListener('input', () => { s.name = input.value; });
      side.append(labelled(input, 'Name of the 3D model', 'Only admins see it, in the list of 3D models. The product has a name of its own.', 'name'),
        h('ul', { className: 'up-facts' }, ...[...plan.facts(), size(), `${s.triangles.toLocaleString('en-US')} triangles`].map((t) => h('li', {}, t))));
      view.guide(null);
      return entry ? 'Every product with this 3D model changes with it.' : 'After saving, the model is chosen for the product. The product itself is saved after that.';
    },
  };

  function draw() {
    const at = now(), focus = side.contains(document.activeElement) ? document.activeElement.id : '';
    s.stop = false; view.face = null;
    side.replaceChildren(h('h3', {}, `${step + 1}. ${{ File: 'The file and its type', Front: 'Its front', Save: 'Save it', ...plan.titles }[at]}`));
    const text = (panels[at] ?? plan.panels[at])();
    trail.replaceChildren(...steps().map((t, i) => h('li', { 'aria-current': i === step ? 'step' : null, className: i < step ? 'done' : '' }, plan.trail?.[t] ?? t)));      // a choice can add or take away steps
    say(text);
    view.mark(s.glb ? plan.marks(at) : []);
    if (s.glb) view.around(plan.around?.(at) ?? []).catch(() => {});      // only there to compare with
    stage.hidden = views.hidden = !s.glb;
    looks.top.hidden = !sort || sort === 'card';
    back.hidden = step === 0;
    next.textContent = at === 'Save' ? 'Save the 3D model' : 'Next';
    next.disabled = busy || !s.glb || s.stop;
    if (focus) document.getElementById(focus)?.focus();
  }
  function go(to) {
    step = to;
    plan.enter?.(now());
    draw();
    view.fit();
    view.look(plan.side?.(now()) ?? 'angle');
  }

  async function save() {
    if (!s.name.trim()) { say('Give the 3D model a name.'); document.getElementById('up-name').focus(); return; }
    busy = true; next.disabled = back.disabled = true; say('Saving…');
    try {
      const by = plan.origin?.();
      if (by?.some((v) => v)) shift(by);
      const facts = plan.store(view.points());
      const bytes = writeGlb(s.glb, matrix().elements, { feet: s.feet });
      const again = readGlb(bytes.buffer);
      const { triangles } = checkGlb(again, bytes.byteLength);
      // what is stored is opened once more and pictured, so a model that would not load for visitors is noticed here
      await view.open(bytes.buffer.slice(0));
      Object.assign(s, { glb: again, triangles, turn: new THREE.Matrix4(), scale: 1000, at: [0, 0, 0], move: [0, 0, 0], feet: true });
      put();
      const res = await api('admin/models', { method: 'POST', body: { action: entry ? 'change' : 'add', ...(entry ? { id: entry.id } : {}), name: s.name.trim(), info: { ...facts, triangles }, file: await packed(bytes), picture: view.picture() } });
      done({ model: res.model, kind: type === 'third-party' && kind === 'accessory' ? kind : type });      // an accessory stays one
    } catch (e) { busy = false; back.disabled = false; draw(); say(e.message); }
  }

  return new Promise((ok) => {
    done = (out) => { removeEventListener('keydown', esc); box.remove(); view.close(); before?.focus?.(); ok(out); };
    const quit = () => {
      if (busy) return;
      if (s.glb && cancel.textContent === 'Cancel') { cancel.textContent = 'Throw it away?'; return; }
      done(null);
    };
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) quit(); };
    addEventListener('keydown', esc);
    cancel.addEventListener('click', quit);
    back.addEventListener('click', () => { if (!busy) go(step - 1); });
    next.addEventListener('click', () => { if (now() === 'Save') save(); else go(step + 1); });
    document.body.append(box);
    if (entry) choose(kind);
    draw();
    cancel.focus();
    if (entry) (async () => {      // change one: it lies in its place already
      busy = true; say('Loading the 3D model…');
      try {
        const bytes = await adapter.loadModelBytes(entry);
        s.glb = readGlb(bytes); s.triangles = checkGlb(s.glb, bytes.byteLength).triangles;
        await view.open(bytes.slice(0));
        plan.load(entry.info);
        put(); busy = false; go(2);
      } catch (e) { busy = false; s.glb = null; draw(); say(e.message); }
    })();
  });
}

// ---------- what stands in a rack ----------

function rackPlan({ h, lib, kind, entry, s, view, side, put, draw, warn, pickList, tick, heading, size, mover, portList, portPick, portMarks }) {
  const devices = lib.rules.hil_devices, plugs = ['hil-device', 'hil-compatible'].includes(kind);
  Object.assign(s, { mount: 'ears', units: 1, ports: new Map(), device: kind === 'hil-device' ? entry?.device ?? 'HIL506+' : null, rows: 0 });
  s.rows = s.device ? devices[s.device].io_rows : kind === 'hil-compatible' ? entry?.info.io_rows ?? 1 : 0;
  const short = (p) => (isIo(p.name) ? p.label.replace(' IO', '') : p.name === 'Port_HSSL' ? 'HSSL' : 'Ethernet');
  return {
    steps: () => ['Rack', ...(plugs ? ['Connectors'] : [])],
    titles: { Rack: 'Its place in the rack', Connectors: 'Its connectors' },
    turn: ['Turn the device until it stands upright and its front faces you.'],
    side: (at) => (at === 'Connectors' ? 'front' : 'angle'),
    places: () => [...s.ports.values()],
    warn: () => look(view.points(), s),
    settle() {
      s.ports.clear();
      const g = guess(view.points());
      s.at = g.at; s.mount = g.mount; s.units = g.units ?? 1;
      put();
      s.feet = !(s.mount === 'ears' && boxOf(view.points()).lo[2] < -1.5);
    },
    load(f) { Object.assign(s, { mount: f.mount, units: f.units ?? 1 }); for (const { name, ...p } of f.ports) s.ports.set(name, p); },
    marks: (at) => (at === 'Connectors' || at === 'Save' ? portMarks(portsFor(s), s.ports, short) : []),
    pick(p, at) { if (at === 'Connectors') portPick(portsFor(s), s.ports, p); },
    facts: () => [s.mount === 'ears' ? `${s.units}U, on its own rack ears` : 'On a rack shelf', ...(s.ports.size ? [`${s.ports.size} connectors`] : [])],
    store: (P) => factsOf(P, s),
    panels: {
      Rack() {
        const again = () => { put(); draw(); };
        side.append(pickList('It stands', [['ears', 'on its own rack ears'], ['shelf', 'on a rack shelf']], s.mount, (v) => { s.mount = v; if (v === 'shelf') s.feet = true; again(); },
          'Rack ears are the two metal strips that are screwed to the rack. A device without them stands on a shelf; the app adds the shelf by itself.'));
        if (s.mount === 'ears') {
          side.append(pickList('Height', Array.from({ length: MOST_UNITS }, (_, i) => [i + 1, `${i + 1}U`]), s.units, (v) => { s.units = Number(v); again(); }),
            tick('Leave out the feet', !s.feet, (on) => { s.feet = !on; again(); }, 'Everything under the lowest red line goes. In a rack it would stand in the unit below.'));
        }
        side.append(heading('Move it (mm)', s.mount === 'ears'
          ? 'The ears have to touch the dark rails, and the device has to stand between the red lines. The app has made a first guess.' : 'The device has to stand on the dark plate, with its front at the front edge. The app has made a first guess.'),
        mover(['To the right', 'To the back', 'Up']), h('p', { className: 'hint up-size' }, size()));
        view.guide(s);
        return warn();
      },
      Connectors() {
        const need = portsFor(s);
        for (const k of [...s.ports.keys()]) if (!need.some((p) => p.name === k)) s.ports.delete(k);
        if (kind === 'hil-device') side.append(pickList('It works like', Object.entries(devices).map(([k, d]) => [k, `${k} (${d.io_rows === 2 ? 'two IO rows' : 'one IO row'})`]), s.device, (v) => { s.device = v; s.rows = devices[v].io_rows; draw(); },
          'The new device starts with the rules of this one: what it connects with, its channels and its plugs. You can change them on the product afterwards.'));
        else side.append(pickList('IO rows it uses on the HIL device', [[0, 'None: it is not connected itself'], [1, 'One'], [2, 'Two']], s.rows, (v) => { s.rows = Number(v); draw(); },
          'One IO row is one analog and one digital connector on the front of the HIL device.'));
        if (need.length) side.append(h('p', {}, 'Choose a connector, then click on it in the 3D view.'));
        side.append(portList(need, s.ports));
        view.guide(null);
        const bad = portProblem(need, s.ports);
        s.stop = !!bad;
        return bad ?? (need.length ? `All connectors are in place.${kind === 'hil-device' ? apartText(s.ports) : ''}` : '');
      },
    },
  };
}
