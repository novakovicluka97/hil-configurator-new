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
import { buildScenery, PC_PORT_MM } from './scenery.js';
import { planCables } from './cables.js';
import { drawCables } from './cabledraw.js';
import { STOCK_VIEW } from './viewer.js';
import { HilConnectMode, HC_VIEW, savedDraft } from './hilconnect.js';
import { RackEditor } from './rackeditor.js';
import { replaceItem, addItem, lowestFree, itemUnits } from './rackmodel.js';
import { partsList, hilConnectPrice, money, tiersFor, TIERS } from './pricing.js';
import { PriceView } from './priceview.js';
import { describeItem, describeCard } from './details.js';
import { InfoPanel } from './infopanel.js';
import { DeskMode, DESK_VIEW } from './desk.js';
import { deskExtras } from './deskmodel.js';
import { session, site } from './session.js';
import { QuoteForm } from './quote.js';
import { startGuide, firstVisit } from './tour.js';
import { loadThumbs } from './thumbs.js';
import { saveQuotePdf, setupLink, setupFromHash, isSetupHash } from './quotepdf.js';

// Edition: the configurator page carries <meta name="hil-edition" content="configurator"> and is the
// only one published with list prices (priced/prices.json). The viewer never loads them.
const CONFIGURATOR = document.querySelector('meta[name="hil-edition"]')?.content === 'configurator';
const CUR_KEY = 'hil-visualizer.currency', ACAD_KEY = 'hil-visualizer.academic';
let prices = null, priceView = null, currency = 'EUR', academic = false;
// Website: everyone gets the price list's shape (parts list, "on request" lines). Numbers show only
// where the server allows them. On this page nobody is signed in, so there are none (version 1).
const SHOW = session.seesPrices;
const pricing = () => (prices && SHOW ? { prices, currency, academic } : null);
let quote = null;

const $ = (s) => document.querySelector(s);
const SAMPLE = 'configs/sample-rack.json';
const DOOR_OPEN = 100 * Math.PI / 180;
const EMPTY = { format: 'hil-visualizer/configuration', version: 2, scene: 'rack', rack: 'rack-42u', testbedName: 'Typhoon HIL Testbed', items: [], connections: [], parallel: [] };

const state = { mode: 'rack', config: null, rack: null, layout: null, rackObj: null, items: null, selected: -1, selectedId: null, door: 'closed', rackPicks: [],
  cables: null, cableDraw: null, selectedCable: null, showCables: { io: true, par: true, pc: true } };
let viewer, lib, scenery, hilite, hc, editor, info, desk;
let hoverBox, ghostBox;          // outlines in the 3D view: the unit under the pointer in the rack strip, and where a dragged block would land
const endHilites = [];          // outlines of the units at the other ends of the selected device's cables

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { bg: v('--scene-bg'), floor: v('--floor'), label: v('--label'), accent: v('--accent'), accentInk: v('--accent-ink'),
    panel: v('--panel'), fg: v('--fg'), line: v('--line'), chip: v('--chip') };
}

function applyTheme() {
  const t = themeColors();
  viewer.setBackground(t.bg);
  scenery?.setTheme(t);
  hilite?.userData.setColor(t.accent);
  hc?.setTheme(t);
  desk?.setTheme(t);
  viewer.invalidate();
  viewer.cube.setColors({ face: t.chip, ink: t.fg, edge: t.line, hot: t.accent, hotInk: t.accentInk });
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
  const [rackObj, items] = await Promise.all([
    buildRack(layout, lib, viewer.renderer, config.testbedName ?? ''),
    buildItems(layout, lib, viewer.renderer),
  ]);
  if (state.rackObj) {
    state.rackObj.doorText?.geometry.dispose(); state.rackObj.doorText?.material.map.dispose();
    state.rackObj.root.removeFromParent();
  }
  disposeItems(state.items);
  state.cableDraw?.dispose();
  const plan = planCables(lib, config, layout, PC_PORT_MM);
  const cableDraw = drawCables(plan.cables);
  rackObj.root.traverse(o => { if (o.isMesh && o.name !== 'DoorGlass' && !o.parent?.name?.includes('Glass')) o.userData.blocks = true; });
  viewer.scene.add(rackObj.root, items.group, cableDraw.group);
  if (state.selectedCable != null && state.selectedCable >= plan.cables.length) state.selectedCable = null;
  Object.assign(state, { rack: config.rack, layout, rackObj, items, cables: plan, cableDraw });
  showCables();
  const inRack = state.mode === 'rack';
  rackObj.root.visible = items.group.visible = cableDraw.group.visible = inRack;
  refreshPicks();
  setDoor(state.door);
  select(state.selectedId);
  renderPrices();
  viewer.invalidate();
  // switch port rule: say it where the user is looking, unless a message is already showing
  if (plan.network?.message && $('#ed-msg').hidden) editor.message(plan.network.message, 'warn');
}

