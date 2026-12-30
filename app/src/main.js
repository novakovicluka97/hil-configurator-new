// Start-up and wiring: shell adapter -> library -> configuration -> scene -> controls.
// The rack configuration lives in state.config; every change comes from the
// rack editor (rackeditor.js, rules in rackmodel.js) or the HIL Connect
// configurator (hilconnect.js) and rebuilds the scene.
import * as early from './early.js';      // first on purpose: see early.js
import * as THREE from 'three';
import { adapter } from './shell.js';
import { Library } from './library.js';
import { descsNeeded, layoutRack, SLIDE } from './layout.js';
import { buildRack, buildItems, disposeItems, highlightBox } from './assembly.js';
import { OPEN, sweep } from './rackdoors.js';
import { buildDimensions } from './dimensions.js';
import { setUnit } from './units.js';
import { racks, withHeight, offered } from './racks.js';
import { buildScenery, deskPorts, deskShift } from './scenery.js';
import { planCables, checkClearance } from './cables.js';
import { drawCables } from './cabledraw.js';
import { STOCK_VIEW, STOCK_VIEW_WITH_DESK } from './viewer.js';
import { HilConnectMode, HC_VIEW, savedDraft } from './hilconnect.js';
import { RackEditor } from './rackeditor.js';
import { lowestFree, itemUnits, itemName, tooDeep } from './rackmodel.js';
import { OWN_SWITCH, partsList } from './parts.js';
import { PartsView } from './partsview.js';
import { describeItem, describeCard } from './details.js';
import { DeskMode, DESK_VIEW } from './desk.js';
import { deskExtras, nextSpot, copyBoard } from './deskmodel.js';
import { withEdits } from './channels.js';
import { QuoteForm } from './quote.js';
import { startGuide, firstVisit } from './tour.js';
import { FONT } from './textures.js';
import { loadThumbs } from './thumbs.js';
import { saveQuotePdf, setupLink, setupFromHash, isSetupHash, pdfWish } from './quotepdf.js';
import { offerPdf } from './pdflink.js';
import { rackSetup, isFirst } from './readyracks.js';

// Edition: the configurator page carries <meta name="hil-edition" content="configurator">. It has the parts list
// and "Request a Quote". A page without the mark is a plain viewer.
const CONFIGURATOR = document.querySelector('meta[name="hil-edition"]')?.content === 'configurator';
// acadData: packed/academic.json. academic: is this a university setup? The quote form's market vertical decides.
let acadData = null, partsView = null, academic = false;
let quote = null;

const $ = (s) => document.querySelector(s);
// The admin panel shows this page in a frame of its own to edit a ready-made rack (adminracks.js). Then the page shows only what
// building a rack needs, and the admin panel loads the rack and saves it. In any other frame this is false.
const EDITING = (() => { try { return window.frameElement?.id === 'adm-editor'; } catch { return false; } })();
const PLUG = 'io-cable-plug';           // the model of the IO cables' plug
const EMPTY = { format: 'hil-visualizer/configuration', version: 2, scene: 'rack', rack: 'rack-37u', testbedName: 'Typhoon HIL Testbed', items: [], connections: [], parallel: [] };

const state = { mode: 'rack', config: null, rack: null, layout: null, rackObj: null, items: null, selected: -1, selectedId: null, door: 'hidden', sides: 'hidden', dims: null, showDims: true, rackPicks: [],
  cables: null, cableDraw: null, selectedCable: null, cableGroup: [], showCables: { io: true, par: true, pc: true },
  shelves: new Map() };            // unit id -> is its shelf pulled out? Only a way to look at the rack, never saved with it
let viewer, lib, scenery, hilite, hc, editor, desk;
let hoverBox, ghostBox;          // outlines in the 3D view: the unit under the pointer in the rack strip, and where a dragged block would land
const endHilites = [];          // green outlines of the units a new cable can go to
const FITS = '#1a8f3c';         // green: "it fits here", while dragging a unit and while connecting a cable

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { bg: v('--scene-bg'), floor: v('--floor'), label: v('--label'), accent: v('--accent'), strong: v('--strong'), strongInk: v('--strong-ink'),
    panel: v('--panel'), fg: v('--fg'), title: v('--title'), line: v('--line'), chip: v('--chip') };
}

function applyTheme() {
  const t = themeColors();
  viewer.setBackground(t.bg);
  scenery?.setTheme(t);
  state.dims?.setTheme(t);
  hilite?.userData.setColor(t.accent);
  hc?.setTheme(t);
  desk?.setTheme(t);
  viewer.invalidate();
  viewer.cube.setColors({ face: t.panel, ink: t.title, edge: t.line, hot: t.strong, hotInk: t.strongInk });
}

/** Items that name a saved HIL Connect configuration but carry no slots get them (rack files written by hand). */
async function resolveSaved(config) {
  for (const it of config.items) {
    if (!it.saved || it.slots) continue;
    const c = await adapter.loadConfiguration(it.saved);
    if (!c) { it.savedMissing = true; continue; }
    const d = savedDraft(c);
    Object.assign(it, { slots: d.slots, frontText: d.frontText, label: c.name }, d.base ? { configuration: d.base } : {});
  }
}

// Scene rebuilds run one after another, always from the latest state.config.
let building = Promise.resolve();
function rebuild() { building = building.then(buildScene).catch(fail); return building; }

