// Start-up and wiring: shell adapter -> library -> configuration -> scene -> controls.
// The rack configuration lives in state.config; every change comes from the
// rack editor (rackeditor.js, rules in rackmodel.js) or the HIL Connect
// configurator (hilconnect.js) and rebuilds the scene.
import * as early from './early.js';      // first on purpose: see early.js
import * as THREE from 'three';
import { adapter } from './shell.js';
import { Library } from './library.js';
import { descsNeeded, layoutRack } from './layout.js';
import { buildRack, buildItems, disposeItems, highlightBox } from './assembly.js';
import { OPEN, sweep } from './rackdoors.js';
import { buildDimensions } from './dimensions.js';
import { setUnit } from './units.js';
import { racks, withHeight, offered } from './racks.js';
import { buildScenery, pcPort, deskShift } from './scenery.js';
import { planCables } from './cables.js';
import { drawCables } from './cabledraw.js';
import { STOCK_VIEW, STOCK_VIEW_WITH_DESK } from './viewer.js';
import { HilConnectMode, HC_VIEW, savedDraft } from './hilconnect.js';
import { RackEditor } from './rackeditor.js';
import { replaceItem, lowestFree, itemUnits, itemName, tooDeep } from './rackmodel.js';
import { partsList } from './parts.js';
import { PartsView } from './partsview.js';
import { describeItem, describeCard } from './details.js';
import { InfoPanel } from './infopanel.js';
import { DeskMode, DESK_VIEW } from './desk.js';
import { deskExtras } from './deskmodel.js';
import { QuoteForm } from './quote.js';
import { startGuide, firstVisit } from './tour.js';
import { FONT } from './textures.js';
import { loadThumbs } from './thumbs.js';
import { saveQuotePdf, setupLink, setupFromHash, isSetupHash } from './quotepdf.js';

// Edition: the configurator page carries <meta name="hil-edition" content="configurator">. It has the parts list
// and "Request a Quote". A page without the mark is a plain viewer.
const CONFIGURATOR = document.querySelector('meta[name="hil-edition"]')?.content === 'configurator';
// acadData: packed/academic.json. academic: is this a university setup? The quote form's market vertical decides.
let acadData = null, partsView = null, academic = false;
let quote = null;

const $ = (s) => document.querySelector(s);
const SAMPLE = 'configs/sample-rack.json';
const PLUG = 'io-cable-plug';           // the model of the IO cables' plug
const EMPTY = { format: 'hil-visualizer/configuration', version: 2, scene: 'rack', rack: 'rack-42u', testbedName: 'Typhoon HIL Testbed', items: [], connections: [], parallel: [] };

const state = { mode: 'rack', config: null, rack: null, layout: null, rackObj: null, items: null, selected: -1, selectedId: null, door: 'hidden', sides: 'hidden', dims: null, showDims: true, rackPicks: [],
  cables: null, cableDraw: null, selectedCable: null, cableGroup: [], showCables: { io: true, par: true, pc: true } };
let viewer, lib, scenery, hilite, hc, editor, info, desk;
let hoverBox, ghostBox;          // outlines in the 3D view: the unit under the pointer in the rack strip, and where a dragged block would land
const endHilites = [];          // outlines of the units at the other ends of the selected device's cables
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
  const layout = layoutRack(config, lib);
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
  const plan = planCables(lib, config, layout, pcPort(shift));
  const cableDraw = drawCables(plan.cables, plug?.drawParts([]));
  const dims = buildDimensions(layout.rack.desc, themeColors());
  rackObj.root.traverse(o => { if (o.isMesh && o.name !== 'DoorGlass' && !o.parent?.name?.includes('Glass')) o.userData.blocks = true; });
  viewer.scene.add(rackObj.root, items.group, cableDraw.group, dims.group);
  state.selectedCable = null;             // the numbers of the cables changed with the plan
  Object.assign(state, { rack: config.rack, layout, rackObj, items, cables: plan, cableDraw, dims, deskShift: shift });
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
  const marks = [desk.hilite].filter(o => o?.visible);
  try {
    viewer.setBackground(light.bg);
    scenery.setTheme(light);
    desk.setTheme(light);
    for (const o of marks) o.visible = false;
    const s = viewer.stock, top = s.snapTarget('top');
    return [{ label: 'Your desk', ...viewer.shot(s.target.clone().lerp(s.position, 0.6), s.target, 1680, 700) },   // closer than on screen
      { label: 'From above', ...viewer.shot(top.clone().addScaledVector(top.clone().set(0, 1, 0.0001).normalize(), 2.7), top, 1680, 700) }];
  } finally {
    for (const o of marks) o.visible = true;
    applyTheme();
  }
}