/** What a click in rack mode can hit: units, cables, and the things that stand in the way (rack, desk). */
function refreshPicks() {
  if (!state.items) return;
  const blockers = [];
  state.rackObj.root.traverse(o => { if (o.userData.blocks && o !== state.rackObj.doorText) blockers.push(o); });
  scenery.desk.traverse(o => { if (o.isMesh) { o.userData.blocks = true; blockers.push(o); } });
  state.rackPicks = [...state.items.pickables, ...state.cableDraw.meshes, ...blockers];
  if (state.mode === 'rack') viewer.pickables = state.rackPicks;
  viewer.invalidate();
}

/** The setup as the quote request and the PDF's link carry it. */
const currentSetup = () => (state.mode === 'desk' ? { scene: 'desk', ...desk.cfg } : state.config);

/**
 * Two pictures of the setup for the PDF: light background whatever the page's theme, nothing selected.
 * Rack: front and back. Desk: the usual view and from above (its back is only the pegboard).
 */
function pictures() {
  const light = { ...themeColors(), bg: '#ffffff', floor: '#eceef1', label: '#3d454f' };
  const marks = [hilite, ...endHilites, desk?.hilite].filter(o => o?.visible);
  try {
    viewer.setBackground(light.bg);
    scenery.setTheme(light);
    if (state.mode === 'desk') desk.setTheme(light);
    for (const o of marks) o.visible = false;
    const s = viewer.stock;
    const from = (view, dir) => { const t = s.snapTarget(view); return viewer.shot(t.clone().addScaledVector(t.clone().set(...dir).normalize(), s.snapDist(view) * 0.92), t); };   // a little closer than on screen
    if (state.mode === 'desk') {
      const top = s.snapTarget('top');
      return [{ label: 'Your desk', ...viewer.shot(s.target.clone().lerp(s.position, 0.6), s.target, 1680, 700) },   // closer than on screen
        { label: 'From above', ...viewer.shot(top.clone().addScaledVector(top.clone().set(0, 1, 0.0001).normalize(), 2.7), top, 1680, 700) }];
    }
    return [{ label: 'Front', ...from('front', [0.14, 0.1, 1]) }, { label: 'Back', ...from('back', [-0.14, 0.1, -1]) }];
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
    parts: state.parts, pictures: pictures(), visitor, link: await setupLink(currentSetup()) });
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
      const problems = editor.load(cfg);
      if (!problems.length) editor.message('Setup opened from your link.');
    }
  } catch (e) {
    console.warn('Setup link not opened:', e);
    editor.message('This link could not be read, so nothing was changed.', 'warn');
  }
  // the long link leaves the address bar; what stays is the mode, as everywhere else
  history.replaceState(null, '', location.pathname + location.search + (state.mode === 'desk' ? '#desk' : state.mode === 'hilconnect' ? '#hil-connect' : ''));
}

/** Running total and parts list (configurator only). */
function renderPrices() {
  if (!prices) return;
  if (state.mode === 'desk') { renderDeskPrices(); return; }
  if (!state.layout) return;
  state.parts = partsList(lib, state.config, state.layout, state.cables, prices, currency, { academic });
  priceView.render(state.parts);
}