async function buildScene() {
  const config = state.config;
  await resolveSaved(config);
  await Promise.all(descsNeeded(config, lib).map(id => lib.loadDesc(id)));
  for (const id of state.shelves.keys()) if (!config.items.some(i => i.id === id && i.carries)) state.shelves.delete(id);
  const shelves = new Map(state.shelves), layout = layoutRack(config, lib, shelves), out = [...shelves.values()].includes(true);
  if (!loaded) {
    // the first scene: the bar moves with every model that is ready
    const ids = [...new Set([layout.rack.model, ...layout.items.flatMap(i => i.parts.map(p => p.model))])];
    let done = 0;
    for (const id of ids) lib.template(id).then(() => progress('Loading models…', 0.5 + 0.45 * ++done / ids.length), () => {});
  }
  const [rackObj, items, plug] = await Promise.all([
    buildRack(layout, lib, viewer.renderer, config.testbedName ?? ''),
    buildItems(layout, lib, viewer.renderer),
    config.connections?.length ? lib.template(PLUG) : null,
  ]);
  if (config !== state.config) {          // the visitor has chosen something else meanwhile, and its own build is next: showing this one would put the new parts list beside the old rack
    rackObj.doorText?.geometry.dispose(); rackObj.doorText?.material.map.dispose();
    disposeItems(items);
    return;
  }
  if (state.rackObj) {
    state.rackObj.doorText?.geometry.dispose(); state.rackObj.doorText?.material.map.dispose();
    state.rackObj.root.removeFromParent();
  }
  disposeItems(state.items);
  state.cableDraw?.dispose();
  state.dims?.dispose();
  const shift = deskShift(layout.rack.desc, state.sides === 'open' ? rackObj.sides[0]?.reach : 0);
  scenery.setRack(layout.rack.desc, shift);
  const ports = deskPorts(shift), plan = planCables(lib, config, out ? layoutRack(config, lib) : layout, ports);
  if (out) {        // the cables follow a shelf that is pulled out, but what to buy for them does not change
    const loose = new Map(planCables(lib, config, layout, ports).cables.map(c => [c.id, c]));
    for (const c of plan.cables) { const l = loose.get(c.id); if (l) Object.assign(c, { route: l.route }, c.cut ? { cut: l.cut } : {}, c.plugs ? { plugs: l.plugs } : {}); }
  }
  scenery.setSwitch(plan.network.own);
  const cableDraw = drawCables(plan.cables, plug?.drawParts([]));
  const dims = buildDimensions(layout.rack.desc, themeColors());
  rackObj.root.traverse(o => { if (o.isMesh && o.name !== 'DoorGlass' && !o.parent?.name?.includes('Glass')) o.userData.blocks = true; });
  viewer.scene.add(rackObj.root, items.group, cableDraw.group, dims.group);
  state.selectedCable = null;             // the numbers of the cables changed with the plan
  Object.assign(state, { rack: config.rack, layout, rackObj, items, cables: plan, cablesOf: config, cableDraw, dims, deskShift: shift });
  showCables();
  const inRack = state.mode === 'rack';
  rackObj.root.visible = items.group.visible = cableDraw.group.visible = inRack;
  refreshPicks();
  placeDoors();
  select(state.selectedId);
  renderParts();
  viewer.invalidate();
  // switch port rule: say it where the user is looking, unless a message is already showing
  if (plan.network?.message && $('#ed-msg').hidden) editor.message(plan.network.message);
}

/** What a click in rack mode can hit: units, cables, and the things that stand in the way (rack, desk). */
function refreshPicks() {
  if (!state.items) return;
  const blockers = [];
  state.rackObj.root.traverse(o => { if (o.userData.blocks && o !== state.rackObj.doorText) blockers.push(o); });
  scenery.desk.traverse(o => { if (o.isMesh) { o.userData.blocks = true; blockers.push(o); } });
  state.rackPicks = [...state.items.pickables, ...state.cableDraw.meshes, ...blockers];
  if (state.mode === 'rack') aim();
  viewer.invalidate();
}

/** What a click hits in rack mode. While a cable is being connected the clicks go through the cables, to the units behind them. */
function aim() { viewer.pickables = editor?.link ? state.rackPicks.filter(o => o.userData.cable == null) : state.rackPicks; }

/** The setup as the quote request and the PDF's link carry it. */
const currentSetup = () => (state.mode === 'desk' ? { scene: 'desk', ...desk.cfg } : state.config);

/**
 * The rack alone for the PDF, front and back, cut out on white: no desk, floor or marks, and no cables that leave the rack.
 * Open doors and side panels are closed for the picture; those the visitor hid stay hidden.
 */
function rackPictures() {
  const { rackObj, items, cableDraw, cables } = state;
  const rack = [rackObj.root, items.group, cableDraw.group];
  const away = cableDraw.meshes.filter((m, i) => cables.cables[i].type === 'pc' && cables.cables[i].to === null);
  const touched = [...viewer.scene.children.filter(o => !o.isLight), ...away].map(o => [o, o.visible]);
  const hinges = [...(rackObj.door ? [rackObj.door] : []), ...rackObj.backDoor.map(h => h.pivot), ...rackObj.sides.map(h => h.pivot)], turned = hinges.map(h => h.rotation.y);
  try {
    for (const [o] of touched) o.visible = rack.includes(o);
    for (const h of hinges) h.rotation.y = 0;
    items.dim(null);
    cableDraw.highlight(new Set());
    rackObj.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rackObj.root).expandByScalar(0.004);
    return [{ label: 'Front', ...viewer.portrait(box, [0.1, 0.03, 1]) }, { label: 'Back', ...viewer.portrait(box, [-0.1, 0.03, -1]) }];
  } finally {
    for (const [o, on] of touched) o.visible = on;
    hinges.forEach((h, i) => { h.rotation.y = turned[i]; });
    if (state.mode === 'rack') select(state.selectedId);     // the selected unit or cable stands out again
    viewer.invalidate();
    viewer.frame();       // the screen shows the visitor's own view again before the browser paints
  }
}

/** Two pictures of the desk for the PDF: the usual view and from above. White background, nothing selected. */
function deskPictures() {
  const light = { ...themeColors(), bg: '#ffffff', floor: '#e6e7e8', label: '#414042' };
  const marks = [desk.hilite, desk.dims?.group].filter(o => o?.visible);
  desk.release();
  try {
    viewer.setBackground(light.bg);
    scenery.setTheme(light);
    desk.setTheme(light);
    for (const o of marks) o.visible = false;
    const s = viewer.stock, top = s.snapTarget('top');
    return [{ label: 'Your desk', ...viewer.shot(s.target.clone().lerp(s.position, 0.62), s.target, 1680, 700) },   // closer than on screen
      { label: 'From above', ...viewer.shot(top.clone().addScaledVector(top.clone().set(0, 1, 0.0001).normalize(), s.snapDist('top') * 0.62), top, 1680, 700) }];
  } finally {
    for (const o of marks) o.visible = true;
    applyTheme();
  }
}