/** Save the setup as a PDF. `visitor`: details from the quote form, when a request was sent. */
async function savePdf(visitor = null) {
  await building;
  if (!state.parts) throw new Error('The parts list is not ready yet.');
  const desk_ = state.mode === 'desk';
  return saveQuotePdf({ title: desk_ ? '' : state.config.testbedName, kind: desk_ ? 'Desk setup' : 'Rack setup', academic,
    parts: state.parts, pictures: desk_ ? deskPictures() : rackPictures(), visitor, link: await setupLink(currentSetup()), asset: (path) => adapter.assetURL(path) });
}

/** Open the setup that the page address carries (the link printed in a PDF). */
async function openLink() {
  const cfg = await setupFromHash(location.hash);
  try {
    if (!cfg) throw new Error('unreadable');
    if (cfg.scene === 'desk') {
      if (state.mode !== 'desk') await setMode('desk');
      await desk.commit(cfg, ['Setup opened from your link.', 'ok']);
    } else {
      if (state.mode !== 'rack') await setMode('rack');
      editor.load(cfg, await editor.readyKey(cfg).catch(() => null));
    }
  } catch (e) {
    console.warn('Setup link not opened:', e);
    editor.message('This link could not be read, so nothing was changed.');
  }
  // the long link leaves the address bar; what stays is the mode, as everywhere else
  history.replaceState(null, '', location.pathname + location.search + (state.mode === 'desk' ? '#desk' : state.mode === 'hilconnect' ? '#hil-connect' : ''));
}

/** The parts list (configurator only). */
function renderParts() {
  if (!partsView) return;
  if (state.mode === 'desk') { renderDeskParts(); return; }
  if (!state.layout) return;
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
  extra.push(c.devices.length > 1
    ? { group: 'Cables and accessories', name: 'Network switch and Ethernet cables to the laptop', note: 'shown as scenery, not a catalogue item' }
    : { group: 'Cables and accessories', name: `USB cable, ${lib.product(c.devices[0])?.name ?? 'HIL'} to laptop`, note: 'not a catalogue item' });
  state.parts = partsList(lib, { rack: null, items }, { items: items.map(x => ({ id: x.id })) }, { items: desk.cableItems() }, acadData, { academic, extra });
  partsView.render(state.parts);
}

/** Info panel in desk mode: the selected item, else the selected (or bottom) device. */
function deskInfo() {
  if (!info || !desk) return;
  if (desk.selected && !desk.selected.startsWith('dev:')) {
    const d = desk.describe(desk.selected);
    if (!d) return info.empty();
    info.deskPart(d);
    return;
  }
  const i = desk.selected ? +desk.selected.slice(4) : 0, product = desk.cfg.devices[i] ?? desk.cfg.devices[0];
  const model = lib.product(product)?.model;
  try { info.item({ id: `desk-dev-${i}`, product }, { id: `desk-dev-${i}`, parts: [{ model, pos: [0, 0, 0], hide: [] }] }); }
  catch { info.empty(); }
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
  if (state.mode === 'hilconnect') hcPanel(hc.draft, hc.selected);
}

/** HIL Connect mode: the selected card's details. */
function hcPanel(draft, slot) {
  if (!draft) return;
  info?.hilConnect(draft.slots, slot, `HIL Connect, ${hc.title()}`);
  // with the info panel showing, the card's details are there already
  $('#hc-details').replaceChildren(...[describeCard(lib, draft.slots[slot], infoShown())].filter(Boolean));
}

/** Is the info panel on and wide enough to show (desktop)? Then the right panel does not repeat the details. */
const WIDE = matchMedia('(min-width:1100px)'), NARROW = matchMedia('(max-width:760px)');
function infoShown() { return $('#app').classList.contains('info-on') && WIDE.matches; }

/** Redraw what depends on whether the info panel shows. */
function refreshPanels() {
  if (!editor) return;
  if (state.mode === 'rack') select(state.selectedId);
  else if (state.mode === 'hilconnect') hcPanel(hc.draft, hc.selected);
  else deskInfo();
}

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

/** The front and the back door: 'closed', 'open' or 'hidden'. They move together. */
function setDoor(mode) { state.door = mode; placeDoors(); }

/** The side panels: the same three. Open ones need the place where the desk stands, so it moves, and its network cable with it. */
function setSides(mode) {
  state.sides = mode;
  placeDoors();
  const r = state.rackObj;
  if (r && deskShift(state.layout.rack.desc, mode === 'open' ? r.sides[0]?.reach : 0) !== state.deskShift) rebuild();
}