/** Desk mode: the desk's HIL device, the boards and controllers on it, and its cables. */
function renderDeskPrices() {
  if (!prices || !desk) return;
  const c = desk.cfg, n = desk.cableCount;
  const items = c.devices.map((product, i) => ({ id: `desk-dev-${i}`, product, hilcore: c.hilcore }));
  const extra = deskExtras(desk.data, c);
  if (n.subd) extra.push({ group: 'Cables and accessories', unlisted: true, name: 'Sub-D cables, interface board to dSPACE unit', qty: n.subd, note: 'not in the price list' });
  if (n.bnc) extra.push({ group: 'Cables and accessories', unlisted: true, name: 'BNC cables, interface board to dSPACE unit', qty: n.bnc, note: 'not in the price list' });
  extra.push(c.devices.length > 1
    ? { group: 'Cables and accessories', unlisted: true, name: 'Network switch and Ethernet cables to the laptop', note: 'shown as scenery, not in the price list' }
    : { group: 'Cables and accessories', unlisted: true, name: `USB cable, ${lib.product(c.devices[0])?.name ?? 'HIL'} to laptop`, note: 'not in the price list' });
  state.parts = partsList(lib, { rack: null, items }, { items: items.map(x => ({ id: x.id })) }, { items: desk.cableItems() }, prices, currency, { academic, extra });
  priceView.render(state.parts);
  const tier = $('#desk-tier');
  tier.replaceChildren(...[tierControl({ product: c.devices[0], hilcore: c.hilcore }, (t) => desk.commit({ ...desk.cfg, hilcore: t === 'base' ? undefined : t }))].filter(Boolean));
}

/** Info panel in desk mode: the selected item, else the selected (or bottom) device. */
function deskInfo() {
  if (!info || !desk) return;
  if (desk.selected && !desk.selected.startsWith('dev:')) {
    const d = desk.describe(desk.selected);
    if (!d) return info.empty();
    let price = null;
    if (prices && SHOW && state.parts) for (const g of state.parts.groups) for (const l of g.lines) if (l.key === d.id)
      price = l.unlisted ? 'Not in the price list' : l.unit == null ? 'On request' : `${money(l.unit, currency)}${l.note ? ` (${l.note})` : ''}`;
    info.deskPart(d, price);
    return;
  }
  const i = desk.selected ? +desk.selected.slice(4) : 0, product = desk.cfg.devices[i] ?? desk.cfg.devices[0];
  const model = lib.product(product)?.model;
  try { info.item({ id: `desk-dev-${i}`, product, hilcore: desk.cfg.hilcore }, { id: `desk-dev-${i}`, parts: [{ model, pos: [0, 0, 0], hide: [] }] }); }
  catch { info.empty(); }
}

/**
 * Products no longer sold (units.json withdrawn, from catalog/withdrawn.json) -> their replacements,
 * in a rack configuration. -> {cfg, swapped: ['HIL506 -> HIL506+', ...]}
 */
function replaceWithdrawn(cfg) {
  const W = lib.units.withdrawn ?? {}, swapped = new Set();
  const swap = (id) => { const w = W[id]; if (!w) return id; swapped.add(`${w.name} → ${w.replacement_name}`); return w.replaced_by; };
  const items = (cfg?.items ?? []).map(it => ({ ...it, product: swap(it.product), ...(it.carries ? { carries: swap(it.carries) } : {}) }));
  return { cfg: cfg ? { ...cfg, items } : cfg, swapped: [...swapped] };
}

/** Academic or commercial pricing (configurator), remembered per viewer. */
function setAcademic(on) {
  academic = on;
  try { localStorage.setItem(ACAD_KEY, on ? '1' : '0'); } catch {}
  renderPrices();
  select(state.selectedId);
  if (state.mode === 'hilconnect') hcPanel(hc.draft, hc.selected);
}