/** Save the setup as a PDF. `visitor`: details from the quote form, when a request was sent. */
async function savePdf(visitor = null) {
  shelvesIn();              // on the pictures the doors are closed, so every shelf is in
  await building;
  if (!state.parts) throw new Error('The parts list is not ready yet.');
  const desk_ = state.mode === 'desk';
  return saveQuotePdf({ title: desk_ ? desk.cfg.name : state.config.testbedName, kind: desk_ ? 'Desk setup' : 'Rack setup', academic,
    parts: state.parts, pictures: desk_ ? deskPictures() : rackPictures(), visitor, link: await setupLink(currentSetup()), asset: (path) => adapter.assetURL(path) });
}

/** Open the setup that the page address carries (the link in a PDF or an email). -> true when the link also asks for the PDF. */
async function openLink() {
  const wish = CONFIGURATOR ? pdfWish(location.hash) : null, cfg = await setupFromHash(location.hash);
  let opened = false;
  try {
    if (!cfg) throw new Error('unreadable');
    if (cfg.scene === 'desk') {
      if (state.mode !== 'desk') await setMode('desk');
      await desk.load(cfg, ['Setup opened from your link.', 'ok']);
    } else {
      if (state.mode !== 'rack') await setMode('rack');
      editor.load(cfg, await editor.readyKey(cfg).catch(() => null));
    }
    if (wish) setAcademic(wish.academic);
    opened = true;
  } catch (e) {
    console.warn('Setup link not opened:', e);
    editor.message('This link could not be read, so nothing was changed.');
  }
  // the long link leaves the address bar; what stays is the mode, as everywhere else
  history.replaceState(null, '', location.pathname + location.search + (state.mode === 'desk' ? '#desk' : state.mode === 'hilconnect' ? '#hil-connect' : ''));
  return opened && !!wish;
}

/** The parts list (configurator only). */
function renderParts() {
  if (!partsView) return;
  if (state.mode === 'desk') { renderDeskParts(); return; }
  if (!state.layout || state.cablesOf !== state.config) return;        // the rack is still being rebuilt for this setup: buildScene draws the list when it is done
  state.parts = partsList(lib, state.config, state.layout, state.cables, acadData, { academic });
  partsView.render(state.parts);
}

/** Desk mode: the desk's HIL device, the boards and controllers on it, and its cables. */
function renderDeskParts() {
  if (!partsView || !desk) return;
  const c = desk.cfg, n = desk.cableCount;
  const items = c.devices.map((product, i) => ({ id: `desk-dev-${i}`, product }));
  const extra = deskExtras(desk.data, c);
  // lines without an id are not catalogue products: they are listed so the picture and the list agree
  if (n.subd) extra.push({ group: 'Cables and accessories', name: 'Sub-D cables, interface board to controller', qty: n.subd, note: 'not a catalogue item' });
  if (n.bnc) extra.push({ group: 'Cables and accessories', name: 'BNC cables, interface board to controller', qty: n.bnc, note: 'not a catalogue item' });
  extra.push({ group: 'Cables and accessories', ...OWN_SWITCH });       // also for one device alone, which goes to the laptop by USB
  state.parts = partsList(lib, { rack: null, items }, { items: items.map(x => ({ id: x.id })) }, { items: desk.cableItems() }, acadData, { academic, extra });
  partsView.render(state.parts);
}

/** Desk mode: which of the buttons on the selected thing it has. A board can go one HIL device up or down when there is one it fits. */
function deskTools() {
  const id = desk.objs.get(desk.selected)?.kind === 'board' ? desk.selected : null;
  for (const b of document.querySelectorAll('#sel-tools button')) {
    const k = b.dataset.do;
    b.dataset.rack ??= b.title;
    b.hidden = k === 'cable' || k === 'slide' || (k === 'copy' ? !id || !copyBoard(desk.data, desk.cfg, id) : k === 'remove' ? desk.selected?.startsWith('dev:') && desk.cfg.devices.length < 2 : !id || !nextSpot(desk.data, desk.cfg, id, k === 'up' ? 1 : -1));
    if (k !== 'cable' && k !== 'slide') b.title = b.ariaLabel = k === 'copy' ? 'The same board once more' : k === 'remove' ? 'Remove from the desk' : `Move one HIL device ${k}`;
  }
}

/**
 * Products no longer sold (units.json withdrawn, from catalog/withdrawn.json) -> their replacements,
 * in a rack configuration. -> {cfg, swapped: ['HIL506 → HIL506+', ...]}
 */
function replaceWithdrawn(cfg) {
  const W = lib.units.withdrawn ?? {}, swapped = new Set();
  const swap = (id) => { const w = W[id]; if (!w) return id; swapped.add(`${w.name} → ${w.replacement_name}`); return w.replaced_by; };
  const items = (cfg?.items ?? []).map(it => ({ ...it, product: swap(it.product), ...(it.carries ? { carries: swap(it.carries) } : {}) }));
  return { cfg: cfg ? { ...cfg, items } : cfg, swapped: [...swapped] };
}

/** A university setup or a commercial one. It changes the names and part numbers of the HIL devices and what comes with them. */
function setAcademic(on) {
  academic = on;
  renderParts();
  select(state.selectedId);
  if (state.mode === 'hilconnect') hc.refresh();
}

const NARROW = matchMedia('(max-width:760px)');

/** A rack unit range of the rack as a box in the 3D view (the space a block of `units` takes from `unit` up). */
function unitBox(unit, units) {
  const d = state.layout.rack.desc, pitch = d.units.pitch_mm / 1000, y0 = d.units.unit1_lower_z_mm / 1000 + (unit - 1) * pitch;
  return new THREE.Box3(new THREE.Vector3(-0.2413, y0, -0.36), new THREE.Vector3(0.2413, y0 + units * pitch, 0.012));
}

/** The rack unit under the pointer in the 3D view, for a dragged block of `units` (its lowest unit), or null. */
function unitAt(e, units) {
  if (state.mode !== 'rack' || !state.layout) return null;
  const r = viewer.renderer.domElement.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), viewer.camera);
  // where the pointer meets the plane of the rack's front
  const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
  const d = state.layout.rack.desc, pitch = d.units.pitch_mm / 1000, y1 = d.units.unit1_lower_z_mm / 1000, nU = d.rack_units;
  if (!p || Math.abs(p.x) > 0.34 || p.y < y1 - 0.06 || p.y > y1 + nU * pitch + 0.06) return null;
  return Math.max(1, Math.min(nU - units + 1, Math.round((p.y - y1) / pitch - units / 2) + 1));
}