/** 'mm' or 'in': the dimensions in the 3D view and the sizes in the info panel. */
function setUnits(unit) {
  setUnit(unit);
  for (const b of document.querySelectorAll('#units button')) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));
  if (state.dims) {
    state.dims.dispose();
    state.dims = buildDimensions(state.layout.rack.desc, themeColors());
    viewer.scene.add(state.dims.group);
    placeDoors();
  }
  if (state.selectedId != null) select(state.selectedId);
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
    $('#sides-row').hidden = !r.sides.length;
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

/** Cable switches: per type, and network cables to the PC only while the desk is shown. */
function showCables() {
  const d = state.cableDraw;
  if (!d) return;
  d.setVisible(state.showCables);
  if (state.showCables.pc && !$('#show-desk').checked) {
    d.meshes.forEach((m, i) => { if (state.cables.cables[i].type === 'pc' && state.cables.cables[i].to === null) m.visible = false; });
  }
  viewer.invalidate();
}

function clearEnds() { for (const h of endHilites.splice(0)) { h.removeFromParent(); h.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); } }

/** Outline these units: the ones at the other ends of the selected cables, or (green) the ones a new cable can go to. */
function showEnds(ids, fits = false) {
  clearEnds();
  const accent = fits ? FITS : themeColors().accent;
  for (const id of ids) {
    const li = state.layout.items.find(i => i.id === id);
    const box = li && state.items.boxes.get(li.index);
    if (!box) continue;
    const h = highlightBox(accent, fits ? 3 : 1.5);
    h.children[0].material.opacity = fits ? 0.22 : 0.05;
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
  showEnds(link.targets, true);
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
 * 3D picture, so after every picture they are moved to where the unit is drawn: just right of it.
 */
const toolSpot = new THREE.Vector3();
function placeTools() {
  const tools = $('#sel-tools');
  const box = loaded && state.mode === 'rack' && state.selected >= 0 && !editor.link ? state.items?.boxes.get(state.selected) : null;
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
 * Select by item id (null: nothing). Its cables light up, and the units at their other ends.
 * `focus`: the visitor picked it just now, so the camera glides to it.
 */
function select(id, focus = false) {
  state.selectedId = id ?? null;
  if (id != null) state.selectedCable = null;
  const item = state.layout?.items.find(i => i.id === id);
  state.selected = item ? item.index : -1;
  const inRack = state.mode === 'rack';
  hilite.userData.show(item && inRack ? state.items.boxes.get(item.index) : null);
  state.items?.dim(item && inRack ? item.index : null);     // the other units step back
  if (focus && item && inRack) viewer.focus(state.items.boxes.get(item.index));
  const cables = state.cables?.cables ?? [];
  const mine = new Set(), ends = new Set();
  if (item) cables.forEach((c, i) => { if (c.ends.includes(id)) { mine.add(i); c.ends.forEach(e => e && e !== id && ends.add(e)); } });
  if (state.selectedCable != null) for (const i of state.cableGroup) { mine.add(i); cables[i].ends.forEach(e => e && ends.add(e)); }
  state.cableDraw?.highlight(mine, themeColors().accent);
  if (inRack) showEnds(ends); else clearEnds();
  if (inRack && editor.link) showLink(editor.link);
  viewer.invalidate();
  editor.render();
  if (inRack && info) {
    if (item) info.item(state.config.items.find(i => i.id === id), item);
    else info.empty(state.selectedCable != null ? 'A cable is selected. Select a unit to see its pictures and key specifications.' : undefined);
  }
}

/** Show or hide the info panel (desktop only), remembered per viewer. */
function setInfo(on) {
  $('#app').classList.toggle('info-on', on);
  $('#info-panel').hidden = !on;
  refreshPanels();
}

/**
 * Select a cable: it lights up, both ends are outlined, the panel says what it connects. `group`: the cables that light up
 * with it. By default the two ribbons of an IO row do so together, as they are bought together.
 */
function selectCable(i, group = null) {
  const all = state.cables.cables, set = all[i].set;
  state.selectedId = null;
  state.cableGroup = group ?? (set ? all.flatMap((c, j) => (c.set === set ? [j] : [])) : [i]);
  state.selectedCable = state.selectedCable === i ? null : i;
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
    label: it.saved ?? null, changed: Boolean(it.slots && !it.saved && it.label !== 'empty') };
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
  $('#view-btn').hidden = mode !== 'rack';
  state.mode = mode;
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
    deskInfo();
    hash('#desk');
  } else {
    hilite.visible = false;
    await hc.open(draft ?? hc.draft ?? hc.presetDraft('universal'), rackItem);
    viewer.pickables = hc.picks ?? [];
    viewer.setStock(HC_VIEW);
    if (!rackItem) hash('#hil-connect');
  }
  viewer.invalidate();
  if (loaded && firstVisit(mode)) guide(mode);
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
  $('#show-dims').addEventListener('change', e => { state.showDims = e.target.checked; placeDoors(); });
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
    editor.commit(replaceItem(state.config, id, draftFields(draft)));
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
  hc.onBack = () => { const id = hc.rackItem?.id ?? null; setMode('rack').then(() => select(id)).catch(fail); };
  addEventListener('hashchange', () => {
    if (isSetupHash(location.hash)) { openLink().catch(fail); return; }
    const want = location.hash === '#hil-connect' ? 'hilconnect' : location.hash === '#desk' ? 'desk' : 'rack';
    if (want !== state.mode) setMode(want).catch(fail);
  });
  $('#show-desk').addEventListener('change', () => {
    showDesk();
    if (state.mode === 'rack') viewer.stock = rackView();     // the camera stays; the next click on the view cube frames the desk too
    showCables();
  });
  for (const [id, type] of [['#show-io', 'io'], ['#show-par', 'par'], ['#show-pc', 'pc']]) {
    $(id).addEventListener('change', e => { state.showCables[type] = e.target.checked; showCables(); });
  }
  // the buttons on the selected unit
  viewer.afterDraw.add(placeTools);
  for (const b of document.querySelectorAll('#sel-tools button')) b.addEventListener('click', () => {
    if (b.dataset.do === 'up') editor.nudge(1);
    else if (b.dataset.do === 'down') editor.nudge(-1);
    else if (b.dataset.do === 'copy') editor.duplicateSelected();
    else if (b.dataset.do === 'cable') editor.startLink(state.selectedId);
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
    } else if (state.mode === 'desk') { if (i?.desk) desk.click(i.desk); else desk.select(null); }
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
  const [lib_, channels, acad_, specs, [anchors, compat, passthrough, stack], sample] = await Promise.all([
    Library.create(adapter),
    adapter.loadJSON('packed/hilconnect-channels.json'),
    CONFIGURATOR ? adapter.loadJSON('packed/academic.json') : null,
    adapter.loadJSON('packed/specs.json'),
    Promise.all(['hil_front_row_anchors', 'compatibility', 'passthrough', 'desk-stack'].map(n => adapter.loadJSON(`packed/interfaces/${n}.json`))),
    adapter.loadJSON(SAMPLE),
  ]);
  lib = lib_;
  lib.boardFacts = compat;
  for (const [id, src] of lib_.copies) if (channels.cards[src]) channels.cards[id] = channels.cards[src];   // a card an admin added uses the channels of the one it copies
  lib.channels = channels;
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
  info = new InfoPanel({ lib, specs, getItem: (id) => state.config.items.find(i => i.id === id) });
  WIDE.addEventListener('change', refreshPanels);
  setInfo(false);   // the left info panel has no switch on the page; a selected unit's details show in the right panel
  info.empty();
  $('#info-close').addEventListener('click', () => setInfo(false));
  hc = new HilConnectMode({ viewer, lib, adapter, channels });
  hc.onRender = hcPanel;
  desk = new DeskMode({ viewer, lib, adapter, anchors, compat, passthrough, stack });
  desk.onRackMode = () => setMode('rack').catch(fail);
  desk.onChange = () => { if (state.mode === 'desk') { renderParts(); deskInfo(); } };
  desk.onSelect = () => { if (state.mode === 'desk') deskInfo(); };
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
    describe: (it) => describeItem(lib, state.config, state.layout?.items.find(l => l.id === it.id), it, infoShown()) });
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
  editor.load({ ...sample, rack: offered(lib, sample.rack) }, 'ready:sample-rack');
  editor.refreshSaved();
  // the desk joins the picture when its files are in; then it also stops clicks that land on it
  scenery.ready.then(() => { applyTheme(); refreshPicks(); showCables(); }).catch((e) => console.warn('Scenery not loaded:', e.message ?? e));
  await building;
  if (isSetupHash(location.hash)) await openLink();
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
  viewer.frame();                          // draw now, so the mark below is the moment the rack is really on screen
  // the ready-made start picture (index.html) has done its job: it fades and the live 3D shows through
  const poster = $('#poster');
  if (poster) { poster.classList.add('gone'); setTimeout(() => poster.remove(), 450); }
  performance.mark('hil:first-picture');   // the speed test (tests/speed.mjs) reads this
  viewer.invalidate();
  loaded = true;
  if (firstVisit(state.mode)) guide(state.mode);
  // settled: everything of the first scene is in, the desk and the page font included (scripts/render.mjs waits for it)
  const settled = Promise.all([scenery.ready.catch(() => {}), document.fonts.ready]).then(() => building).then(() => true);
  window.hilViewer = { viewer, state, lib, editor, desk, stats: () => viewer.stats(), select, selectCable, setDoor, setSides, setMode, hc, savePdf, settled };
}

start().catch(fail);