/** Commercial pricing: HILCore tier of the selected HIL device (Base included, Pro / Max on request). */
function tierControl(it, set = null) {
  if (!prices || academic) return null;
  const dev = it.carries ?? it.product;
  if (lib.product(dev)?.kind !== 'hil-device') return null;
  const allowed = tiersFor(lib, dev, prices), cur = it.hilcore ?? 'base';
  const box = document.createElement('div'); box.className = 'tier-pick field';
  const lbl = document.createElement('span'); lbl.textContent = 'HILCore (commercial)';
  const seg = document.createElement('div'); seg.className = 'seg'; seg.setAttribute('role', 'group');
  for (const t of ['base', 'pro', 'max']) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = TIERS[t].replace('HILCore ', '');
    b.setAttribute('aria-pressed', String(t === cur));
    b.disabled = !allowed.includes(t);
    if (b.disabled) b.title = `${TIERS[t]} is not offered for ${lib.product(dev).name}`;
    b.addEventListener('click', () => {
      if (set) { set(t); return; }
      const cfg = JSON.parse(JSON.stringify(state.config)), x = cfg.items.find(i => i.id === it.id);
      if (t === 'base') delete x.hilcore; else x.hilcore = t;
      editor.commit({ cfg }, t === 'base' ? 'HILCore Base: included in the device price.' : `${TIERS[t]}: on request, needs consultation with sales.`);
    });
    seg.append(b);
  }
  const hint = document.createElement('span'); hint.className = 'hint';
  hint.textContent = cur === 'base' ? 'Base is included in the device price; Pro and Max need consultation with sales.' : `${TIERS[cur]} is on request.`;
  box.append(lbl, seg, hint);
  return box;
}

function setCurrency(c) {
  currency = c;
  try { localStorage.setItem(CUR_KEY, c); } catch {}
  renderPrices();
  editor.render();
  if (state.mode === 'hilconnect') hcPanel(hc.draft, hc.selected);
}

/** HIL Connect mode: the selected card's details and the draft's price. */
function hcPanel(draft, slot) {
  if (!draft) return;
  let text = null;
  if (prices && SHOW) {
    const hp = hilConnectPrice(lib, draft.slots, prices, currency);
    text = hp.unit != null ? `${money(hp.unit, currency)} · ${hp.name}`
      : `from ${money(hp.from, currency)}, plus ${hp.open} card${hp.open > 1 ? 's' : ''} on request`;
  }
  info?.hilConnect(draft.slots, slot, `HIL Connect, ${hc.title()}`, text);
  // with the info panel showing, the right panel keeps only the card's price (no duplicate key data)
  $('#hc-details').replaceChildren(...[describeCard(lib, draft.slots[slot], pricing(), infoShown())].filter(Boolean));
  const pe = $('#hc-price');
  pe.hidden = !(prices && SHOW);
  if (text) pe.textContent = text;
}

/** Is the info panel on and wide enough to show (desktop)? Then the right panel shows prices only. */
const WIDE = matchMedia('(min-width:1100px)');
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

function setDoor(mode) {
  state.door = mode;
  const d = state.rackObj?.door;
  if (d) { d.visible = mode !== 'hidden'; d.rotation.y = mode === 'open' ? DOOR_OPEN : 0; }
  for (const b of document.querySelectorAll('#door button')) b.setAttribute('aria-pressed', String(b.dataset.door === mode));
  viewer.invalidate();
}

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

/** Outline the other units at the ends of `cables`. */
function showEnds(ids) {
  clearEnds();
  const accent = themeColors().accent;
  for (const id of ids) {
    const li = state.layout.items.find(i => i.id === id);
    const box = li && state.items.boxes.get(li.index);
    if (!box) continue;
    const h = highlightBox(accent, 1.5);
    h.children[0].material.opacity = 0.05;
    h.userData.show(box);
    viewer.scene.add(h);
    endHilites.push(h);
  }
}

/**
 * The small buttons that sit on the selected unit (up, down, copy, remove). They are part of the page, not of the
 * 3D picture, so after every picture they are moved to where the unit is drawn: just right of it.
 */