/** New configuration from the editor: show it. */
function onChange(cfg) {
  editor.endLink();
  const had = new Set((state.config?.items ?? []).map(i => i.id));
  const added = loaded ? cfg.items.filter(i => !had.has(i.id)) : [];
  state.config = cfg;
  if (state.selectedId && !cfg.items.some(i => i.id === state.selectedId)) state.selectedId = null;
  renderPanel();
  editor.render();
  const built = rebuild();
  // one unit was added: it slides into the rack from the front, and the camera turns to it
  if (added.length === 1 && state.mode === 'rack') built.then(() => {
    const li = state.layout?.items.find(i => i.id === added[0].id);
    if (!li) return;
    viewer.focus(state.items.boxes.get(li.index));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const step = state.items.slideIn(li.index);
    if (!step) return;
    const tick = (now) => { const moving = step(now); if (!moving) viewer.tickers.delete(tick); return moving; };
    viewer.tickers.add(tick);
    viewer.invalidate();
  });
}

/** The front and the back door: 'closed', 'open' or 'hidden'. They move together. A closed door pushes the shelves back in. */
function setDoor(mode) {
  state.door = mode;
  placeDoors();
  if (mode === 'closed') shelvesIn();
}
/** Every shelf back in its rack, at once. */
function shelvesIn() { if ([...state.shelves.values()].includes(true)) { state.shelves.clear(); rebuild(); } }

/** Slide the shelf of unit `id` out of the rack, or back in, with the device on it. A closed door opens for it. */
async function slideShelf(id) {
  const out = !state.shelves.get(id);
  state.shelves.set(id, out);
  if (out && state.door === 'closed') setDoor('open');
  await rebuild();
  const li = state.layout.items.find(i => i.id === id);
  if (!li || state.shelves.get(id) !== out || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // the picture is ready with the shelf in its new place; it glides there from the old one, and its cables come when it stands still
  const step = state.items.slideIn(li.index, 420, (out ? -1 : 1) * SLIDE / 1000), draw = state.cableDraw;
  if (!step) return;
  const mine = draw.meshes.filter((m, i) => m.visible && state.cables.cables[i].ends.includes(id));
  for (const m of mine) m.visible = false;
  const tick = (now) => { const moving = step(now); if (!moving) { viewer.tickers.delete(tick); if (state.cableDraw === draw) showCables(); } return moving; };
  viewer.tickers.add(tick);
  viewer.invalidate();
}

/** The slide button on the selected unit: only for a device that stands on a shelf. */
function slideTool() {
  const b = $('#sel-tools [data-do="slide"]'), id = state.selectedId, on = !!state.shelves.get(id);
  b.hidden = !state.config?.items.some(i => i.id === id && i.carries);
  b.title = b.ariaLabel = on ? 'Slide the shelf back in' : 'Slide the shelf out';
  b.setAttribute('aria-pressed', String(on));
}

/** The side panels: the same three. Open ones need the place where the desk stands, so it moves, and its network cable with it. */
function setSides(mode) {
  state.sides = mode;
  placeDoors();
  const r = state.rackObj;
  if (r && deskShift(state.layout.rack.desc, mode === 'open' ? r.sides[0]?.reach : 0) !== state.deskShift) rebuild();
}

/** 'mm' or 'in': the dimensions in the 3D view and the sizes in the details of a unit. */
function setUnits(unit) {
  setUnit(unit);
  for (const b of document.querySelectorAll('#units button')) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));
  if (state.dims) {
    state.dims.dispose();
    state.dims = buildDimensions(state.layout.rack.desc, themeColors());
    viewer.scene.add(state.dims.group);
    placeDoors();
  }
  desk?.sizes();
  hc?.sizes();
  if (state.selectedId != null) select(state.selectedId);
}

/** The "Dimensions" tick of the View menu: one for the rack, the desk and the HIL Connect. */
function setDims(on) {
  state.showDims = on;
  desk.setShow({ dims: on });
  hc.setDims(on);
  placeDoors();
}

/** Put the doors and side panels of the rack where the switches say, and draw the floor space they need. */
function placeDoors() {
  const r = state.rackObj, moving = [];
  if (r) {
    const put = (pivot, sign, mode, angle) => {
      pivot.visible = mode !== 'hidden';
      pivot.rotation.y = mode === 'open' ? sign * angle : 0;
      if (mode === 'open') moving.push({ pivot, sign, angle });
    };
    if (r.door) put(r.door, 1, state.door, OPEN.front);
    for (const h of r.backDoor) put(h.pivot, h.sign, state.door, OPEN.rear);
    for (const h of r.sides) put(h.pivot, h.sign, state.sides, OPEN.side);
    state.dims.setOpen(sweep(moving));
    state.dims.group.visible = state.showDims && state.mode === 'rack';
    $('#sides-row').hidden = !r.sides.length || state.mode !== 'rack';
    $('#lbl-door').textContent = r.backDoor.length ? 'Front and back door' : 'Door';
  }
  for (const b of document.querySelectorAll('#door button')) b.setAttribute('aria-pressed', String(b.dataset.door === state.door));
  for (const b of document.querySelectorAll('#sides button')) b.setAttribute('aria-pressed', String(b.dataset.sides === state.sides));
  viewer.invalidate();
}

/** The desk beside the rack: off until the visitor ticks it in the View menu. */
function showDesk() { scenery.desk.visible = state.mode === 'rack' && $('#show-desk').checked; }

/** The start view of rack mode, with or without the desk in the picture. */
const rackView = () => ($('#show-desk').checked ? STOCK_VIEW_WITH_DESK : STOCK_VIEW);

/** The cable ticks: one per type. A network cable that leaves the rack reaches the desk only while that is shown. The desk is set here too, so the two never disagree. */
function showCables() {
  showDesk();
  const d = state.cableDraw;
  if (!d) return;
  d.setVisible(state.showCables, $('#show-desk').checked);
  viewer.invalidate();
}

function clearEnds() { for (const h of endHilites.splice(0)) { h.removeFromParent(); h.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); } }

/** Outline the units a new cable can go to, in green. */
function showEnds(ids) {
  clearEnds();
  for (const id of ids) {
    const li = state.layout.items.find(i => i.id === id);
    const box = li && state.items.boxes.get(li.index);
    if (!box) continue;
    const h = highlightBox(FITS, 3);
    h.children[0].material.opacity = 0.22;
    h.userData.show(box);
    viewer.scene.add(h);
    endHilites.push(h);
  }
}

/** A cable is being connected (rackeditor.js, startLink): the units that fit are green, the rest steps back, and all of them come into view. */
function showLink(link, move = false) {
  aim();
  if (!link?.targets.size) return;
  const at = (id) => state.layout.items.find(i => i.id === id)?.index, lit = [link.from, ...link.targets].map(at).filter(i => i != null);
  state.items.dim(new Set(lit));
  showEnds(link.targets);
  if (move) {
    const all = new THREE.Box3();
    for (const i of lit) if (state.items.boxes.get(i)) all.union(state.items.boxes.get(i));
    viewer.focus(all, true);
    if (NARROW.matches) scrollTo({ top: 0, behavior: 'smooth' });       // on a phone the 3D view may be out of sight
  }
  viewer.invalidate();
}

/**
 * The small buttons that sit on the selected unit (up, down, copy, cable, remove). They are part of the page, not of the
 * 3D picture, so after every picture they are moved to where the unit is drawn: just right of it. On the desk they sit on the
 * selected board, controller or device; the cable button is for the rack only.
 */
const toolSpot = new THREE.Vector3();
function placeTools() {
  const tools = $('#sel-tools');
  const box = !loaded ? null : state.mode === 'desk' ? (desk.hold || desk.anims.size ? null : desk.selectedBox())
    : state.mode === 'rack' && state.selected >= 0 && !editor.link ? state.items?.boxes.get(state.selected) : null;
  let at = null;
  if (box) {
    const w = viewer.el.clientWidth, h = viewer.el.clientHeight, y = (box.min.y + box.max.y) / 2;
    let right = -Infinity, top = 0, seen = true;
    for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) {
      toolSpot.set(x, y, z).project(viewer.camera);
      if (toolSpot.z > 1) seen = false;
      const px = (toolSpot.x * 0.5 + 0.5) * w;
      if (px > right) { right = px; top = (-toolSpot.y * 0.5 + 0.5) * h; }
    }
    const tw = tools.offsetWidth || 150, th = tools.offsetHeight || 40;
    if (seen && right > -20 && right < w + 20 && top > -20 && top < h + 20) {
      at = `translate(${Math.round(Math.min(w - tw - 8, Math.max(8, right + 10)))}px, ${Math.round(Math.min(h - th - 8, Math.max(8, top - th / 2)))}px)`;
    }
  }
  if (tools.hidden !== !at) tools.hidden = !at;
  if (at && tools.style.transform !== at) tools.style.transform = at;
}

/**
 * The visitor picked something else, or nothing: a message about what they did before goes away. The one about too few
 * switch ports is about the rack as it stands, so it stays (while a new rack is being built, rebuild() says it).
 */
function clearMessage() {
  editor.message((state.cablesOf === state.config && state.cables.network?.message) || '');
}

/**
 * Select by item id (null: nothing). It, its cables and the units at their other ends keep their colours, everything else steps back into the shade.
 * Red is only for what is selected: the box around the unit, or the cable itself (selectCable). The units a selected cable joins keep their colours too.
 * `focus`: the visitor picked it just now, so the camera glides to it and an old message goes.
 */
function select(id, focus = false) {
  if (focus) clearMessage();
  state.selectedId = id ?? null;
  if (id != null) state.selectedCable = null;
  const item = state.layout?.items.find(i => i.id === id);
  state.selected = item ? item.index : -1;
  const inRack = state.mode === 'rack';
  hilite.userData.show(item && inRack ? state.items.boxes.get(item.index) : null);
  if (focus && item && inRack) viewer.focus(state.items.boxes.get(item.index));
  const cables = state.cables?.cables ?? [];
  const mine = new Set(), ends = new Set();
  if (item) cables.forEach((c, i) => { if (c.ends.includes(id)) { mine.add(i); c.ends.forEach(e => e && e !== id && ends.add(e)); } });
  const picked = new Set(state.selectedCable != null ? state.cableGroup : []);
  for (const i of picked) { mine.add(i); cables[i].ends.forEach(e => e && ends.add(e)); }
  const shade = inRack && (!!item || picked.size > 0);
  state.items?.dim(shade ? new Set(state.layout.items.filter(i => i === item || ends.has(i.id)).map(i => i.index)) : null);
  state.cableDraw?.highlight(picked, themeColors().accent, shade ? mine : null);
  clearEnds();
  if (inRack && editor.link) showLink(editor.link);
  viewer.invalidate();
  editor.render();
  if (inRack) slideTool();
}

/**
 * Select a cable: it turns red, the units at its ends keep their colours, the panel says what it connects. `group`: the cables that light up
 * with it. By default the two ribbons of an IO row do so together, as they are bought together.
 */
function selectCable(i, group = null) {
  const all = state.cables.cables, set = all[i].set;
  state.selectedId = null;
  state.cableGroup = group ?? (set ? all.flatMap((c, j) => (c.set === set ? [j] : [])) : [i]);
  state.selectedCable = state.selectedCable === i ? null : i;
  clearMessage();
  select(null);
}

/**
 * The rack buttons: one per height, and under them the floor sizes this height comes in. A height button takes a floor size
 * that is deep enough for the units in the rack. A button that has none is grey and says why.
 */
function renderRackButtons() {
  const now = state.config.rack, all = racks(lib, now), deep = all.filter((r) => r.id === now || !tooDeep(lib, state.config, r.id)), units = all.find((r) => r.id === now)?.units, bases = all.filter((r) => r.units === units);
  const heights = [...new Set(all.map((r) => r.units))];
  // two racks of the same size are told apart by their names
  const text = (r) => (bases.some((x) => x !== r && x.base === r.base) ? r.name : `${r.base} cm`);
  const height = (u) => (deep.some((r) => r.units === u) ? withHeight(deep, now, u) : withHeight(all, now, u));
  const button = (label, rack, on, title) => {
    const unit = deep.some((r) => r.id === rack) ? null : tooDeep(lib, state.config, rack);
    if (unit) title = `${itemName(lib, unit)} is too deep for this size. Take it out first, or choose a deeper rack.`;
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.dataset.rack = rack; b.title = title;
    b.setAttribute('aria-pressed', String(on));
    if (unit) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => { if (unit) editor.message(title); else if (rack !== state.config.rack) editor.commit({ cfg: { ...state.config, rack } }); });
    return b;
  };
  const had = document.activeElement?.closest?.('#rack-size, #rack-base'), at = had ? [...had.children].indexOf(document.activeElement) : -1;
  $('#rack-size').replaceChildren(...heights.map(u => button(`${u}U`, height(u), u === units, `A rack with ${u} units of height`)));
  $('#rack-base').replaceChildren(...bases.map(r => button(text(r), r.id, r.id === now, `${r.name}: ${r.width} cm wide, ${r.depth} cm deep`)));
  had?.children[at]?.focus();          // the buttons are new: the keyboard stays where it was
}