const toolSpot = new THREE.Vector3();
function placeTools() {
  const tools = $('#sel-tools');
  const box = loaded && state.mode === 'rack' && state.selected >= 0 ? state.items?.boxes.get(state.selected) : null;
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
  if (state.selectedCable != null) { mine.add(state.selectedCable); cables[state.selectedCable].ends.forEach(e => e && ends.add(e)); }
  state.cableDraw?.highlight(mine, themeColors().accent);
  if (inRack) showEnds(ends); else clearEnds();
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

/** Select a cable: it lights up, both ends are outlined, the panel says what it connects. */
function selectCable(i) {
  state.selectedId = null;
  state.selectedCable = state.selectedCable === i ? null : i;
  select(null);
}

function renderPanel() {
  for (const b of document.querySelectorAll('#rack-size button')) b.setAttribute('aria-pressed', String(b.dataset.rack === state.config.rack));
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

/** The price box and parts list live in the rack panel; desk mode borrows them. */
const priceHome = {};
function movePrices(toDesk) {
  for (const [id, slot] of [['#price-box', '#desk-price-slot'], ['#parts-section', '#desk-parts-slot']]) {
    const e = $(id);
    if (!priceHome[id]) { priceHome[id] = document.createComment(id); e.before(priceHome[id]); }
    (toDesk ? $(slot) : priceHome[id].parentNode).insertBefore(e, toDesk ? null : priceHome[id].nextSibling);
  }
}

/** Switch mode: rack, desk or hilconnect. Each keeps its own configuration.
 *  HIL Connect mode opens with `draft` (else the last one, else Universal). */
async function setMode(mode, draft = null, rackItem = null) {
  const was = state.mode;
  state.mode = mode;
  for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const inRack = mode === 'rack';
  state.rackObj.root.visible = state.items.group.visible = inRack;
  if (state.cableDraw) state.cableDraw.group.visible = inRack;
  if (!inRack) clearEnds();
  scenery.desk.visible = inRack && $('#show-desk').checked;
  scenery.figure.visible = inRack && $('#show-figure').checked;
  scenery.rackShadow.visible = inRack;
  $('#rack-panel').hidden = !inRack;
  if (was === 'hilconnect' && mode !== 'hilconnect') hc.close();
  if (was === 'desk' && mode !== 'desk') { desk.close(); movePrices(false); }
  const hash = (h) => { try { history.replaceState(null, '', h || location.pathname + location.search); } catch {} };
  if (inRack) {
    viewer.pickables = state.rackPicks;
    viewer.setStock(STOCK_VIEW);
    select(state.selectedId);
    renderPrices();
    if (location.hash) hash('');
  } else if (mode === 'desk') {
    hilite.visible = false;
    movePrices(true);
    await desk.open();
    viewer.pickables = desk.picks;
    viewer.setStock(DESK_VIEW);
    renderPrices();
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

function wireControls() {
  for (const b of document.querySelectorAll('#rack-size button')) b.addEventListener('click', () => {
    if (b.dataset.rack !== state.config.rack) editor.commit({ cfg: { ...state.config, rack: b.dataset.rack } });
  });
  for (const b of document.querySelectorAll('#door button')) b.addEventListener('click', () => setDoor(b.dataset.door));
  for (const b of document.querySelectorAll('#views button')) b.addEventListener('click', () => viewer.snap(b.dataset.view));
  $('#guide').addEventListener('click', () => guide(state.mode));
  for (const b of document.querySelectorAll('#mode button')) b.addEventListener('click', () => {
    if (b.dataset.mode !== state.mode) setMode(b.dataset.mode).catch(fail);
  });
  // empty the rack: asks first (no browser dialogs in an artifact, so the page asks); undo still brings it back
  const confirmBox = $('#ed-confirm');
  $('#ed-new').addEventListener('click', () => {
    const n = state.config.items.length;
    if (!n) { editor.message('The rack is already empty.'); return; }
    $('#ed-confirm-text').textContent = `Remove all ${n} unit${n > 1 ? 's' : ''}, their connections and cables from the rack?`;
    confirmBox.hidden = false;
    $('#ed-confirm-no').focus();
  });
  $('#ed-confirm-no').addEventListener('click', () => { confirmBox.hidden = true; });
  $('#ed-confirm-yes').addEventListener('click', () => {
    confirmBox.hidden = true;
    const n = state.config.items.length;
    editor.commit({ cfg: { ...EMPTY, rack: state.config.rack, testbedName: state.config.testbedName, cables: state.config.cables } },
      `Rack emptied (${n} unit${n > 1 ? 's' : ''} removed). Undo brings them back.`);
    select(null);
  });
  $('#ed-custom-hc').addEventListener('click', () => setMode('hilconnect', hc.presetDraft('empty')).catch(fail));
  for (const b of document.querySelectorAll('#ed-examples button')) {
    b.addEventListener('click', async () => {
      editor.load(await adapter.loadJSON(`configs/example-${b.dataset.example}.json`));
      editor.message(`${b.textContent} example loaded: cabled${prices && SHOW ? ' and priced' : ''}.`);
    });
  }
  $('#ed-sample').addEventListener('click', async () => editor.load(await adapter.loadJSON(SAMPLE)));
  $('#ed-open').addEventListener('change', async (e) => {
    const name = e.target.value;
    e.target.value = '';
    if (!name) return;
    const r = await adapter.loadRack(name);
    if (r) { editor.load(r); $('#ed-name').value = r.name; } else editor.message(`The rack “${name}” no longer exists.`, 'warn');
  });
  hc.onUseInRack = async (draft) => {
    const id = hc.rackItem.id;
    await setMode('rack');
    editor.commit(replaceItem(state.config, id, draftFields(draft)), 'HIL Connect updated.');
    select(id);
  };
  // HIL Connect mode on its own: add the HIL Connect to the rack as a new unit, in the lowest free space
  hc.onAddToRack = async (draft) => {
    await setMode('rack');
    const cand = { product: 'hil-connect-chassis', ...draftFields(draft) };
    const unit = lowestFree(lib, state.config, cand);
    if (unit == null) { editor.message(`There is no free space of ${itemUnits(lib, cand)}U in this rack for the HIL Connect. Make room, or choose a taller rack.`, 'warn'); return; }
    const r = addItem(lib, state.config, { ...cand, unit });
    if (editor.commit(r, `HIL Connect, ${draft.title} added at U${unit}–U${unit + 5}.`)) select(r.id);
  };
  hc.onSaved = () => editor.refreshSaved();
  hc.onBack = () => { const id = hc.rackItem?.id ?? null; setMode('rack').then(() => select(id)).catch(fail); };
  addEventListener('hashchange', () => {
    if (isSetupHash(location.hash)) { openLink().catch(fail); return; }
    const want = location.hash === '#hil-connect' ? 'hilconnect' : location.hash === '#desk' ? 'desk' : 'rack';
    if (want !== state.mode) setMode(want).catch(fail);
  });
  $('#show-figure').addEventListener('change', e => { scenery.figure.visible = e.target.checked && state.mode === 'rack'; viewer.invalidate(); });
  $('#show-desk').addEventListener('change', e => { scenery.desk.visible = e.target.checked && state.mode === 'rack'; showCables(); });
  for (const [id, type] of [['#show-io', 'io'], ['#show-par', 'par'], ['#show-pc', 'pc']]) {
    $(id).addEventListener('change', e => { state.showCables[type] = e.target.checked; showCables(); });
  }
  // the buttons on the selected unit
  viewer.afterDraw.add(placeTools);
  for (const b of document.querySelectorAll('#sel-tools button')) b.addEventListener('click', () => {
    if (b.dataset.do === 'up') editor.nudge(1);
    else if (b.dataset.do === 'down') editor.nudge(-1);
    else if (b.dataset.do === 'copy') editor.duplicateSelected();
    else if (b.dataset.do === 'remove') editor.removeSelected();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  setInterval(() => {
    const s = viewer.stats();
    // the view draws only when something changes: while it rests there is no frame rate to show
    const text = s.resting ? `${s.pieces} pieces drawn · resting` : `${s.pieces} pieces drawn · ${s.frameMs.toFixed(1)} ms/frame (${s.fps.toFixed(0)} fps) · ${s.cpuMs.toFixed(1)} ms CPU`;
    if ($('#stats').textContent !== text) $('#stats').textContent = text;
  }, 1000);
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
  performance.mark('hil:code');             // the code has arrived and the server has said what the site offers
  if (!early.viewer) throw early.error ?? new Error('This device cannot show 3D.');
  viewer = early.viewer;
  viewer.onPick = (i) => {
    if (state.mode === 'rack') {
      if (i && typeof i === 'object') { selectCable(i.cable); return; }
      const item = state.layout?.items.find(x => x.index === i);
      state.selectedCable = null;
      select(item && item.id !== state.selectedId ? item.id : null, true);
    } else if (state.mode === 'desk') { if (i?.desk) desk.click(i.desk); else desk.select(null); }
    else if (i >= 0) hc.select('ABCDEFGH'[i]);
  };
  hilite = highlightBox('#c4161c');
  viewer.scene.add(hilite);
  progress('Loading the catalogue…', 0.35);
  // Everything the first picture needs is asked for at once. Nothing below waits for something it does not need.
  // The texts drawn in 3D (door, labels) use the page font; if it arrives after the first picture they are drawn again.
  let fontIn = false;
  document.fonts.load('700 20px Barlow').catch(() => {}).then(() => {
    fontIn = true;
    if (!loaded) return;
    viewer.cube.paint(); applyTheme(); rebuild();
  });
  scenery = buildScenery(adapter, viewer.renderer, STOCK_VIEW.position, () => viewer.invalidate());
  viewer.scene.add(scenery.group);
  const [lib_, channels, prices_, specs, [anchors, compat, passthrough, stack], sample] = await Promise.all([
    Library.create(adapter),
    adapter.loadJSON('packed/hilconnect-channels.json'),
    CONFIGURATOR ? adapter.loadPrices() : null,
    adapter.loadJSON('packed/specs.json'),
    Promise.all(['hil_front_row_anchors', 'compatibility', 'passthrough', 'desk-stack'].map(n => adapter.loadJSON(`packed/interfaces/${n}.json`))),
    adapter.loadJSON(SAMPLE),
  ]);
  lib = lib_;
  lib.channels = channels;
  await loadThumbs(adapter);
  performance.mark('hil:data');             // catalogue, rules and the server's answers are in
  if (CONFIGURATOR) {
    prices = prices_;
    try { const c = localStorage.getItem(CUR_KEY); if (prices.currencies.includes(c)) currency = c; } catch {}
    quote = new QuoteForm({ getRequest: () => ({ parts: state.parts, config: currentSetup(), academic, currency }), onPdf: savePdf, onAcademic: (on) => { if (on !== academic) setAcademic(on); } });
    priceView = new PriceView({ onCurrency: setCurrency, onAcademic: setAcademic, showPrices: SHOW, sitePrices: site.prices === true, saveFile: adapter.saveFile, onQuote: () => quote.open(), onPdf: () => savePdf(quote.sent) });
    // first visit: the page's default (academic for this version); afterwards the viewer's own choice
    academic = document.querySelector('meta[name="hil-pricing-default"]')?.content === 'academic';
    // no prices on the site: the box with the total stays away, and "academic" comes from the quote form's vertical
    if (site.prices === true) { try { const a = localStorage.getItem(ACAD_KEY); if (a != null) academic = a === '1'; } catch {} }
    else academic = false;
    $('#parts-section').hidden = false;
    $('#price-box').hidden = site.prices !== true;
  }
  info = new InfoPanel({ lib, specs, mode: () => ({ priced: !!prices && SHOW, academic }), getItem: (id) => state.config.items.find(i => i.id === id),
    priceFor: (it, li) => (prices && SHOW ? describeItem(lib, state.config, li, it, pricing(), true) : null) });
  WIDE.addEventListener('change', refreshPanels);
  setInfo(false);   // the left info panel has no switch on the page; a selected unit's details show in the right panel
  info.empty();
  $('#info-close').addEventListener('click', () => setInfo(false));
  hc = new HilConnectMode({ viewer, lib, adapter, channels });
  hc.onRender = hcPanel;
  desk = new DeskMode({ viewer, lib, adapter, anchors, compat, passthrough, stack });
  desk.onRackMode = () => setMode('rack').catch(fail);
  desk.onChange = () => { if (state.mode === 'desk') { renderPrices(); deskInfo(); } };
  desk.onSelect = () => { if (state.mode === 'desk') deskInfo(); };
  hoverBox = highlightBox('#c4161c', 1.5); hoverBox.children[0].visible = false;
  ghostBox = highlightBox('#1a8f3c', 2.5);
  viewer.scene.add(hoverBox, ghostBox);
  editor = new RackEditor({ lib, adapter, getState: () => state, onChange, onSelect: (id) => select(id, true), onConfigure: configure, unitAt,
    onHover: (id) => {
      const li = id && id !== state.selectedId && state.mode === 'rack' ? state.layout?.items.find(i => i.id === id) : null;
      hoverBox.userData.setColor(themeColors().accent);
      hoverBox.userData.show(li ? state.items.boxes.get(li.index) : null);
      viewer.invalidate(2, false);
    },
    onGhost: (unit, units, fits) => {
      ghostBox.userData.setColor(fits ? '#1a8f3c' : themeColors().accent);
      ghostBox.userData.show(unit != null && state.mode === 'rack' ? unitBox(unit, units) : null);
      viewer.invalidate(2, false);
    }, onSelectCable: (i) => selectCable(i),
    describe: (it) => describeItem(lib, state.config, state.layout?.items.find(l => l.id === it.id), it, pricing(), infoShown()), tierControl });
  // every rack that is opened (saved, shared, sample) gets the replacement of a withdrawn product, and says so
  const load0 = editor.load.bind(editor);
  editor.load = (cfg, ...rest) => {
    const r = replaceWithdrawn(cfg), out = load0(r.cfg, ...rest);
    if (r.swapped.length) editor.message(`No longer sold, replaced: ${r.swapped.join(', ')}.`, 'warn');
    return out;
  };
  state.config = { ...EMPTY };
  progress('Loading models…', 0.5);
  applyTheme();
  wireControls();
  editor.load(sample);
  editor.refreshSaved();
  // the desk and the figure join the picture when their files are in; then they also stop clicks that land on them
  scenery.ready.then(() => { applyTheme(); refreshPicks(); showCables(); }).catch((e) => console.warn('Scenery not loaded:', e.message ?? e));
  await building;
  if (isSetupHash(location.hash)) await openLink();
  else if (location.hash === '#hil-connect') await setMode('hilconnect');
  else if (location.hash === '#desk') await setMode('desk');
  // The graphics chip must build its drawing programs for this scene before the first picture. Asked for all at once
  // and waited for here, they are built side by side and the page stays alive; left to the first draw, they are
  // built one after another while the page stands still.
  progress('Preparing the picture…', 0.97);
  await viewer.renderer.compileAsync(viewer.scene, viewer.camera).catch(() => {});
  loading.hidden = true;
  viewer.frame();                          // draw now, so the mark below is the moment the rack is really on screen
  // the ready-made start picture (index.html) has done its job: it fades and the live 3D shows through
  const poster = $('#poster');
  if (poster) { poster.classList.add('gone'); setTimeout(() => poster.remove(), 450); }
  performance.mark('hil:first-picture');   // the speed test (tests/speed.mjs) reads this
  viewer.invalidate();
  loaded = true;
  if (firstVisit(state.mode)) guide(state.mode);
  // settled: everything of the first scene is in, the desk, the figure and the page font included (scripts/render.mjs waits for it)
  const settled = Promise.all([scenery.ready.catch(() => {}), document.fonts.ready]).then(() => building).then(() => true);
  window.hilViewer = { viewer, state, lib, editor, desk, stats: () => viewer.stats(), select, selectCable, setDoor, setMode, hc, savePdf, settled };
}

start().catch(fail);