function renderPanel() {
  renderRackButtons();
  const om = $('#omitted');
  om.replaceChildren();
  const layout = state.config === state.layout?.config ? state.layout : layoutRack(state.config, lib);
  if (layout.omitted.length) {
    const p = document.createElement('div');
    p.textContent = `Left out: ${layout.omitted.length} of ${state.config.items.length} items don't fit this rack.`;
    const ul = document.createElement('ul');
    for (const o of layout.omitted) { const li = document.createElement('li'); li.textContent = `${o.name}: ${o.reason}`; ul.append(li); }
    om.append(p, ul);
  }
  om.hidden = !layout.omitted.length;
}

/** Draft for the configurator from a rack item. */
function itemDraft(item) {
  const it = state.config.items[item.index];
  return { slots: { ...item.cards }, frontText: item.frontText.text, base: item.configuration,
    label: it.saved ?? null, name: it.label, changed: Boolean(it.slots && !it.saved && it.label !== 'empty') };
}

/** Configurator draft -> the fields of rack item `id`. */
function draftFields(draft) {
  if (draft.base && !draft.changed && !draft.label) return { configuration: draft.base };
  const f = { slots: { ...draft.slots }, frontText: draft.frontText, label: draft.title ?? draft.label ?? 'custom' };
  if (draft.base) f.configuration = draft.base;
  if (draft.label && !draft.changed) f.saved = draft.label;
  return f;
}

/** The parts list lives in the rack panel; desk mode borrows it. */
let partsHome = null;
function moveParts(toDesk) {
  const e = $('#parts-section');
  if (!partsHome) { partsHome = document.createComment('#parts-section'); e.before(partsHome); }
  (toDesk ? $('#desk-parts-slot') : partsHome.parentNode).insertBefore(e, toDesk ? null : partsHome.nextSibling);
}

/** Switch mode: rack, desk or hilconnect. Each keeps its own configuration.
 *  HIL Connect mode opens with `draft` (else the last one, else Universal). */
async function setMode(mode, draft = null, rackItem = null) {
  const was = state.mode;
  editor.endLink();
  openView(false);
  state.mode = mode;
  for (const e of document.querySelectorAll('#view-menu [data-in]')) e.hidden = e.dataset.in !== mode;
  if (mode !== 'rack') $('#sides-row').hidden = true;
  for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const inRack = mode === 'rack';
  state.rackObj.root.visible = state.items.group.visible = inRack;
  if (state.cableDraw) state.cableDraw.group.visible = inRack;
  if (!inRack) clearEnds();
  showDesk();
  scenery.rackShadow.visible = inRack;
  if (state.dims) state.dims.group.visible = inRack && state.showDims;
  $('#rack-panel').hidden = !inRack;
  if (was === 'hilconnect' && mode !== 'hilconnect') hc.close();
  if (was === 'desk' && mode !== 'desk') { desk.close(); moveParts(false); }
  const hash = (h) => { try { history.replaceState(null, '', h || location.pathname + location.search); } catch {} };
  if (inRack) {
    aim();
    for (const b of document.querySelectorAll('#sel-tools [data-rack]')) { b.title = b.ariaLabel = b.dataset.rack; if (b.dataset.do !== 'cable' && b.dataset.do !== 'slide') b.hidden = false; }      // the desk had its own (deskTools)
    placeDoors();                          // brings the side doors row of the menu back, if this rack has them
    viewer.setStock(rackView());
    select(state.selectedId);
    renderParts();
    if (location.hash) hash('');
  } else if (mode === 'desk') {
    hilite.visible = false;
    moveParts(true);
    await desk.open();
    viewer.pickables = desk.picks;
    viewer.setStock(DESK_VIEW);
    renderParts();
    hash('#desk');
  } else {
    hilite.visible = false;
    await hc.open(draft ?? hc.draft ?? hc.presetDraft('universal'), rackItem);
    viewer.pickables = hc.picks ?? [];
    viewer.setStock(HC_VIEW);
    if (!rackItem) hash('#hil-connect');
  }
  viewer.invalidate();
  if (loaded && !EDITING && firstVisit(mode)) guide(mode);
}

/** The guide of one mode. The rack guide lets the visitor try the mode switch, so it returns to the rack before each step. */
let loaded = false;
function guide(mode) { return startGuide(mode, mode === 'rack' ? () => (state.mode === 'rack' ? null : setMode('rack')) : null); }

function configure(id) {
  const item = state.layout.items.find(i => i.id === id);
  if (item?.cards) setMode('hilconnect', itemDraft(item), { index: item.index, id, unit: item.unit, units: item.units }).catch(fail);
}

/** The small menu of the View button: doors, what is shown, and the units. A click beside it, or Esc, closes it. */
function openView(on) {
  $('#view-menu').hidden = !on;
  $('#view-btn').setAttribute('aria-expanded', String(on));
}

function wireControls() {
  $('#view-btn').addEventListener('click', () => openView($('#view-menu').hidden));
  addEventListener('pointerdown', e => { if (!$('#view-menu').hidden && !e.target.closest?.('#view-menu, #view-btn')) openView(false); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#view-menu').hidden) { openView(false); $('#view-btn').focus(); } });
  for (const b of document.querySelectorAll('#door button')) b.addEventListener('click', () => setDoor(b.dataset.door));
  for (const b of document.querySelectorAll('#sides button')) b.addEventListener('click', () => setSides(b.dataset.sides));
  $('#show-dims').addEventListener('change', e => setDims(e.target.checked));
  for (const b of document.querySelectorAll('#units button')) b.addEventListener('click', () => setUnits(b.dataset.unit));
  $('#guide').addEventListener('click', () => guide(state.mode));
  for (const b of document.querySelectorAll('#mode button')) b.addEventListener('click', () => {
    if (b.dataset.mode !== state.mode) setMode(b.dataset.mode).catch(fail);
  });
  // empty the rack at once, no question: undo brings it back
  $('#ed-new').addEventListener('click', () => {
    if (!state.config.items.length) { editor.message('The rack is already empty.'); return; }
    editor.commit({ cfg: { ...EMPTY, rack: state.config.rack, testbedName: state.config.testbedName } });
    editor.savedAs = null;            // a new rack: saving it must not silently replace the saved one
    select(null);
  });
  hc.onUseInRack = async (draft) => {
    const id = hc.rackItem.id;
    await setMode('rack');
    editor.replace(id, draftFields(draft));
    select(id);
  };
  // HIL Connect mode on its own: add the HIL Connect to the rack as a new unit, in the lowest free space
  hc.onAddToRack = async (draft) => {
    await setMode('rack');
    const cand = { product: 'hil-connect-chassis', ...draftFields(draft) };
    const unit = lowestFree(lib, state.config, cand);
    if (unit == null) { editor.message(`There is no free space of ${itemUnits(lib, cand)}U in this rack for the HIL Connect. Make room, or choose a taller rack.`); return; }
    editor.add({ ...cand, unit });
  };
  hc.onSaved = () => editor.refreshSaved();
  addEventListener('hashchange', () => {
    if (isSetupHash(location.hash)) { openLink().then((pdf) => { if (pdf) return offerPdf(savePdf); }).catch(fail); return; }
    const want = location.hash === '#hil-connect' ? 'hilconnect' : location.hash === '#desk' ? 'desk' : 'rack';
    if (want !== state.mode) setMode(want).catch(fail);
  });
  $('#show-desk').addEventListener('change', () => {
    if (state.mode === 'rack') viewer.stock = rackView();     // the camera stays; the next click on the view cube frames the desk too
    showCables();
  });
  for (const [id, type] of [['#show-io', 'io'], ['#show-par', 'par'], ['#show-pc', 'pc']]) {
    $(id).addEventListener('change', e => { state.showCables[type] = e.target.checked; showCables(); });
  }
  for (const k of ['io', 'pc', 'par']) $(`#desk-show-${k}`).addEventListener('change', e => desk.setShow({ [k]: e.target.checked }));
  // the buttons on the selected unit
  viewer.afterDraw.add(placeTools);
  for (const b of document.querySelectorAll('#sel-tools button')) b.addEventListener('click', () => {
    if (state.mode === 'desk') { if (b.dataset.do === 'remove') desk.remove(); else if (b.dataset.do === 'copy') desk.copy(); else desk.step(desk.selected, b.dataset.do === 'up' ? 1 : -1); return; }
    if (b.dataset.do === 'up') editor.nudge(1);
    else if (b.dataset.do === 'down') editor.nudge(-1);
    else if (b.dataset.do === 'copy') editor.duplicateSelected();
    else if (b.dataset.do === 'cable') editor.startLink(state.selectedId);
    else if (b.dataset.do === 'slide') slideShelf(state.selectedId).catch(fail);
    else if (b.dataset.do === 'remove') editor.removeSelected();
  });
}

/** The loading note under the 3D view: what is happening and how far along it is (share: 0 to 1). */
function progress(text, share) {
  const t = $('#loading-text'), b = $('#loading-bar b');
  if (t) t.textContent = text;
  if (b) { b.style.animation = 'none'; b.style.width = `${Math.round(Math.min(1, share) * 100)}%`; }
}

function fail(err) {
  console.error(err);
  $('#poster')?.remove();
  const l = $('#loading');
  l.hidden = false;
  l.classList.add('error');
  l.textContent = `The viewer couldn't start: ${err.message}`;
}

async function start() {
  const loading = $('#loading');
  document.documentElement.classList.toggle('editing', EDITING);
  if (EDITING) $('#ed-save .field span').textContent = 'On the door';
  performance.mark('hil:code');             // the code has arrived
  if (!early.viewer) throw early.error ?? new Error('This device cannot show 3D.');
  viewer = early.viewer;
  viewer.onPick = (i) => {
    if (state.mode === 'rack') {
      if (editor.link?.targets.size) { const to = state.layout?.items.find(x => x.index === i); if (to) editor.linkTo(to.id); return; }
      editor.endLink();
      if (i && typeof i === 'object') { selectCable(i.cable); return; }
      const item = state.layout?.items.find(x => x.index === i);
      state.selectedCable = null;
      select(item && item.id !== state.selectedId ? item.id : null, true);
    } else if (state.mode === 'desk') { desk.click(i?.desk ?? null); }
    else if (i >= 0) hc.select('ABCDEFGH'[i]);
  };
  hilite = highlightBox('#e90c17');
  viewer.scene.add(hilite);
  progress('Loading the catalogue…', 0.35);
  // Everything the first picture needs is asked for at once. Nothing below waits for something it does not need.
  // The texts drawn in 3D (door, labels) use the page font; if it arrives after the first picture they are drawn again.
  let fontIn = false;
  Promise.all([500, 700].map((w) => document.fonts.load(`${w} 20px ${FONT}`))).catch(() => {}).then(() => {
    fontIn = true;
    if (!loaded) return;
    viewer.cube.paint(); applyTheme(); rebuild();
  });
  scenery = buildScenery(adapter, STOCK_VIEW.position, () => viewer.invalidate());
  showDesk();
  viewer.scene.add(scenery.group);
  const ready = adapter.readyRacks().then(async (all) => { const r = all.find((x) => x.start); return { id: r.id, config: await rackSetup(adapter, r), own: isFirst(r) }; });
  // The start picture shows the app's own sample rack. With another first rack it goes as soon as that is known, and this browser skips it next time.
  ready.then(({ own }) => {
    if (!own) $('#poster')?.remove();
    try { if (own) localStorage.removeItem('hilcfg.no-start-picture'); else localStorage.setItem('hilcfg.no-start-picture', '1'); } catch {}
  }).catch(() => {});
  const [lib_, cardChannels, acad_, [anchors, compat, passthrough, stack], sample] = await Promise.all([
    Library.create(adapter),
    adapter.loadJSON('packed/hilconnect-channels.json'),
    CONFIGURATOR ? adapter.loadJSON('packed/academic.json') : null,
    Promise.all(['hil_front_row_anchors', 'compatibility', 'passthrough', 'desk-stack'].map(n => adapter.loadJSON(`packed/interfaces/${n}.json`))),
    ready,
  ]);
  lib = lib_;
  lib.boardFacts = compat;
  const channels = lib.channels = withEdits(cardChannels, lib.products);      // with the numbers an admin gave the cards
  await loadThumbs(adapter);
  performance.mark('hil:data');             // catalogue, rules and the server's answers are in
  if (CONFIGURATOR) {
    acadData = acad_;
    // the setup link goes along with the request, so the email to the visitor can open the same setup again
    quote = new QuoteForm({ getRequest: () => ({ parts: state.parts, config: currentSetup(), academic }), getLink: () => setupLink(currentSetup()),
      onPdf: savePdf, onAcademic: (on) => { if (on !== academic) setAcademic(on); } });
    partsView = new PartsView({ onQuote: () => quote.open(), onPdf: () => savePdf(quote.sent) });
    $('#parts-section').hidden = false;
  }
  hc = new HilConnectMode({ viewer, lib, adapter, channels });
  hc.cardDetails = (id) => describeCard(lib, id);
  desk = new DeskMode({ viewer, lib, adapter, anchors, compat, passthrough, stack });
  desk.onRackMode = () => setMode('rack').catch(fail);
  desk.onChange = () => { if (state.mode === 'desk') renderParts(); };
  desk.onSelect = () => { if (state.mode === 'desk') deskTools(); };
  hoverBox = highlightBox('#e90c17', 1.5); hoverBox.children[0].visible = false;
  ghostBox = highlightBox(FITS, 2.5);
  viewer.scene.add(hoverBox, ghostBox);
  editor = new RackEditor({ lib, adapter, getState: () => state, onChange, onSelect: (id) => select(id, true), onConfigure: configure, unitAt,
    onHover: (id) => {
      const li = id && id !== state.selectedId && state.mode === 'rack' ? state.layout?.items.find(i => i.id === id) : null;
      hoverBox.userData.setColor(themeColors().accent);
      hoverBox.userData.show(li ? state.items.boxes.get(li.index) : null);
      viewer.invalidate(2, false);
    },
    onGhost: (unit, units, fits) => {
      ghostBox.userData.setColor(fits ? FITS : themeColors().accent);
      ghostBox.userData.show(unit != null && state.mode === 'rack' ? unitBox(unit, units) : null);
      viewer.invalidate(2, false);
    }, onSelectCable: selectCable, onLink: (link) => (link ? showLink(link, true) : select(state.selectedId)),
    describe: (it) => describeItem(lib, state.config, state.layout?.items.find(l => l.id === it.id), it) });
  // every rack that is opened (saved, shared, sample) gets the replacement of a withdrawn product, and says so
  const load0 = editor.load.bind(editor);
  editor.load = (cfg, ...rest) => {
    const r = replaceWithdrawn(cfg), gone = lib.entries.get(r.cfg.rack)?.kind !== 'rack';
    if (gone) r.cfg = { ...r.cfg, rack: offered(lib, EMPTY.rack) };      // an added rack that an admin deleted
    const out = load0(r.cfg, ...rest);
    if (gone) editor.message('The rack of this setup is no longer offered. It now stands in another one.');
    if (r.swapped.length) editor.message(`No longer sold, replaced: ${r.swapped.join(', ')}.`);
    return out;
  };
  state.config = { ...EMPTY };
  progress('Loading models…', 0.5);
  applyTheme();
  wireControls();
  editor.load({ ...sample.config, rack: offered(lib, sample.config.rack) }, `ready:${sample.id}`);
  editor.refreshSaved();
  // the desk joins the picture when its files are in; then it also stops clicks that land on it
  scenery.ready.then(() => { applyTheme(); refreshPicks(); showCables(); }).catch((e) => console.warn('Scenery not loaded:', e.message ?? e));
  await building;
  let wantsPdf = false;
  if (isSetupHash(location.hash)) wantsPdf = await openLink();
  else if (location.hash === '#hil-connect') await setMode('hilconnect');
  else if (location.hash === '#desk') await setMode('desk');
  await building;                          // a setup from a link is built by now: nothing may be thrown away while the next step runs
  // The graphics chip must build its drawing programs for this scene before the first picture. Asked for all at once
  // and waited for here, they are built side by side and the page stays alive; left to the first draw, they are
  // built one after another while the page stands still.
  progress('Preparing the picture…', 0.97);
  // It only saves time, so it never holds the page back for long: three.js does not answer at all when a material goes missing meanwhile.
  await Promise.race([viewer.renderer.compileAsync(viewer.scene, viewer.camera).catch(() => {}), new Promise((done) => setTimeout(done, 5000))]);
  loading.hidden = true;
  viewer.release();                        // draws now, so the mark below is the moment the rack is really on screen
  const late = early.cooled();
  // the ready-made start picture (index.html) has done its job: it fades and the live 3D shows through
  const poster = $('#poster');
  if (poster) { poster.classList.add('gone'); setTimeout(() => poster.remove(), 450); }
  performance.mark('hil:first-picture', { detail: { drawn: viewer.drawn, late } });   // the speed test (tests/speed.mjs) and the 3D view test read this
  loaded = true;
  if (!wantsPdf && !EDITING && firstVisit(state.mode)) guide(state.mode);       // who came for the PDF gets the guide on the next visit
  // settled: everything of the first scene is in, the desk and the page font included (scripts/render.mjs waits for it)
  const settled = Promise.all([scenery.ready.catch(() => {}), document.fonts.ready]).then(() => building).then(() => true);
  // hits: every place where a cable in the rack runs through something, for the tests
  const hits = () => checkClearance(lib, state.layout, lib.desc(state.rack), state.cables.cables).map((x) => `${x.cable} hits ${x.what}`);
  window.hilViewer = { viewer, state, lib, editor, desk, stats: () => viewer.stats(), select, selectCable, setDoor, setSides, setMode, hc, savePdf, settled, hits };
  if (wantsPdf) settled.then(() => offerPdf(savePdf)).catch(fail);
}

start().catch(fail);
