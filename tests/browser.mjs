// Browser tests: the real pages in the Chrome of this PC, clicked the way a person would.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { testGlb, glbDoc, SITE, SCREENS, section, check, note, wait, call, asOwner, owner, sweep, removeTestQuotes, randomPassword, openChrome, quietContext, appReady, declineCookies,
  TEST_EMAIL, TEST_EMAIL_2, TEST_PRODUCT, QUOTE_EMAIL_REAL } from './lib.mjs';

const GUIDE_STEPS = { rack: 9, Desk: 5, 'HIL Connect': 6 };

/** Runs in the page: click through the guide that is open. -> {steps: [{title, bad}], closed, sideways} */
async function walkGuide() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 200 && !document.querySelector('.driver-popover'); i++) await wait(300);
  if (!document.querySelector('.driver-popover')) return { steps: [], closed: true, sideways: false, started: false };
  const look = () => {
    const a = document.querySelector('.driver-active-element'), r = a.getBoundingClientRect(), p = document.querySelector('.driver-popover').getBoundingClientRect();
    const bad = [];
    if (p.bottom > innerHeight + 1 || p.right > innerWidth + 1 || p.left < -1 || p.top < -1) bad.push('the text box runs off the screen');
    if (r.width > 0 && a.id !== 'view') {
      // how much of the lit-up control can be seen: on screen, and not under the text box
      const beside = p.right <= r.left + 2 || p.left >= r.right - 2;
      const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom, !beside && p.top > r.top + 5 ? p.top : Infinity);
      const hiddenAbove = !beside && p.top <= r.top + 5 && p.bottom > r.top ? Math.min(r.bottom, p.bottom) - r.top : 0;
      const seen = bottom - top - hiddenAbove;
      if (seen < Math.min(30, r.height - 2)) bad.push(`only ${Math.round(seen)} px of the control can be seen`);
    }
    return { title: document.querySelector('.driver-popover-title').innerText, bad };
  };
  const steps = [look()];
  for (;;) {
    const b = document.querySelector('.driver-popover-next-btn');
    const last = b.innerText !== 'Next';
    b.click();
    await wait(900);
    if (last || !document.querySelector('.driver-popover')) break;
    steps.push(look());
  }
  return { steps, closed: !document.querySelector('.driver-popover'), sideways: document.documentElement.scrollWidth > innerWidth, started: true };
}

export async function guideTests(browser, screens = Object.keys(SCREENS)) {
  for (const screen of screens) {
    const options = SCREENS[screen];
    section(`Guides on a ${screen}`);
    const ctx = await browser.newContext(options);
    const page = await ctx.newPage();
    try {
      await page.goto(SITE);
      await appReady(page);
      await page.waitForSelector('.driver-popover', { timeout: 30000 });
      if (!options.isMobile) {
        await page.mouse.click(700, 500);
        await page.keyboard.press('Escape');
        await wait(400);
        check('a click outside and the Esc key keep the guide open', await page.locator('.driver-popover').count() === 1);
      }
      for (const mode of Object.keys(GUIDE_STEPS)) {
        if (mode !== 'rack') {
          await page.evaluate(() => scrollTo({ top: 0 }));
          await page.locator('#mode button', { hasText: new RegExp(`^\\s*${mode}\\s*$`) }).click();
          await wait(1200);
        }
        const g = await page.evaluate(walkGuide);
        const bad = g.steps.flatMap((s) => s.bad.map((b) => `"${s.title}": ${b}`));
        check(`${mode === 'rack' ? 'Rack' : mode} guide starts on the first visit`, g.started);
        check(`${mode === 'rack' ? 'Rack' : mode} guide has ${GUIDE_STEPS[mode]} steps`, g.steps.length === GUIDE_STEPS[mode], `${g.steps.length} steps`);
        check(`${mode === 'rack' ? 'Rack' : mode} guide: every step fits the screen and shows its control`, g.started && !bad.length, bad.join('; '));
        check(`${mode === 'rack' ? 'Rack' : mode} guide closes, no sideways scroll`, g.closed && !g.sideways);
      }
      if (!options.isMobile) {
        await page.goto(SITE);
        await appReady(page);
        await wait(1500);
        check('the guide does not come back on the second visit', await page.locator('.driver-popover').count() === 0);
        await page.locator('#guide').click();
        await page.waitForSelector('.driver-popover', { timeout: 20000 });
        check('the Guide button shows it again', true);
        await page.locator('.driver-popover-close-btn').click();
        await wait(500);
        check('the X closes it', await page.locator('.driver-popover').count() === 0);
      }
    } catch (e) { check(`guides on a ${screen} ran to the end`, false, e.message.split('\n')[0]); }
    await ctx.close();
  }
}

/**
 * The 3D view draws only when something changed. Checked in every mode: it draws while the camera turns,
 * it comes to rest afterwards (also at the zoom limit), and a change made in the menu shows up.
 */
export async function viewTests(browser) {
  section('3D view: draws when something changes, rests otherwise');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage();
  const drawn = () => page.evaluate(() => window.hilViewer.viewer.drawn);
  /** Pictures drawn during the next `ms`. */
  const during = async (ms, act = async () => {}) => { const a = await drawn(); const t = Date.now(); await act(); await wait(Math.max(0, ms - (Date.now() - t))); return (await drawn()) - a; };
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    const first = await page.evaluate(() => performance.getEntriesByName('hil:first-picture')[0].detail);
    check('nothing is drawn under the start picture', first.drawn === 1, `${first.drawn} pictures up to the first one`);
    check('the drawing programs of the first picture were asked for early (app/src/warmup.js)', first.late.length === 0, `built late: ${first.late.join(', ')}`);
    const box = await page.locator('#view').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const turn = async () => { await page.mouse.move(cx - 120, cy); await page.mouse.down(); for (let i = 0; i < 25; i++) { await page.mouse.move(cx - 120 + i * 8, cy + (i % 5) * 4); await wait(30); } await page.mouse.up(); };
    for (const [mode, label] of [['rack', 'Rack'], ['desk', 'Desk'], ['hilconnect', 'HIL Connect']]) {
      if (mode !== 'rack') await page.evaluate((m) => window.hilViewer.setMode(m), mode);
      await wait(3000);
      check(`${label}: nothing is drawn while nothing moves`, (await during(1500)) === 0);
      const n = await during(900, turn);
      check(`${label}: turning the view draws pictures`, n >= 15, `${n} pictures in 0.9 s`);
      await wait(3000);
      check(`${label}: the view rests again after turning`, (await during(1500)) === 0);
      await page.mouse.move(cx, cy);
      for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400);
      await wait(3000);
      check(`${label}: the view rests at the zoom limit too`, (await during(1500)) === 0);
    }
    await page.evaluate(() => window.hilViewer.setMode('rack'));
    await wait(2500);
    await page.locator('#view-btn').click();
    const n = await during(1200, () => page.locator('#door button[data-door="open"]').click());
    check('a change in the View menu (open the door) is drawn', n >= 1, `${n} pictures`);
    await page.keyboard.press('Escape');
    check('Esc closes the View menu', !(await page.locator('#view-menu').isVisible()));

    // the ABB drawer once had a white plastic front. Its plate is metal like the other units; only the small control panels are white
    const drawer = await page.evaluate(async () => {
      const t = await window.hilViewer.lib.template('abb-drivelab-acs880-drawer'), out = { plate: [], white: [] };
      for (const m of t.meshes) {
        if (m.group !== 'Body') continue;
        m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrix), w = b.max.x - b.min.x, d = b.max.z - b.min.z, metal = m.material.metalness >= 0.5;
        if (w > 0.4 && d < 0.01) out.plate.push(metal);
        if (w > 0.1 && !metal && Math.min(...m.material.color.toArray()) > 0.8) out.white.push(m.name);
      }
      return out;
    });
    check('the ABB drawer has a metal front', drawer.plate.length > 0 && drawer.plate.every(Boolean) && !drawer.white.length, JSON.stringify(drawer));

    // ---- product pictures, one-click add, the buttons on the unit, dragging ----
    const units = () => page.evaluate(() => window.hilViewer.state.config.items.length);
    const selected = () => page.evaluate(() => { const h = window.hilViewer, it = h.state.config.items.find((i) => i.id === h.state.selectedId); return it ? { product: it.product, unit: it.unit } : null; });
    await page.locator('#ed-new').click();
    await wait(900);
    // ---- the list offers only what can stand in a rack ----
    const list = await page.evaluate(() => {
      const h = window.hilViewer, rows = [...document.querySelectorAll('#ed-products li')], name = (li) => li.querySelector('.nm').textContent;
      const added = new Set([...h.lib.products].filter(([, p]) => p.added).map(([, p]) => p.name));   // boxes an admin added have no picture
      return { names: rows.map(name), noPicture: rows.filter((li) => !li.querySelector('img.thumb') && !added.has(name(li))).map(name),
        noAdd: rows.filter((li) => !li.querySelector('.prod-add') || !/^\d+U$/.test(li.querySelector('.use').textContent)).map(name),
        catalogue: [...h.lib.products.values()].map((p) => p.name) };
    });
    check('every product row has a picture', list.names.length > 5 && !list.noPicture.length, list.noPicture.join(', '));
    check('every product row has a height and a + button', !list.noAdd.length, list.noAdd.join(', '));
    const cannot = ['SEL751 Feeder Protection Relay', 'F28379D LaunchPad', 'DIN41612 Gender Changer Set'];
    check('products that cannot go in a rack are not offered', cannot.every((n) => list.catalogue.includes(n) && !list.names.includes(n)), cannot.filter((n) => list.names.includes(n)).join(', '));
    const now3d = ['16-Port Rack Mount Switch', 'Rack Mount Router', 'Rack Mounted PC (Windows)', 'Smart Power Distribution Unit', 'Programmable Power Supply 3 channel', 'Main Power Control Unit (MPCU)', 'HV Source',
      'Breakout Box F', 'Remote IO', 'MyDrive HIL iC7 Frequency Converter', 'MyDrive HIL iC7 System Module HIL Connect', 'MyDrive HIL iC7 System Module Controller Enclosure', 'Power Electronics Gen3 HIL Compatible Device',
      'EPC M HIL Compatible - System', 'EPC M HIL Compatible - 500kVA Module', 'SEL735 Power Quality Meter', 'SEL851 Feeder Protection Relay', 'ComAp InteliGen 1000 Genset Controller', 'DSE 8610 MKII Genset Controller', 'AIT HIL Controller'];
    check('the 20 products that got a 3D model are offered', now3d.every((n) => list.names.includes(n)), now3d.filter((n) => !list.names.includes(n)).join(', '));
    const boxes = await page.evaluate(() => [...document.querySelectorAll('#ed-products li')].filter((li) => li.querySelector('.hint')?.textContent === 'generic box' && !window.hilViewer.lib.products.get(window.hilViewer.editor.entries().find((e) => e.name === li.querySelector('.nm').textContent)?.cand.product)?.added).map((li) => li.querySelector('.nm').textContent));
    check('only the industrial computer is still a plain box', boxes.join() === 'Rack Mount Industrial Computer (with Setup)', boxes.join(', '));
    check('HIL101 and HIL404 are listed once each', ['HIL101', 'HIL404'].every((d) => list.names.filter((n) => n.includes(d)).length === 1));
    // the filter: groups switch on and off one by one, and add up; none on shows everything
    const cat = (k) => page.locator(`#ed-cats button[data-cat="${k}"]`), shown = () => page.locator('#ed-products .prod').count();
    const all = await shown();
    await cat('device').click();
    const one = await shown();
    await cat('more').click();
    const two = await shown();
    check('two filters together show both groups', one > 0 && two > one && two < all && await page.locator('#ed-cats button[aria-pressed="true"]').count() === 2, `${one}, ${two} of ${all}`);
    await cat('device').click(); await cat('more').click();
    check('with every filter off the whole list is back', (await shown()) === all);
    const row1 = await page.evaluate(() => { const r = [...document.querySelectorAll('#ed-cats button')].map((b) => b.getBoundingClientRect()), box = document.querySelector('#ed-cats'); return r.every((x) => x.top === r[0].top) && box.scrollWidth <= box.clientWidth; });
    check('the filters fit in one row', row1);
    await page.locator('#ed-search').fill('HIL404');
    await page.locator('#ed-products li', { hasText: 'HIL404' }).locator('.prod-add').click();
    await wait(1600);
    const shelf = await page.evaluate(() => window.hilViewer.state.config.items.map((i) => [i.product, i.carries]));
    check('the + next to HIL404 adds it on a rack shelf', JSON.stringify(shelf) === '[["rack-shelf-1u","hil404"]]', JSON.stringify(shelf));
    await page.locator('#sel-tools button[data-do="remove"]').click();
    await wait(900);
    await page.locator('#ed-search').fill('');
    check('the product pictures load', await page.evaluate(async () => { const i = document.querySelector('#ed-products img.thumb'); if (!i) return false; i.loading = 'eager'; await i.decode().catch(() => {}); return i.naturalWidth > 0; }));
    await page.locator('#ed-search').fill('HIL606');
    const bright = await page.evaluate(async () => {      // the middle brightness of its picture: 0 black, 255 white. It was 70 when the metal had nothing to reflect
      const i = [...document.querySelectorAll('#ed-products li')].find((li) => /HIL606/.test(li.innerText)).querySelector('img.thumb'); i.loading = 'eager'; await i.decode();
      const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = i.naturalWidth; c.height = i.naturalHeight; g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, all = [];
      for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 250) all.push((d[k] + d[k + 1] + d[k + 2]) / 3);
      return Math.round(all.sort((a, b) => a - b)[all.length >> 1]);
    });
    check('the metal in the product pictures is light, not nearly black', bright > 130, `middle brightness ${bright}`);
    await page.locator('#ed-products li', { hasText: 'HIL606' }).first().locator('.prod-add').click();
    await wait(1600);
    check('the + next to a product adds it in one click', (await units()) === 1);
    check('the new unit is selected and its buttons show on it in the 3D view', !!(await selected()) && await page.locator('#sel-tools').isVisible());
    await page.locator('#sel-tools button[data-do="copy"]').click();
    await wait(1600);
    check('the copy button on the unit adds a second one', (await units()) === 2);
    const before = await selected();
    await page.locator('#sel-tools button[data-do="up"]').click();
    await wait(900);
    check('the up button on the unit moves it one rack unit up', (await selected())?.unit === before.unit + 1);
    check('a move that worked shows no message', !(await page.locator('#ed-msg').isVisible()));
    // a message about a unit goes when the unit is deselected or another one is picked
    const says = () => page.locator('#ed-msg').isVisible(), full = 'There is no free space';
    const complain = () => page.evaluate((text) => window.hilViewer.editor.message(text), full);
    const chosen = await page.evaluate(() => window.hilViewer.state.selectedId);
    await complain();
    const shown1 = await says();
    await page.locator('#ed-map .unit[aria-current="true"]').click();
    check('deselecting a unit takes the message away', shown1 && !(await says()) && !(await selected()));
    await complain();
    await page.locator('#ed-map .unit').last().click();
    check('picking a unit takes the message away', !(await says()) && !!(await selected()));
    if ((await page.evaluate(() => window.hilViewer.state.selectedId)) !== chosen) await page.locator('#ed-map .unit').first().click();
    await wait(900);
    // the selected unit: a card over the 3D view on a wide screen, on top of the menu with its details closed on a narrower one
    const cardAt = () => page.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), c = r('#sel-section'); return { overView: c.width > 0 && c.right <= r('.panel').left, menu: Math.round(r('#tour-rack').top), open: !document.querySelector('#details').hidden }; });
    const screen = page.viewportSize(), wideCard = await cardAt(), chosenNow = await page.evaluate(() => window.hilViewer.state.selectedId);
    await page.evaluate(() => window.hilViewer.select(null)); await wait(200);
    const menuAlone = await page.evaluate(() => Math.round(document.querySelector('#tour-rack').getBoundingClientRect().top));
    await page.evaluate((id) => window.hilViewer.select(id), chosenNow);
    await page.setViewportSize({ width: 1024, height: 768 }); await wait(300);
    const narrowCard = await cardAt();
    await page.locator('#selection .sel-head').click();
    const opened = await cardAt();
    await page.locator('#selection .sel-head').click();
    await page.setViewportSize(screen); await wait(300);
    check('on a wide screen the selected unit is a card over the 3D view, and the menu does not move', wideCard.overView && !wideCard.open && wideCard.menu === menuAlone, JSON.stringify([wideCard, menuAlone]));
    check('on a narrow screen it is in the menu, and its details open with a click', !narrowCard.overView && !narrowCard.open && opened.open, JSON.stringify([narrowCard, opened]));
    await page.locator('#sel-tools button[data-do="remove"]').click();
    await wait(900);
    check('the remove button on the unit takes it away, and the buttons with it', (await units()) === 1 && !(await page.locator('#sel-tools').isVisible()));

    // drag a product from the list onto the rack in the 3D view
    await page.evaluate(() => { window.hilViewer.viewer.reset(false); document.querySelector('.panel').scrollTo({ top: 0 }); });
    await wait(700);
    const row = await page.locator('#ed-products li', { hasText: 'HIL606' }).first().locator('button.prod').boundingBox();
    const spot = await page.evaluate(() => {
      const h = window.hilViewer, v = h.viewer, d = h.state.layout.rack.desc, y = (d.units.unit1_lower_z_mm + 20 * d.units.pitch_mm) / 1000;   // the line between U20 and U21
      const p = v.camera.position.clone().set(0, y, 0).project(v.camera), r = v.renderer.domElement.getBoundingClientRect();
      return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
    });
    await page.mouse.move(row.x + 90, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(row.x + 50, row.y + 50, { steps: 4 });
    await page.mouse.move(spot.x, spot.y, { steps: 10 });
    await wait(300);
    check('a product dragged over the 3D rack shows a green landing place', await page.locator('#ed-map .ghost:not(.bad)').count() === 1);
    await page.mouse.up();
    await wait(1600);
    const dropped = await selected();
    check('letting go adds it at that height', (await units()) === 2 && !!dropped && Math.abs(dropped.unit - 20) <= 1, JSON.stringify(dropped));

    // drag a block of the rack strip: 55 px up is 5 rack units in a 42U rack
    await page.evaluate(() => document.querySelector('#tour-map').scrollIntoView({ block: 'start' }));
    await wait(400);
    const block = await page.locator('#ed-map .unit[aria-current="true"]').boundingBox();
    await page.mouse.move(block.x + 60, block.y + block.height / 2);
    await page.mouse.down();
    await page.mouse.move(block.x + 60, block.y + block.height / 2 - 55, { steps: 6 });
    await wait(250);
    await page.mouse.up();
    await wait(1000);
    check('a block dragged in the rack strip moves the unit', (await selected())?.unit === dropped.unit + 5, JSON.stringify(await selected()));

    // ---- the Show ticks and the picture agree, also after leaving the page and coming back (a browser likes to bring old ticks back) ----
    const shows = () => page.evaluate(() => {
      const { viewer, state } = window.hilViewer, on = (id) => document.querySelector(id).checked;
      const drawn = (type, ok = () => true) => state.cableDraw.meshes.filter((m, i) => { const c = state.cables.cables[i]; return c.type === type && ok(c, m) && m.visible; }).length;
      return { deskTick: on('#show-desk'), desk: viewer.scene.getObjectByName('Desk').visible, toPc: drawn('pc', (c, m) => c.to === null && !m.userData.cut), short: drawn('pc', (c, m) => m.userData.cut), ioTick: on('#show-io'), io: drawn('io') };
    });
    const agree = (s) => s.deskTick === s.desk && s.desk === s.toPc > 0 && s.desk === !s.short && s.ioTick === s.io > 0;
    await page.goto(SITE);
    await appReady(page);
    await page.evaluate(() => { document.querySelector('#show-desk').click(); document.querySelector('#show-io').click(); });
    let s = await shows();
    check('the Desk tick brings the desk and the whole network cables, the IO tick takes the IO cables away', s.deskTick && !s.ioTick && agree(s), JSON.stringify(s));
    await page.goto('about:blank');
    await page.goBack();
    await appReady(page);
    await page.evaluate(() => window.hilViewer.settled);
    s = await shows();
    check('back on the page: without the desk the network cables end at the bottom of the rack, and every tick matches the picture', agree(s), JSON.stringify(s));
    const ends = await page.evaluate(() => { const { state, lib } = window.hilViewer, d = lib.desc(state.rack).footprint_mm;
      return state.cables.cables.filter((c) => c.cut).map((c) => c.cut.at(-1).p.map(Math.round)).map((p) => ({ p, inside: p[0] > d.x[0] && p[0] < d.x[1] && p[1] > d.y[0] && p[1] < d.y[1] && p[2] > 60 })); });
    check('no network cable leaves the rack while the desk is hidden', ends.length > 0 && ends.every((e) => e.inside), JSON.stringify(ends));
  } catch (e) { check('the 3D view test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** Words of choices that change nothing, so no menu may offer them. */
const GONE = /[^\n]*\b(tidy|shortest|housing|commercial|HILCore (Pro|Max)|cable products|external monitor)\b[^\n]*/i;

/** Rack sizes, doors and side panels, dimensions. */
export async function rackTests(browser) {
  section('Racks: sizes, doors, dimensions');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = async (s) => {
    await page.locator(s).click();
    await wait(800);
    await page.waitForFunction(() => window.hilViewer.state.rack === window.hilViewer.state.config.rack, null, { timeout: 20000 });     // the chosen rack stands in the 3D view
  };
  const rack = () => page.evaluate(() => {
    const { state } = window.hilViewer, r = state.rackObj, turn = (h) => ({ deg: Math.round(Math.abs(h.pivot.rotation.y) * 180 / Math.PI), shown: h.pivot.visible });
    return { id: state.rack, frontShown: r.door.visible, front: Math.round(Math.abs(r.door.rotation.y) * 180 / Math.PI), back: r.backDoor.map(turn), sides: r.sides.map(turn), desk: Math.round(state.deskShift * 1000),
      dims: state.dims.group.visible ? state.dims.texts() : [], sidesRow: !document.querySelector('#sides-row').hidden, parts: document.querySelector('#parts').innerText,
      bases: [...document.querySelectorAll('#rack-base button')].map((b) => b.textContent) };
  });
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    let r = await rack();
    check('the page opens with the 37U rack, all doors hidden, dimensions in millimeters', r.id === 'rack-37u' && r.front === 0 && r.dims.join() === 'Width 634 mm,Depth 634 mm,Height 1,944 mm' && !r.frontShown && [...r.back, ...r.sides].every((h) => h.deg === 0 && !h.shown), JSON.stringify(r).slice(0, 200));
    const first = await page.evaluate(() => {
      const { viewer } = window.hilViewer, c = viewer.camera.position, t = viewer.controls.target, on = (id) => document.querySelector(id).checked;
      const desk = viewer.scene.getObjectByName('Desk');
      return { off: Math.hypot(c.x - t.x, c.y - t.y), front: c.z > t.z, centre: t.x, desk: on('#show-desk'), others: ['#show-dims', '#show-io', '#show-pc', '#show-par'].every(on), deskDrawn: desk ? desk.visible : null };
    });
    check('it looks straight at the front of the rack', first.off < 0.01 && first.front && first.centre === 0, JSON.stringify(first));
    check('the desk is off, cables and dimensions are on', !first.desk && first.deskDrawn === false && first.others, JSON.stringify(first));

    // ---- the menu: the rack comes first, and nothing asks for a choice that changes nothing ----
    const menu = await page.evaluate(() => {
      const top = (s) => document.querySelector(s).getBoundingClientRect().top, pdf = document.querySelector('#parts-pdf'), box = document.querySelector('#parts');
      return { order: ['#ed-name', '#ed-open', '#rack-size', '#rack-base', '#ed-search', '#ed-map', '#tour-cables', '#parts'].map(top), text: document.querySelector('.panel').innerText,
        icons: ['#ed-undo', '#ed-redo'].every((s) => { const b = document.querySelector(s); return b.querySelector('svg') && !b.innerText.trim() && b.getAttribute('aria-label'); }),
        pdf: { under: pdf.getBoundingClientRect().top >= box.getBoundingClientRect().bottom, wide: Math.abs(pdf.offsetWidth - box.offsetWidth) < 2, color: getComputedStyle(pdf).backgroundColor } };
    });
    check('the menu starts with the rack, and the parts list comes after the cables', menu.order.every((y, i, a) => !i || y > a[i - 1]), menu.order.map(Math.round).join(', '));
    check('undo and redo are icons that a screen reader can name', menu.icons);
    check('"Download PDF" is under the parts list, full width and red', menu.pdf.under && menu.pdf.wide && menu.pdf.color === 'rgb(233, 12, 23)', JSON.stringify(menu.pdf));
    check('no choice of cable route, cable housing or HILCore level', !GONE.test(menu.text), GONE.exec(menu.text)?.[0]);

    check('one row of five icons: undo, redo, empty, save, link', await page.evaluate(() => { const b = [...document.querySelectorAll('#tour-rack .icons button')], y = b.map((x) => x.getBoundingClientRect().top); return b.length === 5 && y.every((t) => t === y[0]) && b.every((x) => x.title && x.getAttribute('aria-label') && !x.innerText.trim()); }));

    // ---- the View button holds what changes the picture and not the rack ----
    const inView = ['#door', '#sides', '#show-dims', '#show-desk', '#show-io', '#show-par', '#show-pc', '#units'];
    const hiddenAll = async () => (await Promise.all(inView.map((s) => page.locator(s).isVisible()))).every((v) => !v);
    check('doors, sizes and the Show switches are out of the way until "View" is pressed', await hiddenAll() && await page.evaluate((l) => l.every((s) => !document.querySelector('.panel ' + s)), inView));
    await page.locator('#view-btn').click();
    check('"View" opens them all', (await Promise.all(inView.map((s) => page.locator(s).isVisible()))).every(Boolean));
    const ticks = await page.evaluate(() => [...document.querySelectorAll('#view-menu input')].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(), t = e.nextElementSibling.getBoundingClientRect(); return { name: e.nextElementSibling.textContent, w: r.width, h: r.height, x: r.x, text: t.x, off: Math.abs(r.y + r.height / 2 - t.y - t.height / 2) }; }));
    check('the rack shows its own ticks only, each once', ticks.map((t) => t.name).join() === 'Dimensions,Desk,IO cables,Network cables,Paralleling cables', ticks.map((t) => t.name).join());
    check('all ticks have one size and stand in one line with their texts', ticks.every((t) => t.w === 18 && t.h === 18 && t.x === ticks[0].x && t.text === ticks[0].text && t.off < 1), JSON.stringify(ticks));
    await page.mouse.click(700, 60);
    check('a click beside the View menu closes it', await hiddenAll());
    await page.locator('#view-btn').click();

    // ---- doors ----
    await click('#sides button[data-sides="closed"]');
    check('the side doors come back closed, and the front and back door stay hidden', await rack().then((x) => x.sides.every((h) => h.shown && h.deg === 0) && !x.frontShown && x.back.every((h) => !h.shown)));
    await click('#door button[data-door="open"]');
    r = await rack();
    check('the back door opens together with the front door', r.front > 80 && r.back.length > 0 && r.back.every((h) => h.deg > 80), JSON.stringify([r.front, r.back]));
    check('the side doors stay closed by themselves', r.sides.length === 2 && r.sides.every((h) => h.deg === 0));
    await click('#sides button[data-sides="open"]');
    r = await rack();
    check('the side doors open, and the desk makes room', r.sides.every((h) => h.deg > 80) && r.desk > 200, JSON.stringify([r.sides, r.desk]));
    await click('#sides button[data-sides="hidden"]');
    check('the side doors can be hidden', (await rack()).sides.every((h) => !h.shown));

    // ---- no logo on the glass of the front door, on any rack; the side panels keep theirs ----
    const logos = await page.evaluate(async () => {
      const { lib } = window.hilViewer, out = [];
      for (const m of [...lib.entries.values()].filter((e) => /^rack-\d+u(-\d+)?$/.test(e.id))) {
        const names = []; (await lib.template(m.id)).scene.traverse((o) => names.push(o.name));
        out.push({ id: m.id, door: names.some((n) => /elephant/i.test(n)), glass: names.includes('DoorGlass'), side: names.some((n) => /side(logo|art)$/.test(n)) });
      }
      return out;
    });
    check('no rack has the elephant on its front door, and the side panels keep their elephant', logos.length === 9 && logos.every((l) => !l.door && l.glass) && logos.every((l) => l.side), JSON.stringify(logos));

    // ---- nothing of a door stays behind when it opens or is hidden: the frame has no loose part in the door opening, at the depth of the door ----
    const behind = await page.evaluate(async () => {
      const { lib, viewer } = window.hilViewer, V = viewer.camera.position.constructor, out = [];
      for (const m of [...lib.entries.values()].filter((e) => /^rack-\d+u(-\d+)?$/.test(e.id))) {
        const scene = (await lib.template(m.id)).scene, v = new V();
        scene.updateMatrixWorld(true);
        const corners = (name, each) => scene.getObjectByName(name).traverse((o) => {
          if (!o.isMesh || o.material.map) return;       // a printed plate, like the vents above the floor, belongs to the frame
          const P = o.geometry.attributes.position;
          for (let i = 0; i < P.count; i++) each(v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld));
        });
        const size = (name) => { const b = { x: 0, low: Infinity, high: -Infinity, back: Infinity }; corners(name, (c) => { b.x = Math.max(b.x, Math.abs(c.x)); b.low = Math.min(b.low, c.y); b.high = Math.max(b.high, c.y); b.back = Math.min(b.back, c.z); }); return b; };
        const front = size('Door'), rear = size('RearDoor'), n = { id: m.id, front: 0, rear: 0, middle: 0 };
        corners('Frame', (c) => {
          if (Math.abs(c.x) < front.x - 0.03 && c.y > front.low + 0.03 && c.y < front.high - 0.03 && c.z > front.back + 0.005) n.front++;
          if (Math.abs(c.x) < 0.15 && c.y > rear.low + 0.005 && c.y < rear.high - 0.005 && c.z < rear.back + 0.06) n.rear++;
          if (Math.abs(c.x) < 0.1 && c.y > front.low + 0.06 && c.y < front.high - 0.06 && c.z > -0.01) n.middle++;      // between the front rails, where the units go
        });
        out.push(n);
      }
      return out;
    });
    check('no part of a door handle or lock stays in the air on any rack when the doors open or are hidden', behind.length === 9 && behind.every((r) => !r.front && !r.rear), JSON.stringify(behind));
    check('nothing of the frame hangs in the air between the front rails', behind.length === 9 && behind.every((r) => !r.middle), JSON.stringify(behind));

    // ---- no device keeps the drawing program's own greys, light or dark: Typhoon's cases are aluminium ----
    const unpainted = await page.evaluate(async () => {
      const { lib } = window.hilViewer, out = [], GREYS = [[0.462, 0.451, 0.445], [0.1559, 0.1559, 0.1559], [0.1714, 0.1714, 0.1714]];
      const models = [...lib.entries.values()].filter((e) => e.file && e.kind !== 'rack');
      for (const m of models) {
        let n = 0;
        (await lib.template(m.id)).scene.traverse((o) => {
          const C = o.isMesh && o.geometry.attributes.color;
          if (C) for (let i = 0; i < C.count; i++) if (GREYS.some((g) => [C.getX(i), C.getY(i), C.getZ(i)].every((v, k) => Math.abs(v - g[k]) < 0.0015))) n++;
        });
        if (n > 3) out.push(`${m.id}: ${n}`);      // one lone triangle is a crumb of an inside part, not a panel
      }
      return { seen: models.length, out };
    });
    check('no device has a panel or a case in a grey that the drawing program starts with', unpainted.seen > 40 && !unpainted.out.length, JSON.stringify(unpainted));

    // ---- the Remote IO stands in the case of a HIL606: same width and height, flat sides, the same metal, and two network sockets at the back ----
    const twins = await page.evaluate(async () => {
      const { lib } = window.hilViewer, look = async (id) => {
        const o = { x: 0, y: 0, slanted: 0, metal: '' };
        const { scene } = await lib.template(id), v = scene.position.clone(); scene.updateMatrixWorld(true);
        scene.traverse((m) => {
          if (!m.isMesh) return;
          const { position: P, normal: N, color: C } = m.geometry.attributes;
          for (let i = 0; i < P.count; i++) {
            v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); o.x = Math.max(o.x, Math.abs(v.x)); o.y = Math.max(o.y, v.y);
            if (Math.abs(Math.abs(v.x) - 0.224) > 0.0015 || v.z > -0.02) continue;      // the sides of the case
            const n = v.fromBufferAttribute(N, i).transformDirection(m.matrixWorld);
            if (Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)) < 0.97) o.slanted++;
            if (C && Math.abs(n.x) > 0.97) o.metal = [C.getX(i), C.getY(i), C.getZ(i)].map((c) => c.toFixed(2)).join();
          }
        });
        return { ...o, x: Math.round(o.x * 1000), y: Math.round(o.y * 1000) };
      };
      return [await look('HIL606'), await look('remote-io')];
    });
    check('the Remote IO has the case of the HIL606, with flat sides in the same metal', twins[0].metal && !twins[1].slanted && ['x', 'y', 'metal'].every((k) => twins[0][k] === twins[1][k]), JSON.stringify(twins));

    // ---- the EPC unit as on Typhoon's photo: black plates behind its vents, silver handles ----
    const epc = await page.evaluate(async () => {
      const n = { plates: 0, darkHandles: 0 }, near = (C, i, c) => [C.getX(i), C.getY(i), C.getZ(i)].every((v, k) => Math.abs(v - c[k]) < 0.0015);
      (await window.hilViewer.lib.template('epc-power-pd-cab-hil-compatible-device')).scene.traverse((o) => {
        const C = o.isMesh && o.geometry.attributes.color;
        if (C) for (let i = 0; i < C.count; i++) { if (near(C, i, [0.004, 0.004, 0.005])) n.plates++; if (near(C, i, [0.1714, 0.1714, 0.1714])) n.darkHandles++; }
      });
      return n;
    });
    check('the EPC unit has black vents and no dark handles', epc.plates >= 8 && !epc.darkHandles, JSON.stringify(epc));

    // ---- dimensions ----
    check('there is no scale figure to show', await page.locator('#show-figure').count() === 0);
    check('dimensions show width, depth, height and the floor space with doors open', ['Width 634 mm', 'Depth 634 mm', 'Height 1,944 mm'].every((t) => r.dims.includes(t)) && r.dims.some((t) => /^Floor space with doors open: [\d,]+ × [\d,]+ mm$/.test(t)), r.dims.join(' | '));
    await click('#sides button[data-sides="closed"]');
    await click('#door button[data-door="closed"]');
    r = await rack();
    check('with everything closed the floor space line is gone and the desk is back', r.dims.length === 3 && r.desk === 0, r.dims.join(' | '));
    await click('#units button[data-unit="in"]');
    r = await rack();
    check('the units switch to inches', r.dims.join() === 'Width 25.0 in,Depth 25.0 in,Height 76.5 in', r.dims.join(' | '));
    await click('#units button[data-unit="mm"]');
    check('and back to millimeters', (await rack()).dims.includes('Height 1,944 mm'));
    await page.locator('#show-dims').uncheck();
    check('dimensions can be switched off', !(await rack()).dims.length);

    await page.keyboard.press('Escape');

    // ---- sizes ----
    const heights = await page.locator('#rack-size button').allInnerTexts();
    check('four rack heights are offered, and the page starts with 37U', heights.join() === '27U,33U,37U,42U' && (await page.locator('#rack-size button[aria-pressed="true"]').innerText()) === '37U', heights.join());
    const seen = [];
    for (const h of heights) {
      await click(`#rack-size button:text-is("${h}")`);
      const n = (await rack()).bases.length;
      for (let i = 0; i < n; i++) {
        await click(`#rack-base button >> nth=${i}`);
        r = await rack();
        const name = r.id.replace('rack-', '').replace('u-80', 'U-80TH').replace(/u$/, 'U-60TH');
        seen.push({ id: r.id, ok: r.sidesRow && r.sides.length === 2 && r.back.length > 0 && r.parts.includes(name),
          saw: `${r.id}: side switch ${r.sidesRow}, sides ${r.sides.length}, back doors ${r.back.length}, ${/Server Rack[^\t\n]*/.exec(r.parts)?.[0] ?? 'no rack in the parts list'}` });
      }
    }
    check('seven racks open, each with side doors, a back door and its own name in the parts list', seen.length === 7 && new Set(seen.map((s) => s.id)).size === 7 && seen.every((s) => s.ok), seen.filter((s) => !s.ok).map((s) => s.saw).join(' · ') || seen.map((s) => s.id).join(', '));

    // the 12U and 24U racks are hidden, but a setup saved with one still opens in it. They borrow the 27U model. The pictures on their sides must not be squashed with it
    const art = await page.evaluate(async () => { const out = {};
      for (const id of ['rack-27u', 'rack-24u', 'rack-12u']) { const t = await window.hilViewer.lib.template(id), m = t.meshes.find((x) => /Right_sideart$/.test(x.name)), P = m.geometry.attributes.position, U = m.geometry.attributes.uv, at = [];
        for (let i = 0; i < P.count; i++) { const v = window.hilViewer.viewer.camera.position.clone().fromBufferAttribute(P, i).applyMatrix4(m.matrix); at.push([v.z, v.y, U.getX(i), U.getY(i)]); }
        const span = (k) => Math.max(...at.map((a) => a[k])) - Math.min(...at.map((a) => a[k])); out[id] = +((span(1) / span(3)) / (span(0) / span(2))).toFixed(3); out[`${id} logo`] = t.meshes.some((x) => /_sidelogo$/.test(x.name)); }
      return out; });
    check('the elephant keeps its shape on the low racks', art['rack-12u'] === art['rack-27u'] && art['rack-24u'] === art['rack-27u'] && art['rack-24u logo'] && !art['rack-12u logo'], JSON.stringify(art));

    const low = await page.evaluate(async () => { const h = window.hilViewer, was = h.state.config; h.editor.load({ version: 2, rack: 'rack-12u', testbedName: 'TEST', items: [], connections: [], parallel: [] });
      const out = [h.state.config.rack, [...document.querySelectorAll('#rack-size button')].map((b) => b.innerText).join()]; h.editor.load(was); return [...out, [...document.querySelectorAll('#rack-size button')].map((b) => b.innerText).join()]; });
    check('a setup saved with a 12U rack keeps it, and only there the size is offered', low.join(' ') === 'rack-12u 12U,27U,33U,37U,42U 27U,33U,37U,42U', low.join(' '));

    // an admin's "Visible" tick goes before what the catalogue hides
    const shown = await quietContext(browser, SCREENS['desktop 1440×820']);
    try {
      const p = await shown.newPage();
      await p.route(/\/api\/catalog(\.php)?$/, async (route) => { const r = await route.fetch(), data = await r.json(); data.products.push({ id: 'server-rack-rsv6-24u-60th', name: null, visible: true, sku: null, kind: null, model: null, specs: null, look: null }); await route.fulfill({ response: r, json: data }); });
      await p.goto(SITE);
      await appReady(p);
      const all = (await p.locator('#rack-size button').allInnerTexts()).join();
      check('an admin can show the hidden 24U rack', all === '24U,27U,33U,37U,42U', all);
    } finally { await shown.close(); }

    // ---- quick clicks on a slow connection: the parts list and the 3D view always talk about the same rack ----
    const quick = await quietContext(browser, SCREENS['desktop 1440×820']);
    try {
      const p = await quick.newPage();
      await p.goto(SITE);
      await appReady(p);
      await declineCookies(p);
      await p.route('**/*', async (route) => { await wait(900); await route.continue().catch(() => {}); });
      await p.evaluate(() => {
        const { state, lib } = window.hilViewer, wrong = window.wrongRacks = new Set();
        setInterval(() => { const own = [...lib.products.values()].find((x) => x.rack_id === state.rack)?.name; if (!document.querySelector('#parts').innerText.includes(own)) wrong.add(state.rack); }, 40);
      });
      for (const h of ['42U', '27U', '33U', '37U']) { await p.locator(`#rack-size button:text-is("${h}")`).click(); await wait(500); }
      await p.waitForFunction(() => window.hilViewer.state.rack.startsWith('rack-37u'), null, { timeout: 30000 });
      const wrong = await p.evaluate(() => [...window.wrongRacks]);
      check('quick clicks on a slow connection never mix two racks', wrong.length === 0, wrong.join(', '));
    } finally { await quick.close(); }

    // ---- cables ----
    const cables = await page.evaluate(() => {
      const { cables: { cables }, cableDraw } = window.hilViewer.state, io = cables.filter((c) => c.type === 'io'), par = cables.filter((c) => c.type === 'par');
      return { io: io.length, plugs: io.every((c) => c.plugs.length === 2), drawn: Math.max(0, ...cableDraw.group.children.filter((m) => m.name === 'IO cable plugs').map((m) => m.count)),
        par: par.length, straight: par.every((c) => c.route.every((w) => Math.abs(w.p[0]) < 230)), broken: cables.filter((c) => c.route.some((w) => w.p.some((v) => !Number.isFinite(v)))).length };
    });
    check('every IO cable has a plug at both ends', cables.io > 0 && cables.plugs && cables.drawn === cables.io * 2, JSON.stringify(cables));
    const hits = await page.evaluate(() => window.hilViewer.hits());
    check('paralleling cables run straight behind the devices and touch nothing', cables.par > 0 && cables.straight && !cables.broken && !hits.length, JSON.stringify([cables, hits]));

    // ---- a device on a shelf slides out of the rack: only a look, the setup stays as it is ----
    await page.evaluate(() => window.hilViewer.editor.load({ version: 2, rack: 'rack-42u', testbedName: 'TEST', parallel: [], items: [{ id: 's', product: 'rack-shelf-1u', carries: 'hil404', unit: 24 }, { id: 'h', product: 'hil606', unit: 20 },
      { id: 'a', product: 'rack-shelf-1u', carries: 'ait-hil-controller', unit: 28 }], connections: [{ from: 'a', to: 's', rows: [1] }] }));
    await wait(1500);
    const slide = '#sel-tools [data-do="slide"]', pick = async (id) => { await page.evaluate((i) => window.hilViewer.select(i), id); await wait(300); };
    const now = () => page.evaluate(() => { const h = window.hilViewer, s = h.state, of = (id) => Math.min(...s.layout.items.find((i) => i.id === id).parts.map((p) => p.pos[1]));
      return { door: s.door, y: ['s', 'a', 'h'].map((id) => Math.round(of(id))), setup: JSON.stringify(s.config), parts: document.querySelector('#parts').innerText, io: s.cables.cables.filter((c) => c.type === 'io').map((c) => c.lengthM.toFixed(3)).join() }; });
    await page.evaluate(() => window.hilViewer.setDoor('closed'));
    const shut = await now();
    await pick('h');
    check('a device that is not on a shelf has no slide button', !(await page.locator(slide).isVisible()));
    await pick('s');
    check('a device on a shelf has one', await page.locator(slide).isVisible());
    await page.locator(slide).click(); await wait(1200);
    const slid = await now();
    check('it slides out by itself, and a closed door opens for it', slid.y[0] === shut.y[0] - 300 && slid.y[1] === shut.y[1] && slid.y[2] === shut.y[2] && slid.door === 'open', JSON.stringify([shut.y, slid.y, slid.door]));
    check('the setup, the parts list and the cable lengths stay the same', slid.setup === shut.setup && slid.parts === shut.parts && slid.io === shut.io && shut.io.length > 0, JSON.stringify([shut.io, slid.io]));
    await page.evaluate(() => window.hilViewer.setDoor('closed')); await wait(1200);
    check('closing the door pushes the shelf back in', (await now()).y.join() === shut.y.join());

    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the rack test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** Desk mode: the menu, putting boards and controllers where the visitor wants them, and a tidy desk whatever they pick. */
export async function deskTests(browser) {
  section('The desk');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  const row = (id) => `#desk-map .dk-row:nth-last-child(${id + 1})`;             // the row of the device with this ID
  const still = () => page.waitForFunction(() => !window.hilViewer.desk.anims.size && !window.hilViewer.viewer.anim, null, { timeout: 15000 });
  const click = async (s) => { await page.locator(s).first().click(); await wait(150); await still(); };
  /** Fill a free place through its +. */
  const fill = async (place, what) => { await click(place); await page.locator('#desk-pick .prod', { hasText: what }).first().click(); await wait(150); await still(); };
  const now = () => page.evaluate(() => { const { desk } = window.hilViewer, short = (id) => id?.replace(/^hil-|-interface/g, '') ?? null;
    return { boards: desk.cfg.boards.map((b) => short(b.board)).join(' '), at: Object.fromEntries(desk.cfg.boards.map((b) => [short(b.board), b.anchor.replace(/:.*|>.*/, '')])), on: desk.cfg.boards.flatMap((b) => [...b.seats, b.partner]).filter(Boolean).length,
      devices: desk.cfg.devices.join(' '), ring: desk.cfg.ring, count: desk.cableCount, risers: desk.risers.length, bad: desk.check() }; });
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    await click('#mode [data-mode="desk"]');
    await page.waitForFunction(() => window.hilViewer.desk.built && window.hilViewer.desk.devs.length, null, { timeout: 30000 });
    await wait(1200);

    // ---- what is there at the start ----
    const first = await page.evaluate(() => { const { desk, viewer } = window.hilViewer, shown = (n) => { const o = desk.group.getObjectByName(n); return !!o && o.visible; }, v = viewer.stock, D = desk.group.getObjectByName('DeskTop');
      D.geometry.computeBoundingBox(); const b = D.geometry.boundingBox;
      return { scope: !!desk.group.getObjectByName('Oscilloscope'), sizes: shown('Dimensions'), middle: Math.abs(v.target.x - (b.min.x + b.max.x) / 2), straight: Math.abs(v.position.x - v.target.x),
        text: document.querySelector('.panel').innerText, bad: desk.check() }; });
    check('the desk starts with its sizes and without an oscilloscope', !first.scope && first.sizes, JSON.stringify([first.scope, first.sizes]));
    check('the start view looks straight at the middle of the table', first.middle < 0.01 && first.straight < 0.01, JSON.stringify([first.middle, first.straight]));
    check('nothing on the desk overlaps or hangs over the edge', !first.bad.length, first.bad.join('; '));
    check('the desk menu has no monitor switch, no HILCore choice and no list of rows', !GONE.test(first.text) && !/rows, top to bottom/i.test(first.text));
    check('the table is empty but for the setup: no spare parts, no mats', await page.evaluate(() => window.hilViewer.desk.objs.size === 0 && !window.hilViewer.desk.group.getObjectByName('Mat')));

    // ---- the View menu ----
    await click('#view-btn');
    check('the View menu has the ticks of the desk, not the doors of the rack', await page.locator('#desk-show-io').isVisible() && await page.locator('#show-dims').isVisible() && await page.locator('#door').isHidden() && await page.locator('#show-desk').isHidden());
    const sizes = () => page.evaluate(() => { const { desk, state, hc } = window.hilViewer, of = (d) => (d?.group.visible ? d.texts() : []); return { desk: of(desk.dims), hc: of(hc.dims), rack: state.showDims }; });
    const on = await sizes();
    check('the size of the table is shown', on.desk.length === 3 && on.desk.every((t) => / mm$/.test(t)), JSON.stringify(on));
    await page.locator('#units [data-unit="in"]').click();
    check('it follows the units, and the side doors of the rack stay out of the menu', (await sizes()).desk.every((t) => / in$/.test(t)) && await page.locator('#sides-row').isHidden());
    await page.locator('#units [data-unit="mm"]').click();
    await page.locator('#show-dims').click();
    await click('#mode [data-mode="hilconnect"]');
    await page.waitForFunction(() => window.hilViewer.hc.dims, null, { timeout: 30000 });
    const off = await sizes();
    check('"Dimensions" is one tick for the desk, the rack and the HIL Connect: off', !off.desk.length && !off.hc.length && !off.rack, JSON.stringify(off));
    await click('#view-btn');
    check('the HIL Connect has a View menu with the dimensions and the units only', await page.evaluate(() => [...document.querySelectorAll('#view-menu input, #view-menu .seg')].filter((e) => e.offsetParent).map((e) => e.id).join()) === 'show-dims,units');
    await page.locator('#show-dims').click();
    const back = await sizes();
    check('and on again, for all three', back.desk.length === 3 && back.rack && back.hc.join() === 'Width 482 mm,Depth 354 mm,Height 278 mm', JSON.stringify(back));
    await page.keyboard.press('Escape');
    await click('#mode [data-mode="desk"]');

    // ---- a board goes where the visitor says, and never throws another one out ----
    for (let i = 0; i < 2; i++) await click('#desk-count-plus');
    await fill(`${row(1)} .free`, 'Type-B');
    let s = await now();
    check('a board goes to the device whose + was clicked', s.at['ds-type-b'] === '1' && Object.keys(s.at).length === 1, JSON.stringify(s.at));
    await fill(`${row(1)} .dk-seats .free`, 'MicroLabBox');
    await fill(`${row(0)} .free`, 'DSP');
    await fill(`${row(0)} .dk-seats .free`, 'control');
    s = await now();
    check('a second board and two controllers find their places, the first board stays', s.at['ds-type-b'] === '1' && s.at['ti-dsp-180'] === '0' && s.on === 2, JSON.stringify([s.at, s.on]));
    check('a tall card under another device brings a riser, and nothing touches', s.risers > 0 && !s.bad.length, JSON.stringify([s.risers, s.bad]));
    check('every pin of the harness has a cable of its own', s.count.bnc === 32 && s.count.subd > 0, JSON.stringify(s.count));
    const parts = await page.locator('#parts').innerText();
    check('the riser is no product, and there are no IO cables on the desk', !/riser|wood/i.test(parts) && !/IO cable/i.test(parts));
    // the board of a device, taken for another: both keep their places on the desk
    await click(`${row(0)} .part`);
    await click('#desk-sel button:has-text("Move")');
    check('a picked up board shows its places in green, and says which one it would trade with', await page.locator('#desk-map .ok').count() === 2 && /trade places/.test(await page.locator(`${row(1)} .ok`).innerText()));
    await click(`${row(1)} .ok`);
    s = await now();
    check('two boards trade places, with what is on them', s.at['ds-type-b'] === '0' && s.at['ti-dsp-180'] === '1' && s.on === 2 && !s.bad.length, JSON.stringify(s));
    await page.keyboard.press('ArrowUp'); await wait(150); await still();
    check('the arrow keys move the selected board', (await now()).at['ti-dsp-180'] === '2');
    const card = await page.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), c = r('#desk-sel'); return { overView: c.width > 0 && c.right <= r('.panel').left, open: !document.querySelector('#desk-details').hidden, text: document.querySelector('#desk-sel').innerText }; });
    await click('#desk-sel .sel-head');
    const facts = await page.locator('#desk-details').innerText();
    await click('#desk-sel .sel-head');
    check('the selected board is a card over the 3D view, and its details open with a click', card.overView && !card.open && /HIL404|HIL606|HIL506|HIL101/.test(card.text) && /Part number/.test(facts) && /Works with/.test(facts), JSON.stringify([card, facts]));
    const from = await page.locator(`${row(2)} .part`).first().boundingBox(), to = await page.locator(`${row(1)} .free`).first().boundingBox();
    await page.mouse.move(from.x + 20, from.y + 20); await page.mouse.down(); await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 }); await page.mouse.move(to.x + 40, to.y + 25, { steps: 5 }); await page.mouse.up();
    await wait(150); await still();
    check('a board can be dragged to another device', (await now()).at['ti-dsp-180'] === '1');
    // and in the 3D view: pick it up (it is still selected), then click a green box
    await click('#desk-sel button:has-text("Move")');
    await wait(700);
    const box = await page.evaluate(() => { const { desk, viewer } = window.hilViewer, i = desk.spots.findIndex((s) => s.device === 2), p = desk.spotBoxes[i].userData.place.getCenter(viewer.controls.target.clone());
      p.project(viewer.camera); const r = viewer.renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height }; });
    check('while a board is in hand, a line on the picture says what to do', await page.locator('#desk-bar').isVisible());
    await page.mouse.click(box.x, box.y); await wait(150); await still();
    check('a click on a green box puts it there', (await now()).at['ti-dsp-180'] === '2');

    // ---- the same board as often as there is room ----
    await click('#desk-clear');
    for (const d of [0, 1]) { await fill(`${row(d)} .free`, 'Type-B'); await fill(`${row(d)} .dk-seats .free`, 'MicroLabBox'); }
    s = await now();
    check('the same board and the same controller can be used again', s.boards === 'ds-type-b ds-type-b' && s.on === 2 && !s.bad.length, JSON.stringify(s));
    await click(`${row(1)} .part`);
    await click('#sel-tools button[data-do="copy"]');
    s = await now();
    check('Copy puts the board there once more, with its controller', s.boards === 'ds-type-b ds-type-b ds-type-b' && s.on === 3 && !s.bad.length, JSON.stringify(s));
    check('the parts list counts them', /Type-B[^\n]*\n?\s*3/.test((await page.locator('#parts').innerText()).replace(/\t/g, '\n')));
    await click(`${row(0)} .part`);
    await click('#desk-sel button:has-text("Change")');
    await page.locator('#desk-pick .prod', { hasText: 'Breakout' }).click(); await wait(150); await still();
    check('Change puts another board on that place only', (await now()).boards.split(' ').sort().join(' ') === 'breakout-board ds-type-b ds-type-b', (await now()).boards);
    await click('#desk-clear');
    await fill(`${row(1)} .free`, 'Type-A');
    await page.keyboard.press('Delete'); await wait(150); await still();
    check('Delete takes the selected board off', !Object.keys((await now()).at).length);
    await click('#desk-undo');
    check('and undo brought it back', Object.keys((await now()).at).length === 1);

    // ---- the ring ----
    await click('#desk-ring');
    s = await now();
    check('three devices in a ring have three paralleling cables', s.ring && s.count.par === 3, JSON.stringify(s.count));
    await click('#desk-count-minus');
    s = await now();
    check('two devices need only one', s.ring && s.count.par === 1, JSON.stringify(s.count));

    // ---- a board that uses more channels than its HIL device has ----
    const few = async (model) => { await page.evaluate(async (m) => { await window.hilViewer.desk.apply({ devices: [m], boards: [{ board: 'hil-ti-ugrid-launchpad-interface', anchor: `0:${m === 'hil606' ? 'front_row_lower' : 'front_row'}` }] }); }, model); await still(); return page.locator('#desk-few').isVisible().then(async (v) => (v ? page.locator('#desk-few').innerText() : '')); };
    const at404 = await few('hil404'), at606 = await few('hil606');
    check('a board that needs 32 analog outputs says on a HIL404 that not all channels will work, and nothing on a HIL606', /^Not all channels will work: the .*goes up to AO32, the HIL404 has only 16 AO\.$/.test(at404) && at606 === '', JSON.stringify([at404, at606]));
    await page.evaluate(() => window.hilViewer.desk.apply({ devices: ['hil404', 'hil404'], ring: true, boards: [{ board: 'hil-ds-interface-type-a', anchor: '1:front_row' }] })); await still();

    // ---- a device with two IO rows takes two boards ----
    await click('#desk-hil [data-hil="hil606"]');
    check('on a HIL606 the board moves to the lower IO row, and each device shows a place for two boards', await page.evaluate(() => window.hilViewer.desk.cfg.boards.length === 1 && [...window.hilViewer.desk.plan.wire.values()].every((w) => /lower/.test(w.row) && !w.cabled)) && await page.locator('#desk-map .dk-line').count() === 4);
    await fill(`${row(1)} .dk-line > .free`, 'Breakout');
    s = await now();
    check('a + on a HIL606 adds a second board, and the first one stays', s.boards.split(' ').length === 2 && Object.values(s.at).join() === '1,1' && !s.bad.length, JSON.stringify(s));

    // ---- no mess, whatever stands on whatever: every pair of boards with their controllers, and four high ----
    const mess = await page.evaluate(async () => {
      const { desk } = window.hilViewer, { data } = desk, bad = new Set(); let n = 0;
      const seat = (b) => ({ board: b, seats: (desk.lib.desc(b).seat_anchors ?? []).map((s) => s.accepts?.find((c) => data.controllers.includes(c)) ?? null), partner: data.onBoard.find((p) => p.board === b && !p.seat)?.controller ?? null });
      const run = async (model, list) => { await desk.apply({ devices: list.map(() => model), ring: true, boards: list.map((b, i) => ({ ...seat(b), anchor: `${i}:${/606/.test(model) ? 'front_row_lower' : 'front_row'}` })) }, false); n++;
        if (desk.cfg.boards.length !== list.length) bad.add(`${list.join('+')}: a board is missing`); for (const m of desk.check()) bad.add(`${model} ${list.join('+')}: ${m}`); };
      const B = data.boards, tall = B.filter((b) => /type-|180/.test(b));
      for (const model of ['hil404', 'hil606']) for (const a of B) for (const b of B) await run(model, [a, b]);
      for (let k = 0; k < tall.length; k++) { await run('hil404', [...tall.slice(k), ...tall.slice(0, k)]); await run('hil606', Array(4).fill(tall[k])); }
      await desk.apply({ devices: ['hil404'], boards: [] }, false);
      return { n, bad: [...bad].slice(0, 5) };
    });
    check(`nothing cuts into anything and no cable goes through anything, in ${mess.n} setups`, mess.n > 80 && !mess.bad.length, mess.bad.join('; '));

    // ---- an earlier setup still opens ----
    const old = await page.evaluate(async () => { const { desk } = window.hilViewer; await desk.apply({ devices: ['hil606', 'hil606'], cluster: true, boards: [{ board: 'hil-ds-interface-type-b', anchor: '1:front_row_upper', mode: 'desk', seats: [], partner: null }, { board: 'hil-breakout-board', anchor: '0:front_row_lower', mode: 'plug', seats: [] }] }, false); return desk.cfg; });
    check('a setup saved before still opens: its cable, its boards and the ring', old.ring && old.boards.length === 2 && old.boards.some((b) => b.anchor === '1:front_row_upper'), JSON.stringify(old));

    await click('#mode [data-mode="rack"]');
    await wait(800);
    check('back in the rack its View menu and its strip are there', await page.locator('#tour-map .label').innerText() === '2D view' && await page.evaluate(() => !document.querySelector('#door').hidden && document.querySelector('#desk-show-io').closest('label').hidden));
    // ---- what the visitor brings: the same line for one HIL device, which goes to the laptop by USB, and for more ----
    const brings = await page.evaluate(async () => { const { desk } = window.hilViewer, out = {};
      for (const [k, devices] of Object.entries({ one: ['hil404'], two: ['hil404', 'hil404'] })) { await desk.load({ devices, ring: false, boards: [] }); out[k] = [...document.querySelectorAll('#parts tr')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()); }
      return out; });
    check('the parts list of a desk says once that switch and cables are not included, and names no USB cable', Object.values(brings).every((l) => l.filter((t) => t === '– Network switch, ethernet, USB and power cables are not included –').length === 1 && !l.some((t) => /USB cable/.test(t))), JSON.stringify(brings));
    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the desk test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** Saving a desk setup and sharing its link, the table that grows, products an admin added, and both IO rows of a HIL606. */
export async function deskSavingTests(browser) {
  section('Saving a desk setup, and a table that grows');
  const screen = SCREENS['desktop 1440×820'], ctx = await quietContext(browser, { ...screen, permissions: ['clipboard-read', 'clipboard-write'] });
  const errors = [], A = 'TEST desk A', B = 'TEST desk B', at = (q = '', hash = '#desk') => SITE + q + hash;
  const open = async (c, url) => { const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url); await appReady(p); await declineCookies(p); await p.waitForFunction(() => window.hilViewer.desk.devs.length && window.hilViewer.desk.plan, null, { timeout: 30000 }); return p; };
  const state = (p) => p.evaluate(() => { const c = window.hilViewer.desk.cfg; return { name: c.name, devices: c.devices.join(' '), boards: JSON.stringify(c.boards) }; });
  const still = (p) => p.waitForFunction(() => !window.hilViewer.desk.anims.size, null, { timeout: 15000 });
  // the first row of the stack with this many of `board`, each with its unit; the size of the table; what the desk finds wrong
  const fill = (p, model, board, unit, n) => p.evaluate(async ([m, b, u, n]) => { const { desk } = window.hilViewer, M = { lower: 'front_row_lower', upper: 'front_row_upper', one: 'front_row' };
    const two = n > 4, rows = two ? [M.lower, M.upper] : [/606/.test(m) ? M.lower : M.one];
    await desk.apply({ devices: [m, m, m, m], boards: rows.flatMap((r) => [0, 1, 2, 3].map((i) => ({ board: b, anchor: `${i}:${r}`, seats: [], partner: u }))).slice(0, n) }, false);
    const R = desk.room; return { n: desk.cfg.boards.filter((x) => x.partner).length, wide: +(R.X1 - R.X0).toFixed(3), deep: +(R.Z1 - R.Z0).toFixed(3), bad: desk.check(), io: desk.cableItems().reduce((s, x) => s + x.qty, 0), cabled: desk.plan.runs.length }; }, [model, board, unit, n]);
  try {
    const page = await open(ctx, at());
    const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#desk-save-msg').textContent), re, { timeout: 10000 });
    const named = (n) => page.waitForFunction((x) => window.hilViewer.desk.cfg.name === x, n, { timeout: 10000 });
    const save = async (n) => { await page.locator('#desk-name').fill(n); await page.locator('#desk-keep').click(); };
    check('with nothing saved there is no list of saved setups', await page.locator('#desk-open').isHidden() && await page.locator('#desk-manage').isHidden());
    await page.locator('#desk-keep').click();
    await said('name first');
    await page.locator('#desk-map .dk-front .free').first().click();
    await page.locator('#desk-pick .prod', { hasText: 'Type-B' }).click(); await wait(200); await still(page);
    await save(A); await said('Saved');
    const first = await state(page);
    check('a desk setup is saved under its name', first.name === A && (await page.locator('#desk-open optgroup option').allInnerTexts()).join() === A && await page.locator('#desk-open').inputValue() === A);
    await page.locator('#desk-count-plus').click(); await wait(300); await still(page);
    check('a change makes it a custom setup, with a custom name', (await state(page)).name === 'Custom desk setup' && await page.locator('#desk-open').inputValue() === '');
    await save(A);
    check('saving the opened setup again asks nothing', await said('Saved').then(() => true, () => false));
    await page.locator('#desk-clear').click(); await wait(300); await still(page);
    await save(A);
    await page.locator('#desk-replace').waitFor({ timeout: 10000 });
    await page.locator('#desk-replace-no').click();
    await save(B); await said('Saved');
    await page.locator('#desk-open').selectOption(A); await named(A);
    const back = await state(page);
    check('an empty desk asks before it replaces a saved setup, and Cancel keeps that one', back.boards === first.boards && back.devices === 'hil404 hil404', JSON.stringify(back));
    await page.locator('#desk-manage summary').click();
    const line = (n) => page.locator('#desk-saved .saved-row', { hasText: n });
    await line(A).locator('button', { hasText: 'Rename' }).click();
    await page.locator('#desk-saved .rename input').fill('TEST desk C');
    await page.locator('#desk-saved .rename button', { hasText: 'Save' }).click();
    check('renaming the open setup renames it on the desk too', await named('TEST desk C').then(() => true, () => false));
    await line(B).locator('button', { hasText: 'Delete' }).click();
    await page.locator('#desk-saved button', { hasText: 'Yes, delete' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#desk-open optgroup option').length === 1, null, { timeout: 10000 }).catch(() => {});
    check('a saved setup can be deleted', (await page.locator('#desk-open optgroup option').allInnerTexts()).join() === 'TEST desk C');
    await page.locator('#desk-link').click(); await said('Link copied');
    const link = await page.evaluate(() => navigator.clipboard.readText()), mine = await state(page);
    const other = await quietContext(browser, screen), there = await open(other, link);
    await there.waitForFunction(() => window.hilViewer.desk.cfg.name === 'TEST desk C', null, { timeout: 15000 }).catch(() => {});
    check('the link opens the same desk in another browser, name included, and nothing is saved there', JSON.stringify(await state(there)) === JSON.stringify(mine) && await there.locator('#desk-open').isHidden(), JSON.stringify([await state(there), mine]));
    await other.close();
    check('saved racks and saved desks are kept apart', await page.locator('#ed-open option', { hasText: 'TEST desk' }).count() === 0);

    // ---- the table gets deeper, never wider ----
    const none = await fill(page, 'hil404', 'hil-ds-interface-type-b', null, 1), four = await fill(page, 'hil404', 'hil-ds-interface-type-b', 'dspace-microlabbox-top-panel-bnc', 4);
    check('four big units: the table gets deeper and not wider, and nothing touches', four.n === 4 && four.deep > none.deep && four.wide === none.wide && !four.bad.length, JSON.stringify([none, four]));
    check('the start view shows the whole table, however deep', await page.evaluate(() => { const { viewer, desk } = window.hilViewer, R = desk.room; viewer.reset(false); viewer.camera.updateMatrixWorld(); return [R.X0, R.X1].every((x) => [R.Z0, R.Z1].every((z) => { const p = viewer.controls.target.clone().set(x, R.TOP, z).project(viewer.camera); return Math.abs(p.x) < 1.001 && Math.abs(p.y) < 1.001; })); }));
    check('a HIL404 has one IO row and takes one board', await page.evaluate(async () => { const { desk } = window.hilViewer; await desk.apply({ devices: ['hil404'], boards: [1, 2].map(() => ({ board: 'hil-breakout-board', anchor: '0:front_row' })) }, false); return desk.cfg.boards.length; }) === 1);

    // ---- both IO rows, and a board and a unit that an admin added ----
    const extra = await quietContext(browser, screen);
    await extra.route(/api\/(index\.php\/)?catalog(\?|$|\/$)/, async (r) => { const res = await r.fetch(), d = await res.json(), rows = Array.isArray(d) ? d : d.products;
      const add = (id, base) => rows.push({ id, name: `TEST ${id}`, sku: null, visible: true, look: { base, name: `TEST ${id}` } });
      add('test-board', 'hil-ds-interface-type-b'); add('test-unit', 'dspace-microlabbox-top-panel-bnc');
      await r.fulfill({ response: res, json: d }); });
    const p2 = await open(extra, at());
    const eight = await fill(p2, 'hil606', 'hil-ds-interface-type-b', 'dspace-microlabbox-top-panel-bnc', 8);
    check('eight big units on four HIL606: only deeper, and nothing touches', eight.n === 8 && eight.wide === none.wide && eight.deep > four.deep && eight.deep < 2.2 && !eight.bad.length, JSON.stringify(eight));
    check('of two tall boards on one HIL606 one stands on the table with an IO cable', eight.cabled === 4, JSON.stringify(eight.cabled));
    const pairs = await p2.evaluate(async () => { const { desk } = window.hilViewer, { data } = desk, bad = new Set(), out = {}; let n = 0;
      const B = data.boards.filter((b) => !/^(test|added)-/.test(b)), part = (b) => ({ board: b, seats: (desk.lib.desc(b).seat_anchors ?? []).map((s) => s.accepts?.find((c) => data.controllers.includes(c)) ?? null), partner: data.onBoard.find((p) => p.board === b && !p.seat)?.controller ?? null });
      for (const a of B) for (const b of B) { await desk.apply({ devices: ['hil606', 'hil606'], boards: [{ ...part(a), anchor: '0:front_row_lower' }, { ...part(b), anchor: '0:front_row_upper' }, { ...part(b), anchor: '1:front_row_lower' }] }, false); n++;
        if (desk.cfg.boards.length < 3) bad.add(`${a}+${b}: a board is missing`); for (const m of desk.check()) bad.add(`${a}+${b}: ${m}`);
        out[`${a}+${b}`] = [desk.plan.runs.length, desk.cableItems().filter((x) => /io-cable/.test(x.product)).length]; }
      return { n, bad: [...bad].slice(0, 5), flat: out['hil-breakout-board+hil-ti-launchpad-interface'], tall: out['hil-ti-dsp-180-interface+hil-ti-dsp-180-interface'] }; });
    check(`two boards on one HIL606 find their rows by themselves, in ${pairs.n} pairs, and nothing touches`, pairs.n === 64 && !pairs.bad.length, pairs.bad.join('; '));
    check('an IO cable comes only when there is no other way, and then it is in the parts list', pairs.flat?.[0] === 0 && pairs.tall?.[0] === 1 && pairs.tall[1] === 1, JSON.stringify([pairs.flat, pairs.tall]));
    const added = await fill(p2, 'hil606', 'test-board', 'test-unit', 8);
    check('a board and a unit that an admin added stand on the desk like any other', added.n === 8 && !added.bad.length, JSON.stringify(added));
    await extra.close();
    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the desk saving test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** How the cables run, what connects to what, and what a setup still needs. */
export async function cableTests(browser) {
  section('Cables, and what goes with what');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = async (s) => { await page.locator(s).click(); await wait(800); };
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    // ---- the ribbons of a HIL device never cross: the unit above it gets the upper IO row, the unit below the lower one ----
    /** Every HIL device with a unit above and a unit below it: which IO row each of the two got in the picture. */
    const ioRows = () => page.evaluate(() => { const { layout, cables } = window.hilViewer.state, at = new Map(layout.items.map((i) => [i.id, i.unit])), out = {};
      for (const c of cables.cables) if (c.type === 'io') (out[c.from] ??= new Set()).add(`${at.get(c.to) > at.get(c.from) ? 'above' : 'below'}:${c.row}`);
      return Object.values(out).map((s) => [...s].sort().join(' ')).filter((t) => /above.*below/.test(t)); });
    // a deep unit whose file gives only its outer size: the ribbons behind it have to go around it, not through it
    await page.evaluate(() => window.hilViewer.editor.load({ version: 2, rack: 'rack-42u-80', testbedName: 'TEST', parallel: [], connections: [{ from: 'u', to: 'h', rows: [1] }],
      items: [{ id: 'h', product: 'hil606', unit: 25 }, { id: 'x', product: 'programmable-power-supply-3-channel', unit: 16 }, { id: 'u', product: 'epc-power-pd-cab-hil-compatible-device', unit: 10 }] }));
    await wait(2500);
    const around = await page.evaluate(() => { const { layout, cables } = window.hilViewer.state, x = layout.items.find((i) => i.id === 'x'), z = x.parts[0].pos[2], d = window.hilViewer.lib.desc(x.parts[0].model).dimensions_mm;
      const run = cables.cables.filter((c) => c.type === 'io').map((c) => c.route.filter((w) => w.p[1] > 0 && Math.abs(w.p[2] - z - 22) < 60).map((w) => w.p[1]));
      return { back: d.depth_overall - d.front_projection, run: run.map((l) => Math.round(Math.min(...l))) }; });
    check('the IO cables of an EPC Power unit go around a deep power supply', around.run.length === 2 && around.run.every((y) => Number.isFinite(y) && y > around.back), JSON.stringify(around));
    const ready = await page.locator('#ed-open optgroup').first().locator('option').evaluateAll((l) => l.map((o) => o.value));
    for (const key of ready) {
      await page.locator('#ed-open').selectOption(key);
      await wait(1500);
      // in some racks both units hang below the HIL device, so there is nothing to cross
      const got = await ioRows(), io = await page.evaluate(() => window.hilViewer.state.cables.cables.filter((c) => c.type === 'io').length);
      check(`no crossed cables in the ready-made rack "${key}"`, io > 0 && got.every((t) => t === 'above:2 below:1'), JSON.stringify([io, got]));
      const sides = await page.evaluate(() => window.hilViewer.state.cables.cables.filter((c) => c.type === 'io' && c.route.some((w) => Math.sign(w.p[0]) !== Math.sign(c.route[0].p[0]))).map((c) => c.label));
      check(`no IO cable changes sides in "${key}"`, !sides.length, sides.join('; '));
      const hits = await page.evaluate(() => window.hilViewer.hits());
      check(`no cable runs through anything in "${key}"`, !hits.length, hits.join('; '));
    }
    // a cable can only stay on its side when every model has analog on the left and digital on the right, seen from the front, also at its back
    const swapped = await page.evaluate(async () => { const { lib } = window.hilViewer, out = []; let seen = 0;
      for (const id of new Set([...lib.products.values()].map((p) => p.model).filter(Boolean))) { const d = await lib.loadDesc(id);
        for (const p of [...d?.front_ports ?? [], ...d?.back_ports ?? []]) { const kind = /^Conn_(Analog|Digital)/.exec(p.name)?.[1]; if (kind) { seen++; if ((kind === 'Analog') !== p.center_mm.x < 0) out.push(`${id} ${p.name}`); } } }
      return { seen, out }; });
    check('every model has its analog IO on the left and its digital IO on the right', swapped.seen > 20 && !swapped.out.length, JSON.stringify(swapped));

    const old = await page.evaluate(() => { const { lib } = window.hilViewer; return /HIL(602|604|402)/.test(JSON.stringify([lib.details, lib.rules, [...lib.products.values()]])); });
    check('HIL devices that are no longer sold are named nowhere', !old);
    // the ABB drawer is only a part: it needs the HIL Compatible unit, which works alone. No cable is drawn between them
    const alone = async (...ids) => { await page.evaluate((l) => window.hilViewer.editor.load({ version: 2, rack: 'rack-42u', testbedName: 'TEST', parallel: [], connections: [], items: l.map((product, i) => ({ id: `t${i}`, product, unit: 1 + i * 8 })) }), ids); await wait(900);
      return page.evaluate(() => [document.querySelector('#ed-advice')?.innerText ?? '', window.hilViewer.state.cables.cables.length]); };
    const drawer = await alone('abb-drivelab-acs880-drawer'), unit = await alone('abb-drivelab-acs880-hil-compatible-device'), both = await alone('abb-drivelab-acs880-drawer', 'abb-drivelab-acs880-hil-compatible-device');
    check('the ABB drawer asks for the ABB HIL Compatible unit, and not the other way round', /also needs ABB DriveLab ACS880 HIL Compatible Device/.test(drawer[0]) && !/also needs/.test(unit[0]) && !/also needs/.test(both[0]) && both[1] === 0, JSON.stringify([drawer, unit, both]));

    // ---- cables come by themselves, and the cable button changes them ----
    const add = async (what) => {
      await page.locator('#ed-search').fill(what);
      await page.locator('#ed-products li', { hasText: what }).first().locator('.prod-add').click();
      await wait(1300);
    };
    const links = () => page.evaluate(() => { const c = window.hilViewer.state.config, of = (id) => { const i = c.items.find((x) => x.id === id); return `${i.configuration ?? i.product}@${i.unit}`; };
      return { io: c.connections.map((k) => `${of(k.from)} > ${of(k.to)}`).sort().join(', '), par: c.parallel.map((ch) => ch.map(of).join(' > ')).join(', '),
        list: document.querySelector('#ed-links').innerText, note: document.querySelector('#ed-products .prod-note')?.innerText ?? '' }; });
    // where to click in the 3D view for the unit at this rack unit: near its right edge, beside the ribbons
    const clickUnit = async (unit) => {
      const p = await page.evaluate((u) => { const h = window.hilViewer, v = h.viewer, id = h.state.config.items.find((i) => i.unit === u).id, b = h.state.items.boxes.get(h.state.layout.items.find((i) => i.id === id).index);
        const q = b.getCenter(v.camera.position.clone()); q.x += 0.13; q.z = 0; q.project(v.camera); const r = v.renderer.domElement.getBoundingClientRect(); return { x: r.left + (q.x * 0.5 + 0.5) * r.width, y: r.top + (-q.y * 0.5 + 0.5) * r.height }; }, unit);
      await page.mouse.click(p.x, p.y);
      await wait(1000);
    };
    await click('#ed-new');
    await add('Universal HIL Connect');
    let l = await links();
    check('a HIL Connect alone in the rack waits for a HIL device, and the Cables list says so', !l.io && /No cable yet/.test(l.list), JSON.stringify(l));
    await add('HIL606');
    l = await links();
    check('a new HIL device takes the unit that waits', l.io === 'universal@1 > hil606@7', JSON.stringify(l));
    await add('BMS HIL Connect');
    await add('HIL606');
    l = await links();
    check('a new HIL Connect goes to the nearest HIL device with a free row', l.io === 'bms@9 > hil606@7, universal@1 > hil606@7', JSON.stringify(l));
    check('the unit above takes the upper row, although it came second', (await ioRows()).join() === 'above:2 below:1' && /Universal[^]*IO row 1 [^]*BMS[^]*IO row 2 /.test(l.list), JSON.stringify([await ioRows(), l.list]));
    await page.locator('#ed-undo').click(); await page.locator('#ed-undo').click(); await wait(900);
    check('one undo takes back the unit together with its cable', (await links()).io === 'universal@1 > hil606@7');
    await page.locator('#ed-redo').click(); await page.locator('#ed-redo').click(); await wait(900);

    await page.locator('#ed-map .unit', { hasText: 'Universal HIL Connect' }).click(); await wait(900);
    await page.locator('#sel-tools button[data-do="cable"]').click(); await wait(1200);
    const green = await page.evaluate(() => [...document.querySelectorAll('#ed-map .unit.ok')].map((b) => b.innerText.replace(/\s+/g, ' ')));
    check('the cable button shows what fits: the HIL device with a free row', green.join() === 'HIL606 U15–16' && await page.locator('#link-bar').isVisible(), green.join());
    await clickUnit(7);
    check('a unit that does not fit is refused, and the choice stays open', await page.locator('#link-bar').isVisible() && (await links()).io.includes('universal@1 > hil606@7'), await page.locator('#link-bar').innerText().catch(() => ''));
    await clickUnit(15);
    l = await links();
    check('a click on the green unit in the 3D view moves the cable there', l.io === 'bms@9 > hil606@7, universal@1 > hil606@15' && !(await page.locator('#link-bar').isVisible()), JSON.stringify(l));
    await page.locator('#ed-map .unit', { hasText: 'U15' }).click(); await wait(900);
    await page.locator('#sel-tools button[data-do="cable"]').click(); await wait(900);
    await page.keyboard.press('Escape');
    check('Esc stops connecting', !(await page.locator('#link-bar').isVisible()) && await page.locator('#ed-map .unit.ok').count() === 0);
    await page.locator('#sel-tools button[data-do="cable"]').click(); await wait(900);
    await page.locator('#ed-map .unit', { hasText: 'U7' }).click(); await wait(1000);
    l = await links();
    check('two HIL devices are joined with a paralleling cable, picked in the rack strip', l.par === 'hil606@15 > hil606@7', JSON.stringify(l));
    await page.locator('#ed-links li', { hasText: 'BMS HIL Connect' }).locator('button.row-btn').click(); await wait(600);
    check('a click on a cable in the list lights it up, both ribbons', await page.evaluate(() => { const s = window.hilViewer.state; return s.cableGroup.length === 2 && s.cableGroup.every((i) => s.cables.cables[i].type === 'io') && s.selectedCable != null; }));
    // red is for a selected cable only. What has nothing to do with the selected cable or unit steps back into the shade, its plugs included
    const looks = () => page.evaluate(() => {
      const { state } = window.hilViewer, D = state.cableDraw, c = state.cables.cables, unit = new Map(state.layout.items.map((i) => [i.index, i.id])), lit = new Set();
      const box = state.items.group.children.filter((m) => m.isInstancedMesh), a = [];
      for (const m of box) m.userData.items.forEach((x, i) => { if (m.instanceColor.array[i * 3] === 1) lit.add(unit.get(x)); });
      const hot = D.meshes.flatMap((m, i) => (m.material.emissive.getHex() ? [i] : [])), full = D.meshes.flatMap((m, i) => (m.material.emissive.getHex() || Math.max(...m.material.color.toArray()) > 0.5 ? [i] : []));
      for (const m of D.group.children.filter((x) => x.name === 'IO cable plugs')) m.userData.cables.forEach((x, i) => { if ((m.instanceColor.array[i * 3] === 1) !== full.includes(x)) a.push(x); });
      const joined = hot.length ? hot : c.flatMap((x, i) => (x.ends.includes(state.selectedId) ? [i] : [])), ends = [...new Set([...(hot.length ? [] : [state.selectedId]), ...joined.flatMap((i) => c[i].ends.filter(Boolean))])];
      const boxes = window.hilViewer.viewer.scene.children.filter((o) => o.userData.show && o.visible).length;       // the red boxes around units
      return { hot: hot.length, group: state.selectedCable == null ? 0 : state.cableGroup.length, cables: full.join() === joined.join(), units: [...lit].sort().join() === ends.sort().join(), plugs: !a.length, shaded: c.length - full.length, boxes, lit: lit.size };
    });
    const cableLook = await looks();
    check('a selected cable is red, its units keep their colours without a red box, the rest is in the shade', cableLook.boxes === 0 && cableLook.hot > 0 && cableLook.hot === cableLook.group && cableLook.cables && cableLook.units && cableLook.plugs, JSON.stringify(cableLook));
    await page.evaluate(() => { const { state, select } = window.hilViewer; select(state.cables.cables.find((c) => c.type === 'io').ends[0]); });
    const unitLook = await looks();
    check('a selected unit has the only red box: its cables and the units they go to keep their colours, the others are in the shade', unitLook.boxes === 1 && unitLook.lit > 1 && unitLook.hot === 0 && unitLook.cables && unitLook.units && unitLook.plugs, JSON.stringify(unitLook));
    await page.locator('#ed-links li', { hasText: 'BMS HIL Connect' }).locator('button.rm').click(); await wait(900);
    await add('HIL606');
    l = await links();
    check('a cable the visitor took off does not come back by itself', l.io === 'universal@1 > hil606@15' && /No cable yet/.test(l.list), JSON.stringify(l));

    // ---- a unit whose cards need more channels than the HIL device has ----
    const said = () => page.locator('#link-bar').innerText().catch(() => '');
    await click('#ed-new');
    await add('HIL404');
    await add('Universal HIL Connect');
    l = await links();
    check('a HIL Connect with 32 analog outputs is connected to a HIL404, and the list says that not all channels will work', /^universal@\d+ > rack-shelf-1u@1$/.test(l.io) && /Not all channels will work: the cards go up to AO32, the HIL404 has only 16 AO/.test(l.list), JSON.stringify(l));
    await click('#ed-new');
    await add('HIL101');
    await add('BMS HIL Connect');
    l = await links();
    check('one that needs fewer is connected to a HIL101 without that line', /^bms@\d+ > rack-shelf-1u@1$/.test(l.io) && !/Not all channels/.test(l.list), JSON.stringify(l));
    await click('#ed-new');
    await add('HIL606');
    await add('HIL404');
    await add('Universal HIL Connect');
    l = await links();
    check('it goes to the HIL device with enough channels, also when another one is nearer', /^universal@\d+ > hil606@1$/.test(l.io) && !/Not all channels/.test(l.list), JSON.stringify(l));

    // ---- three HIL devices are a ring at first, and the visitor can open it; setups saved before get it as well ----
    const load = async (cfg) => { await page.evaluate((c) => window.hilViewer.editor.load({ version: 2, rack: 'rack-42u', testbedName: 'TEST', parallel: [], connections: [], ...c }), cfg); await wait(1500); };
    const trio = ['a', 'b', 'c'].map((id, i) => ({ id, product: 'hil606', unit: 1 + i * 6 })), par = () => page.evaluate(() => window.hilViewer.state.cables.cables.filter((c) => c.type === 'par').length);
    await load({ items: trio, parallel: [['a', 'b', 'c']], cables: { rings: [] } });
    const ring = page.locator('#ed-links .ring input'), closed = [await par(), await ring.isChecked()];
    await ring.click(); await wait(1200);
    check('three paralleled HIL devices have three cables, and two when the visitor opens the ring', closed.join() === '3,true' && await par() === 2 && !(await ring.isChecked()), JSON.stringify([closed, await par()]));
    // each paralleling cable comes off alone, like an IO cable, and the cable button puts one back
    await load({ items: trio, parallel: [['a', 'b', 'c']] });
    const pairs = () => page.evaluate(() => window.hilViewer.state.cables.cables.filter((c) => c.type === 'par').map((c) => [...c.ends].sort().join('')).sort().join()), parRows = page.locator('#ed-links li', { hasText: 'Paralleling' });
    const steps = [await pairs(), await parRows.count()];
    await parRows.first().locator('button.rm').click(); await wait(1200);
    steps.push(await pairs(), await ring.isChecked());
    await page.evaluate(() => { const { state, selectCable } = window.hilViewer; selectCable(state.cables.cables.findIndex((c) => c.type === 'par' && c.ends.includes('b'))); });
    await page.locator('#sel-actions button', { hasText: 'Remove this cable' }).click(); await wait(1200);
    steps.push(await pairs(), await ring.count());
    check('each paralleling cable has a row and comes off alone, and some HIL devices can stay joined', steps.join(' ') === 'ab,ac,bc 3 ac,bc false ac 0', steps.join(' '));
    await page.evaluate(() => window.hilViewer.select('b')); await page.locator('#sel-tools button[data-do="cable"]').click(); await wait(900);
    await page.locator('#ed-map .unit', { hasText: 'U13' }).click(); await wait(1200);
    const back = [await pairs()];
    await page.evaluate(() => window.hilViewer.select('b')); await page.locator('#sel-tools button[data-do="cable"]').click(); await wait(900);
    await page.locator('#ed-map .unit', { hasText: 'U1–' }).click(); await wait(1200);
    back.push(await pairs(), await ring.isChecked());
    check('the cable button puts back only the one cable that was asked for, and the last one closes the ring', back.join(' ') === 'ac,bc ab,ac,bc true', back.join(' '));
    // five in a ring with one cable off: the long cable must not lie in another one
    const five = [1, 5, 9, 13, 17].map((unit, i) => ({ id: 'abcde'[i], product: 'hil606', unit }));
    await load({ items: five, parallel: [[...'abcde']] });
    await page.locator('#ed-links li', { hasText: 'ID 1 to 2' }).locator('button.rm').click(); await wait(1200);
    const lanes = await page.evaluate(() => { const par = window.hilViewer.state.cables.cables.filter((c) => c.type === 'par').map((c) => { const p = c.route.map((w) => w.p), mid = p[Math.floor(p.length / 2)], z = [p[0][2], p.at(-1)[2]]; return { x: mid[0], y: mid[1], lo: Math.min(...z), hi: Math.max(...z) }; });
      return { n: par.length, touch: par.flatMap((a, i) => par.slice(i + 1).filter((b) => a.lo < b.hi && b.lo < a.hi && Math.hypot(a.x - b.x, a.y - b.y) < 7)).length, hits: window.hilViewer.hits() }; });
    check('with one cable off, the others still run beside each other', lanes.n === 4 && !lanes.touch && !lanes.hits.length, JSON.stringify(lanes));
    await load({ items: trio.slice(0, 2), parallel: [['a', 'b']] });
    check('two have one cable and no ring to choose', await par() === 1 && await ring.count() === 0, String(await par()));

    // ---- the app picks the kind of IO cable set, and one HIL Connect has one part number everywhere ----
    const sets = async (hil) => { await load({ items: [{ id: 'h', unit: 1, ...hil }, { id: 'u', product: 'hil-connect-chassis', configuration: 'universal', unit: 5 }], connections: [{ from: 'u', to: 'h' }] });
      return page.evaluate(() => [...document.querySelectorAll('#parts tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).filter((t) => /IO Cable set/i.test(t)).join(' | ')); };
    const small = await sets({ product: 'rack-shelf-1u', carries: 'hil404' }), big = await sets({ product: 'hil606' });
    check('a HIL404 gets IO cables without housing, a HIL606 the ones with it', /without housing/i.test(small) && !!big && !/without housing/i.test(big), JSON.stringify([small, big]));
    await page.evaluate(() => window.hilViewer.select('u')); await wait(500);
    check('the Universal HIL Connect has the same part number in its details and in the parts list', /22126/.test(await page.locator('#details').innerText()) && /22126/.test(await page.locator('#parts').innerText()), await page.locator('#details').innerText());

    await load({ items: [{ id: 'd', product: 'abb-drivelab-acs880-hil-compatible-device', unit: 1 }] });
    await page.evaluate(() => window.hilViewer.select('d')); await wait(500);
    check('the details of a HIL Compatible unit have no link', /Manufacturer/.test(await page.locator('#details').innerText()) && !/web page|typhoon-hil\.com/i.test(await page.locator('#details').innerText()) && await page.locator('#details a').count() === 0, await page.locator('#details').innerText());
    await load({ items: [{ id: 'v', product: 'hil-connect-chassis', unit: 1, label: 'TEST', slots: { A: 'hv-can-resistor-emulator' } }] });
    check('an HV CAN Resistor Emulator is in the parts list with its part number', /HV CAN Resistor Emulator Card/.test(await page.locator('#parts').innerText()) && /25241/.test(await page.locator('#parts').innerText()), (await page.locator('#parts').innerText()).slice(0, 300));

    // ---- the network: the visitor's own switch, unless there is one in the rack ----
    const SWITCH = '16-Port Rack Mount Switch', advice = async () => (await page.locator('#ed-advice').isVisible()) ? page.locator('#ed-advice').innerText() : '';
    // where each network cable goes: "from > to", with "out" for one that leaves the rack; and what the parts list says about the switch
    const net = () => page.evaluate(() => { const s = window.hilViewer.state, of = (id) => s.config.items.find((i) => i.id === id)?.product ?? 'out';
      return { cables: s.cables.cables.filter((c) => c.type === 'pc').map((c) => `${of(c.from)} > ${of(c.to)}`).join(', '), sockets: s.cables.network.own, onDesk: !!window.hilViewer.viewer.scene.getObjectByName('Desk').getObjectByName('NetworkSwitch'),
        line: [...document.querySelectorAll('#parts tr')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()).find((t) => /Network switch, ethernet/.test(t)) ?? '' }; });
    const BRINGS = '– Network switch, ethernet, USB and power cables are not included –';
    await click('#ed-new');
    check('an empty rack says nothing about a switch', !(await net()).line, (await net()).line);
    await add('HIL606');
    let n = await net();
    check('one HIL device needs no switch: its cable goes straight to the PC', n.cables === 'hil606 > out' && !n.sockets && !n.onDesk, JSON.stringify(n));
    check('its parts list still says that the cables are not included', n.line === BRINGS, n.line);
    await add('Remote IO');
    l = await links(); n = await net();
    check('the Remote IO takes no IO row of the HIL606, and forces nothing into the rack', !l.io && (await advice()) === '', JSON.stringify([l.io, await advice()]));
    check('its two cables and that of the HIL606 go to a switch on the desk, and from there one to the PC', n.cables === 'hil606 > out, remote-io > out, remote-io > out, out > out' && n.sockets === 4 && n.onDesk, JSON.stringify(n));
    check('the parts list says that the switch is not included', n.line === BRINGS, n.line);
    await add('Rack Mount Industrial Computer');
    n = await net();
    check('a PC in the rack joins them, and nothing goes to the PC on the desk', n.cables === 'hil606 > out, remote-io > out, remote-io > out, rack-mount-industrial-computer-with-setup > out' && n.sockets === 4, JSON.stringify(n));
    await add(SWITCH);
    n = await net();
    check('with a switch in the rack every cable goes there, and the line is gone', n.cables.split(', ').length === 4 && n.cables.split(', ').every((c) => /16-port-rack-mount-switch/.test(c)) && !n.sockets && !n.onDesk && !n.line, JSON.stringify(n));
    // a card with a network socket of its own: the Automotive Communications Extender in the e-Drive HIL Connect
    await load({ items: [{ id: 'h', product: 'hil606', unit: 10 }, { id: 'e', product: 'hil-connect-chassis', configuration: 'e-drive', unit: 1 }], connections: [{ from: 'e', to: 'h' }] });
    n = await net();
    check('the network card of an e-Drive HIL Connect has a cable to the switch too', n.cables === 'hil606 > out, hil-connect-chassis > out, out > out' && n.sockets === 3 && !!n.line && !(await page.evaluate(() => window.hilViewer.hits())).length, JSON.stringify(n));
    // what a product needs is offered with one click
    await click('#ed-new');
    await add('iC7 System Module Controller Enclosure');
    const asked = await advice();
    await page.waitForFunction(() => /also needs/.test(document.querySelector('#parts').innerText), null, { timeout: 15000 }).catch(() => {});       // it follows the 3D view
    check('a product that needs another one says so, also in the parts list', /also needs .*iC7 System Module HIL Connect/i.test(asked) && /also needs .*iC7 System Module HIL Connect/i.test(await page.locator('#parts').innerText()), asked);
    await page.locator('#ed-advice button').first().click(); await wait(1300);
    check('"Add it" adds it, and the line goes away', (await advice()) === '' && await page.evaluate(() => window.hilViewer.state.config.items.some((i) => i.product === 'mydrive-hil-ic7-system-module-hil-connect')), await advice());
    await click('#ed-new');
    await add('HIL606');
    await add('Remote IO');
    for (let n = 0; n < 3; n++) await add('Universal HIL Connect');
    l = await links();
    check('when the HIL606 is full, a HIL Connect goes to the Remote IO', l.io.split('> hil606').length === 3 && l.io.split('> remote-io').length === 2, l.io);

    // ---- a small controller without rack ears ----
    await click('#ed-new');
    await page.locator('#ed-search').fill('SEL735 Power');
    await page.locator('#ed-products li', { hasText: 'SEL735 Power Quality Meter' }).locator('.prod-add').click();
    await wait(1600);
    const sel = await page.evaluate(() => ({ items: window.hilViewer.state.config.items.map((i) => [i.product, i.carries]), parts: document.querySelector('#parts').innerText }));
    check('a small controller comes on a rack shelf, and is not listed as a HIL device', JSON.stringify(sel.items) === '[["rack-shelf-1u","sel735-power-quality-meter"]]' && /Rack shelf, 1U/.test(sel.parts) && !/HILCore/.test(sel.parts), JSON.stringify(sel).slice(0, 200));
    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the cable test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** A deep unit needs a deep rack. */
export async function depthTests(browser) {
  section('Racks: deep enough for what is in them');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']), page = await ctx.newPage();
  const click = async (s) => {
    await page.locator(s).click();
    await wait(800);
    await page.waitForFunction(() => window.hilViewer.state.rack === window.hilViewer.state.config.rack, null, { timeout: 20000 });     // the chosen rack stands in the 3D view
  };
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    const PSU = 'Programmable Power Supply 3 channel', sizeNow = () => page.evaluate(() => { const c = window.hilViewer.state.config; return { rack: c.rack, psu: c.items.some((i) => i.product === 'programmable-power-supply-3-channel'), msg: document.querySelector('#ed-msg').innerText }; });
    const addDeep = async (h) => {                       // an empty rack of this height, 60 × 60 cm, gets the deep power supply
      if (await page.evaluate(() => window.hilViewer.state.config.items.length)) { await click('#ed-new'); }
      await click(`#rack-size button:text-is("${h}")`);
      await click('#rack-base button >> nth=0');
      await page.locator('#ed-search').fill(PSU);
      await click('#ed-products li .prod-add >> nth=0');
      return sizeNow();
    };
    const d42 = await addDeep('42U');
    check('a power supply that is too deep brings a deeper rack of the same height, and says so', d42.psu && d42.rack === 'rack-42u-80' && /60 × 80 cm, because Programmable Power Supply/.test(d42.msg), JSON.stringify(d42));
    check('it ends inside that rack', await page.evaluate(() => { const { state } = window.hilViewer, box = [...state.items.boxes.values()][0]; return -box.min.z * 1000 < state.layout.rack.desc.footprint_mm.y[1]; }));
    await page.locator('#rack-base button >> nth=0').click({ force: true });       // grey, but it answers
    const no = await sizeNow();
    check('the size that is too shallow for it is grey and says why', no.rack === 'rack-42u-80' && /too deep for this size/.test(no.msg) && await page.locator('#rack-base button >> nth=0').getAttribute('aria-disabled') === 'true', JSON.stringify(no));
    await click('#rack-size button:text-is("27U")');
    check('another height takes its deep version', (await sizeNow()).rack === 'rack-27u-80', (await sizeNow()).rack);
    await page.locator('#ed-undo').click(); await click('#ed-undo');
    const r = await sizeNow();
    check('undo brings back the rack from before the power supply', !r.psu && r.rack === 'rack-42u', JSON.stringify(r));
    const d37 = await addDeep('37U');
    check('where a height has no deep rack of the same width, the nearest one is used', d37.rack === 'rack-37u-80', d37.rack);
    const lost = await page.evaluate(async () => {
      const { editor, state, lib } = window.hilViewer;
      editor.load({ rack: 'rack-42u', testbedName: 'TEST old', items: [{ product: 'programmable-power-supply-3-channel', unit: 3 }] });
      const msg = document.querySelector('#ed-msg').innerText;
      return { rack: state.config.rack, name: state.config.testbedName, msg, known: !!lib.desc(state.config.rack) };
    });
    check('an older setup with the power supply in a shallow rack opens in a deeper one', lost.rack === 'rack-42u-80' && lost.name === 'TEST old' && /because Programmable/.test(lost.msg), JSON.stringify(lost));
  } catch (e) { check('the depth test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** Naming, saving, reopening and sharing a rack. */
export async function savingTests(browser) {
  section('Saving a rack and sharing its link');
  const ctx = await quietContext(browser, { ...SCREENS['desktop 1440×820'], permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage(), A = 'TEST rack A', B = 'TEST rack B';
  const state = (p = page) => p.evaluate(() => { const c = window.hilViewer.state.config; return { door: c.testbedName, items: c.items.map((i) => [i.product, i.unit]) }; });
  const name = page.locator('#ed-name'), saved = () => page.locator('#ed-open optgroup[data-kind="saved"] option').allInnerTexts();
  const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#ed-save-msg').textContent), re, { timeout: 10000 });
  const save = async (n) => { await name.fill(n); await page.locator('#ed-keep').click(); };
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    check('the rack has one name field', await name.count() === 1 && !/testbed name/i.test(await page.locator('.panel').innerText()));
    const first = await state();
    check('the name field shows the name on the door', await name.inputValue() === first.door && !!first.door, first.door);
    await save(A);
    await said('Saved');
    check('saving puts the name on the door and in the saved list', (await state()).door === A && (await saved()).join() === A);

    await page.locator('#ed-new').click();
    await wait(600);
    check('the empty button empties the rack at once, with no question', (await state()).items.length === 0 && await page.locator('[role="alertdialog"]:visible').count() === 0);
    await page.locator('#ed-undo').click();
    await wait(600);
    check('undo brings every unit back, name included', JSON.stringify(await state()) === JSON.stringify({ door: A, items: first.items }));
    await page.locator('#ed-new').click();
    await wait(600);
    await save(A);
    await page.locator('#ed-replace').waitFor({ timeout: 10000 });
    check('a new rack with a name in use asks before it replaces the saved one', true);
    await page.locator('#ed-replace-no').click();
    await save(B);
    await said('Saved');
    await page.locator('#ed-open').selectOption(A);
    await page.waitForFunction((n) => window.hilViewer.state.config.testbedName === n, A, { timeout: 10000 });
    const back = await state();
    check('Cancel kept the saved rack, and opening it brings back every unit', first.items.length > 0 && JSON.stringify(back.items) === JSON.stringify(first.items));
    await page.locator('#ed-keep').click();
    await said('Saved');
    check('saving the opened rack again asks nothing', !(await page.locator('#ed-replace').isVisible()));

    await page.locator('#ed-manage summary').click();
    const row = page.locator('#ed-saved .saved-row', { hasText: A });
    await row.locator('button', { hasText: 'Rename' }).click();
    await page.locator('#ed-saved .rename input').fill('TEST rack C');
    await page.locator('#ed-saved .rename button', { hasText: 'Save' }).click();
    await page.waitForFunction(() => window.hilViewer.state.config.testbedName === 'TEST rack C', null, { timeout: 10000 }).catch(() => {});
    check('renaming the open rack in the list renames its door too', (await state()).door === 'TEST rack C' && await name.inputValue() === 'TEST rack C');

    await page.locator('#ed-link').click();
    await said('Link copied');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    check('"Copy link" copies an address of this app', link.startsWith(SITE) && link.includes('#setup='), `${link.length} characters`);
    const other = await quietContext(browser, SCREENS['desktop 1440×820']);   // another computer: nothing saved there
    const there = await other.newPage();
    await there.goto(link);
    await appReady(there);
    await there.waitForFunction(() => window.hilViewer.state.config.testbedName === 'TEST rack C', null, { timeout: 15000 }).catch(() => {});
    check('the link opens the same rack in another browser', JSON.stringify(await state(there)) === JSON.stringify(await state()));
    check('the other browser does not see the saved racks', await there.locator('#ed-open optgroup[data-kind="saved"] option').count() === 0);
    await other.close();

    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
    await page.locator('#ed-link').click();
    await page.locator('#ed-save-msg .copybox').waitFor({ timeout: 10000 });
    check('where copying is blocked, the link shows in a box', (await page.locator('#ed-save-msg .copybox').inputValue()) === link);

    // ---- the ready-made racks sit in the same dropdown; each one opens with cables that take the short way ----
    const ready = page.locator('#ed-open optgroup[data-kind="ready"] option');
    // ---- the dropdown and the name say which rack this is; a change makes it a custom one ----
    const CUSTOM = 'Custom HIL Configuration';
    const which = (p = page) => p.evaluate(() => { const s = document.querySelector('#ed-open'); return `${s.selectedOptions[0].text} | ${document.querySelector('#ed-name').value}`; });
    const isNow = async (name, want, p = page) => { await wait(700); const got = await which(p); check(name, got === want, got); };
    const choose = async (v) => { await page.locator('#ed-open').selectOption(v); };
    const nudge = () => page.evaluate(() => { const { editor, state, select } = window.hilViewer; state.config.items.some((i) => { select(i.id); return editor.nudge(-1) || editor.nudge(1); }); });
    await choose('ready:example-bms');
    await isNow('a ready-made rack shows in the dropdown, and the name matches', 'BMS | Typhoon HIL BMS Testbed');
    check('the BMS rack is deep enough for its power supply', await page.evaluate(() => window.hilViewer.state.config.rack === 'rack-33u-80' && document.querySelector('#ed-msg').hidden));
    await page.locator('#ed-link').click();
    await said('Link copied|Copying is blocked');
    const bms = await page.locator('#ed-save-msg .copybox').inputValue(), guest = await quietContext(browser, SCREENS['desktop 1440×820']), g = await guest.newPage();
    await g.goto(SITE);
    await appReady(g);
    await isNow('the page opens with the sample rack, and says so', 'Sample rack | Typhoon HIL Sample Testbed', g);
    await g.goto('about:blank');       // a fresh start: the app takes the link out of the address once it has read it
    await g.goto(bms);
    await appReady(g);
    await isNow('a link to an unchanged ready-made rack is recognised', 'BMS | Typhoon HIL BMS Testbed', g);
    await guest.close();
    await nudge();
    await isNow('moving one unit by 1U makes it a custom rack, name included', `Custom rack | ${CUSTOM}`);
    check('the door carries the new name', (await state()).door === CUSTOM);
    await page.locator('#ed-undo').click();
    await isNow('undo makes it the ready-made rack again', 'BMS | Typhoon HIL BMS Testbed');
    await page.locator('#rack-size button:text-is("37U")').click();
    await isNow('another rack size makes it custom too', `Custom rack | ${CUSTOM}`);
    await name.fill('TEST own name'); await name.press('Tab');
    await nudge();
    await isNow('a name the visitor typed for a custom rack stays', 'Custom rack | TEST own name');
    await choose('ready:example-e-drive');
    await choose('');
    await isNow('"Custom rack" in the dropdown keeps the units and changes the name', `Custom rack | ${CUSTOM}`);
    await choose('TEST rack C');
    await isNow('a saved rack shows its own name', 'TEST rack C | TEST rack C');
    await nudge();
    await isNow('and becomes custom after a change', `Custom rack | ${CUSTOM}`);
    check('the saved rack itself did not change', JSON.stringify((await page.evaluate(async () => (await window.hilViewer.editor.adapter.loadRack('TEST rack C')).items.map((i) => [i.product, i.unit])))) === JSON.stringify(first.items));

    check('four ready-made racks are in the dropdown', (await ready.allInnerTexts()).join() === 'Sample rack,Microgrid,e-Drive,BMS', (await ready.allInnerTexts()).join());
    const texts = [], opened = [], long = [], spares = [];
    for (const value of await ready.evaluateAll((o) => o.map((x) => x.value))) {
      await page.locator('#ed-open').selectOption(value);
      await wait(2500);
      const now = await page.evaluate(() => { const { cables, config } = window.hilViewer.state;
        // how much longer a cable is than a straight line between its two plugs
        const spare = cables.cables.filter((c) => c.type === 'io').map((c) => { const a = c.route[0].p, b = c.route.at(-1).p; return c.lengthM - Math.hypot(...a.map((v, i) => v - b[i])) / 1000; });
        return { door: config.testbedName, units: config.items.map((i) => i.product + (i.system ?? '') + '@U' + i.unit).join(), notes: cables.notes, spare: Math.max(...spare), text: document.querySelector('.panel').innerText }; });
      spares.push(now.spare);
      opened.push(`${now.door}: ${now.units}`); texts.push(...now.notes, now.text);
      if (now.notes.length) long.push(`${value}: ${now.notes.join(' ')}`);
    }
    check('each ready-made rack opens its own setup, and none of its cables is too long', new Set(opened).size === 4 && !long.length, `${new Set(opened).size} different setups. ${long.join(' ')}`);
    check('the IO cables take the short way: no loops down the side of the rack', spares.every((m) => m < 0.45), spares.map((m) => m.toFixed(2) + ' m extra').join(', '));
    const notes = texts.join(' ');
    check('no note about assumed cable end points', !/assumed until/i.test(notes));
  } catch (e) { check('the saving test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/**
 * Is this file a PDF of a sensible size? `racks`: how many tall pictures (the rack, front and back) it holds; `logo`: Typhoon's logo,
 * told by its shape; `wide`: how many other pictures; `font`: the brand's own font is inside.
 */
async function isPdf(download) {
  const file = await download.path();
  const buf = fs.readFileSync(file);
  const raw = buf.toString('latin1'), num = (o, k) => Number(new RegExp(`/${k} (\\d+)`).exec(o)?.[1]);
  const pics = (raw.match(/<<[^>]*\/Subtype \/Image[^>]*>>/g) ?? []).map((o) => ({ w: num(o, 'Width'), h: num(o, 'Height') }));
  const racks = pics.filter((p) => p.h > 2000 && p.h > p.w * 2).length;
  const logo = pics.filter((p) => p.w === 1200 && Math.abs(p.w / p.h - 1.317) < 0.01).length;
  return { ok: buf.subarray(0, 5).toString() === '%PDF-' && buf.length > 30000, kb: Math.round(buf.length / 1024), name: download.suggestedFilename(),
    pages: (raw.match(/\/Type \/Page\b/g) ?? []).length, racks, logo, wide: pics.length - racks - logo, font: /\/BaseFont \/HelveticaNeue\b/.test(raw) };
}

/** Software and licences: named nowhere in the parts list. */
const SOFTWARE = /[^\n]*(software|licen[cs]e|HILCore|TyphoonSim|Control Center)[^\n]*/i;

export async function visitorTests(browser) {
  section('Visitor page');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage();
  const asked = [];
  let sentLink = null;       // the setup link the form sends along; the server builds the email's links from it
  page.on('request', (r) => { if (r.url().startsWith(SITE + 'api/')) asked.push(r.url().slice(SITE.length)); if (r.url() === SITE + 'api/quote') sentLink = r.postDataJSON()?.link; });
  try {
    await page.goto(SITE);
    await appReady(page);
    if (await declineCookies(page)) note("A cookie banner shows on this address. It comes from Typhoon's website tools, not from the app. The tests reject it.");
    await page.waitForFunction(() => document.querySelectorAll('#parts tr').length > 3, null, { timeout: 30000 });
    const seen = await page.evaluate(() => ({
      text: document.body.innerText, adminLink: !!document.querySelector('a[href*="admin"]'),
      priceBox: !!document.getElementById('price-box') || !!document.getElementById('currency'), parts: document.getElementById('parts').innerText,
      canvas: !!document.querySelector('#view canvas'), triangles: window.hilViewer.stats().triangles,
    }));
    check('the 3D picture is drawn', seen.canvas && seen.triangles > 1000, `${seen.triangles} triangles`);
    check('no sign-in link and no admin control', !/sign in|sign out|admin/i.test(seen.text) && !seen.adminLink);
    const look = await page.evaluate(() => ({ weights: [400, 500, 700].filter((w) => [...document.fonts].some((f) => f.status === 'loaded' && f.weight === String(w))), first: getComputedStyle(document.body).fontFamily.split(',')[0] }));
    check("the page uses Typhoon's own font", look.first.includes('Helvetica Neue LT Pro') && look.weights.length === 3, JSON.stringify(look));
    const names = await page.evaluate(() => [...document.querySelectorAll('#ed-products, #ed-cats, #parts')].map((e) => e.innerText).join(' '));
    check('product names: HIL506+ with its plus, HIL Compatible with capitals', /HIL506\+/.test(names) && !/HIL506(?!\+)/.test(names) && /HIL Compatible/.test(names) && !/HIL compatible/.test(names));
    await page.emulateMedia({ colorScheme: 'dark' });
    check('the page stays light on a computer set to dark', await page.evaluate(() => getComputedStyle(document.querySelector('.panel')).backgroundColor) === 'rgb(255, 255, 255)');
    await page.emulateMedia({ colorScheme: null });
    check('no price box and no prices in the parts list', !seen.priceBox && !/€|\$|\bEUR\b|\bUSD\b|\bCHF\b/.test(seen.parts));
    const priceWord = /[^.\n]*\b(prices?|pricing|priced)\b[^.\n]*/i.exec(seen.text);
    check('the word "price" is nowhere on the page', !priceWord, priceWord?.[0].trim().slice(0, 120));
    check('the page never asks the server for prices or sign-in', !asked.some((u) => /^api\/(prices|site|login|admin)/.test(u)), asked.join(', '));

    check('no software and no licenses in the parts list', !SOFTWARE.test(seen.parts), SOFTWARE.exec(seen.parts)?.[0]);
    check('a note under it says so', (await page.locator('#parts-note').innerText()) === 'Software and licenses are not listed here. Typhoon HIL will confirm them with your quote.');

    let dl = page.waitForEvent('download', { timeout: 60000 });
    await page.locator('#parts-pdf').click();
    let pdf = await isPdf(await dl);
    check('"Download PDF" under the parts list saves a PDF', pdf.ok, `${pdf.name}, ${pdf.kb} KB`);
    check('the PDF shows the rack large, front and back, on a page after the parts list', pdf.racks === 2 && pdf.wide === 0 && pdf.pages >= 2, JSON.stringify(pdf));
    check("the PDF carries Typhoon's logo and font", pdf.logo === 1 && pdf.font, JSON.stringify(pdf));

    await page.locator('#rfq').click();
    const form = page.locator('dialog.qdlg[open] form');
    await form.locator('[name=firstname]').fill('TEST');
    await form.locator('[name=lastname]').fill('Delete-me');
    await form.locator('[name=email]').fill(QUOTE_EMAIL_REAL);
    await form.locator('[name=company]').fill('TEST University');
    await form.locator('[name=country]').selectOption('Serbia');
    await form.locator('[name=job]').selectOption('Researcher');
    await form.locator('[name=vertical]').selectOption('Academia');
    await form.locator('[name=consent]').check();
    await form.locator('#q-send').click();
    await page.waitForFunction(() => !document.querySelector('.rfq-done').hidden || !document.querySelector('#q-err').hidden, null, { timeout: 30000 });
    const done = await page.evaluate(() => ({ ok: !document.querySelector('.rfq-done').hidden, err: document.querySelector('#q-err').textContent, parts: document.getElementById('parts').innerText,
      mailed: document.querySelector('#q-mailed').hidden ? '' : document.querySelector('#q-mailed').textContent }));
    check('the quote form sends and says thank you', done.ok, done.err);
    check('it says that an email is on its way to the visitor', done.mailed.includes(QUOTE_EMAIL_REAL), done.mailed || 'no line about the email');
    check('"Academia" switches the parts list to the academic items', /for Academia/.test(done.parts));
    check('and names no software or license there either', !SOFTWARE.test(done.parts), SOFTWARE.exec(done.parts)?.[0]);
    dl = page.waitForEvent('download', { timeout: 60000 });
    await page.locator('#q-pdf').click();
    pdf = await isPdf(await dl);
    check('"Download PDF" after the request saves a PDF', pdf.ok, `${pdf.name}, ${pdf.kb} KB`);

    // the email's "Download your PDF" button: a link that opens the setup and makes the PDF, on a computer that was never here
    const inbox = await browser.newContext({ ...SCREENS['desktop 1440×820'], acceptDownloads: true }), fresh = await inbox.newPage();
    try {
      const file = fresh.waitForEvent('download', { timeout: 90000 });
      await fresh.goto(sentLink + '&pdf=academic');
      pdf = await isPdf(await file);
      check('the PDF link of the email opens the setup and saves its PDF by itself', pdf.ok && pdf.racks === 2, JSON.stringify(pdf));
      await fresh.waitForFunction(() => /ready/.test(document.querySelector('#pdf-title')?.textContent ?? ''), null, { timeout: 30000 });
      const at = await fresh.evaluate(() => ({ same: window.hilViewer.state.config.items.length, parts: document.getElementById('parts').innerText, guide: !!document.querySelector('.driver-popover'), hash: location.hash }));
      check('it is the same setup, for a university, with no guide in the way', at.same === await page.evaluate(() => window.hilViewer.state.config.items.length) && /for Academia/.test(at.parts) && !at.guide && !at.hash, JSON.stringify({ ...at, parts: '' }));
      const second = fresh.waitForEvent('download', { timeout: 60000 });
      await fresh.locator('#pdf-again').click();
      check('its "Download PDF" button saves the PDF again', (await isPdf(await second)).ok);
      await fresh.locator('#pdf-close').click();
      check('the window closes', await fresh.locator('dialog.pdlg[open]').count() === 0);
    } finally { await inbox.close(); }

    const rows = (await asOwner('admin/quotes')).data;
    const q = Array.isArray(rows) ? rows.find((x) => x.name === 'TEST Delete-me') : null;
    check('the stored request names no software or license', q && !SOFTWARE.test(JSON.stringify(q.parts, null, 1)), SOFTWARE.exec(JSON.stringify(q?.parts ?? '', null, 1))?.[0]);
    check('the request is stored with all its fields', q && q.vertical === 'Academia' && q.email_state === 'sent' && q.job_function === 'Researcher' && q.country === 'Serbia' && (q.parts ?? []).length > 0, JSON.stringify(q ?? rows).slice(0, 200));
  } catch (e) { check('the visitor page test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
  const left = removeTestQuotes();
  check('the test request is deleted again', left === 0, left === null ? 'SSH did not answer. The test request is still in the database.' : `${left} left`);
}

export async function adminTests(browser) {
  section('Admin page');
  await sweep();
  const password = randomPassword();
  const made = await asOwner('admin/team', { action: 'add', email: TEST_EMAIL, password });
  if (!check('a throwaway test admin is made', made.status === 200, `got ${made.status}`)) return;
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage();
  const name = `${TEST_PRODUCT} rack UPS`;
  try {
    await page.goto(SITE + 'admin/');
    const form = page.locator('.login-form');
    await form.waitFor({ timeout: 30000 });
    await declineCookies(page);
    check('the admin address asks for sign-in right away', true);
    const tryLogin = async (p) => {
      await form.locator('input[type=email]').fill(TEST_EMAIL);
      await form.locator('input[type=password]').fill(p);
      await form.locator('button[type=submit]').click();
    };
    const error = async () => { await page.waitForFunction(() => { const e = document.querySelector('.login-form .tdlg-err'), b = document.querySelector('.login-form button'); return e && !e.hidden && !b.disabled; }, null, { timeout: 30000 }); return form.locator('.tdlg-err').innerText(); };
    await tryLogin('12345');
    check('a very common password: the page explains the firewall refused it', /firewall refused/.test(await error()));
    await tryLogin(randomPassword());
    check('a wrong password: "Wrong email or password."', /Wrong email or password/.test(await error()));
    await tryLogin(password);
    await page.locator('.adm-who').waitFor({ timeout: 30000 });
    check('the right password opens the panel', (await page.locator('.adm-who').innerText()) === TEST_EMAIL);
    const tab = (t) => page.locator('.adm-tab', { hasText: t });
    check('five tabs: Products, Add a product, Ready-made racks, Team and roles, Quote requests', await page.locator('.adm-tab').count() === 5);

    // ---- add a product, see it on the visitor page, delete it ----
    await tab('Add a product').click();
    const add = page.locator('.adm-form');
    await add.locator('.adm-grid input').nth(0).fill(name);
    await add.locator('.adm-grid input').nth(1).fill('T-555');
    await add.locator('textarea').fill('A test product made by the tests.');
    await add.locator('select').nth(1).selectOption('box');
    await add.locator('.adm-box select').nth(0).selectOption('3');
    await add.locator('.adm-box select').nth(1).selectOption('white');
    await add.locator('button', { hasText: 'Save product' }).click();
    const row = page.locator('.adm-row').filter({ has: page.locator('strong', { hasText: name }) });
    await row.waitFor({ timeout: 30000 });
    check('a new product is saved and shown in the list', /added by an admin/.test(await row.innerText()) && (await row.locator('.adm-box select').first().inputValue()) === '3');

    // ---- a rack with its own size, and a device with its own rules ----
    const card = (id) => page.locator(`.adm-row[data-product="${id}"]`);
    const ticked = (id) => card(id).locator('.adm-ticks input:checked').evaluateAll((l) => l.map((x) => x.dataset.id));
    await tab('Products').click();                 // after adding, the list shows only the new product
    await card('hil404').waitFor({ timeout: 30000 });
    // the notes are for admins, and the short name under the title follows the title
    const plus = card('hil506-plus'), short = plus.locator('code'), title = plus.locator('.adm-pair input').first();
    check('the text field says it is internal', /Notes \(not visible externally\)/.test(await plus.innerText()) && !/Description/.test(await plus.innerText()));
    check('an admin can read the catalogue\'s notes', (await plus.locator('textarea').inputValue()).length > 50);
    const was = await title.inputValue();
    await title.fill('Blue Box 3+');
    check('the short name is made from the title', (await short.innerText()) === 'blue-box-3-plus', await short.innerText());
    await title.fill(was);
    // a product that visitors cannot pick shows its "Visible" tick off and locked. The admin's own choice comes back with a 3D model.
    const bare = card('current-output-card-5arms'), tick = bare.locator('.adm-act input[type=checkbox]'), bareModel = bare.locator('.adm-pair select').nth(1);
    const tickIs = async () => `${await tick.isChecked() ? 'on' : 'off'}, ${await tick.isDisabled() ? 'locked' : 'free'}`;
    check('no 3D model: the "Visible" tick is off and locked', (await tickIs()) === 'off, locked', await tickIs());
    await bareModel.selectOption('box');
    check('with a 3D model the tick is back on and free', (await tickIs()) === 'on, free', await tickIs());
    await tick.uncheck();
    await bareModel.selectOption('none');
    await bareModel.selectOption('box');
    check('a tick the admin took off stays off', (await tickIs()) === 'off, free', await tickIs());
    await bareModel.selectOption('none');
    check('the products show the app\'s own rules as ticks', (await ticked('hil404')).join() === 'hil404' && (await ticked('hil506-plus')).sort().join() === 'hil506-plus,hil606' && (await ticked('remote-io')).join() === 'hil606',
      JSON.stringify([await ticked('hil404'), await ticked('hil506-plus'), await ticked('remote-io')]));
    // IO rows and channels, and the products that need another one
    const io4 = (id) => card(id).locator('.adm-four input[type=number]').evaluateAll((l) => l.map((x) => x.value).join()), rowsOf = (id) => card(id).locator('.adm-io select').first();
    check('each HIL device and the Remote IO show their channels', (await Promise.all(['hil101', 'hil404', 'hil506-plus', 'hil606', 'remote-io'].map(io4))).join(' ') === '16,16,32,32 16,16,32,32 16,32,32,32 16,32,32,32 16,32,32,32');
    check('and their IO rows, never more than the 3D model has', await rowsOf('hil404').isDisabled() && (await rowsOf('hil606').inputValue()) === '2' && await rowsOf('hil606').locator('option').count() === 2);
    check('a HIL Connect card shows the channels it uses', (await io4('fiber-optic-output-card')) === '0,0,0,16');
    const ticksOf = (id) => card(id).locator('.adm-io input[type=checkbox]').evaluateAll((l) => l.map((x) => (x.disabled ? '-' : x.checked ? 'on' : 'off')).join());
    const switches = { out: await ticksOf('fiber-optic-output-card'), in: await ticksOf('fiber-optic-input-card'), bms: await ticksOf('bms-digital-card') };
    check('each type of channels has its own "Channel switching" tick, also the inputs, and none without channels', switches.out === '-,-,-,on' && switches.in === '-,-,on,-' && switches.bms === '-,-,off,off', JSON.stringify(switches));
    const list = (id, k) => card(id).locator(`[data-list="${k}"]`), chips = (id, k) => list(id, k).locator('.adm-chip').evaluateAll((l) => l.map((x) => x.dataset.id ?? 'locked').join());
    check('the Danfoss enclosure needs its HIL Connect from the start', (await chips('mydrive-hil-ic7-system-module-controller-enclosure', 'needs')) === 'mydrive-hil-ic7-system-module-hil-connect');
    const asks = await Promise.all(['epc-m-hil-compatible-system', 'rack-mount-router', 'hil101', 'remote-io', 'stm-nucleo-64', 'hil-connect-chassis'].map((id) => list(id, 'needs').count()));
    check('only HIL Compatible devices and extras ask "Needs this too"', asks.join() === '1,1,0,0,0,0', asks.join());
    check('nothing asks "Never together with"', await page.locator('.adm-row').filter({ hasText: 'Never together' }).count() === 0);
    check('the Nucleo-64 is an interface board', (await card('stm-nucleo-64').locator('.adm-pair select').first().inputValue()) === 'hil-interface-board');
    const epc = 'epc-m-hil-compatible-system', epcWas = await chips(epc, 'needs');
    await list(epc, 'needs').locator('select').focus();
    await list(epc, 'needs').locator('select').selectOption('rack-mount-router');
    check('a product picked under "Needs this too" is listed', epcWas === 'epc-m-hil-compatible-500kva-module' && (await chips(epc, 'needs')).split(',').sort().join() === 'epc-m-hil-compatible-500kva-module,rack-mount-router', await chips(epc, 'needs'));
    await card(epc).locator('button', { hasText: 'Back to original' }).click();
    check('"Back to original" takes it off again', (await chips(epc, 'needs')) === epcWas);
    await card('hil404').locator('.adm-four input').first().fill('200');
    await card('hil404').locator('button', { hasText: 'Save' }).click();
    check('a number of channels that is too high is not saved', /must be 0 to 128/.test(await card('hil404').locator('.adm-msg').innerText()), await card('hil404').locator('.adm-msg').innerText());
    await card('hil404').locator('button', { hasText: 'Back to original' }).click();
    check('"Back to original" brings the channels back', (await io4('hil404')) === '16,16,32,32');
    const chain = (id) => card(id).locator('.adm-chain select');
    check('each HIL device shows how many can run in one chain', (await Promise.all(['hil101', 'hil404', 'hil506-plus', 'hil606'].map((id) => chain(id).inputValue()))).join() === '4,4,16,16' && await chain('remote-io').count() === 0);
    // the height of a unit: it starts with the 3D model's, can be made taller and never shorter, and stays when the 3D model changes
    const high = (id) => card(id).locator('.adm-height select'), about = (id) => card(id).locator('.adm-fields > .hint').first();
    const heights = Object.fromEntries(await Promise.all(['abb-drivelab-acs880-drawer', 'abb-drivelab-acs880-hil-compatible-device', 'hil606'].map(async (id) => [id, await high(id).inputValue()])));
    check('each product shows its height', Object.values(heights).join() === '6,4,2', JSON.stringify(heights));
    check('the HIL Connect and a device on a shelf show it, locked', await high('hil-connect-chassis').isDisabled() && (await high('hil-connect-chassis').inputValue()) === '6' && await high('hil404').isDisabled() && Number(await high('hil404').inputValue()) > 1);
    check('a cable and an interface board have none', await high('hil-io-cable-set').count() === 0 && await high('hil-breakout-board').count() === 0);
    const abb = 'abb-drivelab-acs880-hil-compatible-device', abbModel = card(abb).locator('.adm-pair select').nth(1), abbWas = await abbModel.inputValue();
    check('nothing lower than the 3D model can be chosen', (await high(abb).locator('option').first().innerText()) === '4U');
    await high(abb).selectOption('5');
    check('a taller one warns about saved racks', /saved now is 4U.*leaves a unit out/.test(await about(abb).innerText()), await about(abb).innerText());
    await abbModel.selectOption('epc-m-hil-compatible-system');
    check('the height stays with the product when the 3D model changes', (await high(abb).inputValue()) === '5', await high(abb).inputValue());
    await abbModel.selectOption('abb-drivelab-acs880-drawer');
    check('a 3D model that is too tall for it asks for a new height', (await high(abb).inputValue()) === '' && /was 5U, but this 3D model is 6U tall/.test(await about(abb).innerText()), await about(abb).innerText());
    await card(abb).locator('button', { hasText: 'Save' }).click();
    check('and it is not saved without one', /Choose a height first/.test(await card(abb).locator('.adm-msg').innerText()));
    await card(abb).locator('button', { hasText: 'Back to original' }).click();
    check('"Back to original" brings the height back too', (await high(abb).inputValue()) === '4' && (await abbModel.inputValue()) === abbWas);
    // the explanations wait behind small info buttons; a warning, like the one above, stays on the page
    const info = (id, about) => card(id).locator(`.hint-i[aria-label="Info: ${about}"]`), pop = page.locator('.hint-pop'), popOpen = async () => await pop.count() > 0 && await pop.isVisible();
    check('no explanation stands open at first', !(await popOpen()) && !/a switch on the card/.test(await card('fiber-optic-output-card').innerText()));
    await info('fiber-optic-output-card', 'HIL channels this card uses').hover();
    await pop.waitFor({ timeout: 5000 });
    check('the mouse on an info button shows its text', /a switch on the card picks which channels/.test(await pop.innerText()), await pop.innerText());
    await page.mouse.move(5, 5);
    await pop.waitFor({ state: 'hidden', timeout: 5000 });
    await info('fiber-optic-output-card', 'HIL channels this card uses').hover(); await pop.waitFor({ timeout: 5000 });
    await info('hil606', 'Most devices in one chain').hover(); await wait(500);
    check('going from one info button to a far one shows the second text', await popOpen() && /How many can be paralleled/.test(await pop.innerText()));
    const picked = () => card('fiber-optic-output-card').locator('input[data-key="switch-DO"]').isChecked(), before = await picked();
    await info('fiber-optic-output-card', 'HIL channels this card uses').click();
    await page.mouse.move(5, 5); await wait(400);
    check('a click keeps it open, and does not change the tick beside it', await popOpen() && (await picked()) === before);
    await page.keyboard.press('Escape');
    check('Esc closes it', !(await popOpen()));
    await info('hil606', 'IO rows').focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    check('the keyboard reaches it too', await popOpen() && /2 IO rows, so there can't be more/.test(await pop.innerText()));
    await page.keyboard.press('Escape');
    // a HIL Connect card is shown from behind, where its black connectors are. From the front it is a bare red board with no black on it.
    const io = page.locator('.adm-row').filter({ has: page.locator('option[value="digital-input"]:checked') }).first(), ioPic = io.locator('.adm-pic');
    const black = async () => page.evaluate(async (src) => {
      const i = new Image(); i.src = src; await i.decode();
      const c = document.createElement('canvas'); c.width = 240; c.height = 160;
      const g = c.getContext('2d'); g.drawImage(i, 0, 0, 240, 160);
      const d = g.getImageData(0, 0, 240, 160).data; let n = 0;
      for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 200 && Math.max(d[k], d[k + 1], d[k + 2]) < 45) n++;
      return n;
    }, 'data:image/png;base64,' + (await ioPic.screenshot()).toString('base64'));
    await ioPic.scrollIntoViewIfNeeded();
    await ioPic.locator('img').evaluate((i) => i.decode());
    const still = await black();
    check('the picture of a HIL Connect card shows its connectors', still > 200, `${still} black dots`);
    await io.locator('button', { hasText: 'View in 3D' }).click();
    await ioPic.locator('canvas').waitFor({ timeout: 30000 });
    let live = 0;
    for (let i = 0; i < 20 && live <= 200; i++) { await wait(1000); live = await black(); }      // the model comes over the internet first
    check('the 3D view of a HIL Connect card opens on its connectors', live > 200, `${live} black dots`);
    await io.locator('button', { hasText: 'Close 3D' }).click();
    // a rack that is there gets another size. The save never reaches the server, so the real rack stays as it is
    const tallRow = page.locator('.adm-row[data-product="server-rack-rsv6-42u-60th"]'), sideDoors = tallRow.locator('input[data-key="sides"]'), rackModel = tallRow.locator('select').nth(1), usual = await rackModel.inputValue();
    check('a rack has a tick for side doors, on at first', await sideDoors.isChecked() && await sideDoors.isEnabled());
    await rackModel.selectOption('rack-12u');
    check('on the 12U rack it is off at first, and an admin can tick it', !(await sideDoors.isChecked()) && await sideDoors.isEnabled());
    await rackModel.selectOption(usual);
    await tallRow.locator('.adm-size input').nth(0).fill('47');
    await tallRow.locator('.adm-size input').nth(2).fill('90');
    await sideDoors.uncheck();
    let tallSpecs = null;
    await page.route('**/api/admin/products', async (route) => { tallSpecs = route.request().postDataJSON()?.specs; await route.fulfill({ json: { ok: true, updated_at: new Date().toISOString(), updated_by: 'test' } }); });
    await tallRow.locator('button', { hasText: 'Save' }).click();
    await tallRow.locator('.adm-msg', { hasText: 'Saved by' }).waitFor({ timeout: 10000 });
    await page.unroute('**/api/admin/products');
    check('its new size is what gets saved', JSON.stringify(tallSpecs) === JSON.stringify({ rack: { units: 47, width: 60, depth: 90 }, sides: false }), JSON.stringify(tallSpecs));
    await tab('Add a product').click();
    check('no new rack can be added', await add.locator('select').nth(0).locator('option[value="rack"]').count() === 0);
    await add.locator('.adm-grid input').nth(0).fill(`${TEST_PRODUCT} compatible`);
    await add.locator('select').nth(0).selectOption('hil-compatible');
    await add.locator('select').nth(1).selectOption('epc-power-pd-cab-hil-compatible-device');
    await add.locator('.adm-ticks input[data-id="hil606"]').uncheck();
    await add.locator('.adm-height select').selectOption('8');
    const need = add.locator('[data-list="needs"] select'); await need.focus(); await need.selectOption('rack-mount-router');
    await add.locator('button', { hasText: 'Save product' }).click();
    await page.locator('.adm-row strong', { hasText: 'compatible' }).first().waitFor({ timeout: 30000 });

    await tab('Add a product').click();
    await add.locator('.adm-grid input').nth(0).fill(`${TEST_PRODUCT} chain`);
    await add.locator('select').nth(0).selectOption('hil-device');
    await add.locator('select').nth(1).selectOption('HIL606');
    await add.locator('.adm-chain select').selectOption('3');
    await add.locator('.adm-io select').first().selectOption('1');
    await add.locator('.adm-four input[data-key="AO"]').fill('8');
    await add.locator('button', { hasText: 'Save product' }).click();
    await page.locator('.adm-row strong', { hasText: 'chain' }).first().waitFor({ timeout: 30000 });

    const shop = await ctx.newPage();
    await shop.addLocatorHandler(shop.locator('.cky-consent-container'), async () => { await shop.locator('.cky-btn-reject').first().click(); });
    await shop.route('**/api/catalog', async (route) => {
      const r = await route.fetch(), data = await r.json();
      data.products = [...data.products.filter((x) => x.id !== 'server-rack-rsv6-42u-60th'), { id: 'server-rack-rsv6-42u-60th', name: `${TEST_PRODUCT} tall rack`, visible: true, sku: null, kind: null, model: null, specs: tallSpecs, look: null }];
      await route.fulfill({ response: r, json: data });
    });
    await shop.goto(SITE);
    await appReady(shop);
    check('a signed-in admin is still a plain visitor on the configurator page', !/sign out|admin/i.test(await shop.locator('body').innerText()));
    await shop.locator('#ed-new').click();
    await shop.locator('#ed-search').fill(TEST_PRODUCT);
    const prod = shop.locator('#ed-products li', { hasText: name });
    check('the new product is in the visitor\'s product list', await prod.count() === 1);
    await prod.locator('button.prod').click();
    await prod.locator('.prod-act button', { hasText: 'Add to rack' }).click();
    await shop.waitForFunction(() => /T-555/.test(document.getElementById('parts').innerText), null, { timeout: 30000 }).catch(() => {});
    const placed = await shop.evaluate(() => ({ msg: document.querySelector('#ed-products .prod-note')?.innerText ?? '', parts: document.getElementById('parts').innerText }));
    check('it can be put into the rack and shows in the parts list', /Added at U1/.test(placed.msg) && /T-555/.test(placed.parts), placed.msg);
    const seen = await shop.evaluate(async (P) => {
      const { lib } = window.hilViewer, of = (n) => [...lib.products.values()].find((p) => p.name === `${P} ${n}`), rack = of('tall rack');
      const d = lib.desc(rack.rack_id ?? rack.id);
      return { units: d.rack_units, outer: d.outer_mm, buttons: [...document.querySelectorAll('#rack-size button')].map((b) => b.textContent), hils: of('compatible').specs?.hils };
    }, TEST_PRODUCT);
    check('the rack is offered at its new size', seen.units === 47 && seen.outer.depth === 934 && seen.outer.width === 634 && seen.buttons.includes('47U'), JSON.stringify(seen));
    await shop.locator('#rack-size button', { hasText: '47U' }).click();
    await shop.waitForFunction(() => window.hilViewer.state.layout.rack.units === 47, null, { timeout: 30000 });
    check('and it stands in the 3D view', await shop.evaluate(() => { const r = window.hilViewer.state.rackObj.root; r.updateMatrixWorld(true); let top = 0; r.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); top = Math.max(top, o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).max.y); } }); return top > 2.3 && top < 2.5; }));
    check('a rack without side doors keeps its sides shut', await shop.evaluate(() => window.hilViewer.state.rackObj.sides.length === 0 && window.hilViewer.state.rackObj.backDoor.length > 0 && document.querySelector('#sides-row').hidden));
    await shop.locator('#ed-search').fill(`${TEST_PRODUCT} compatible`);
    await shop.locator('#ed-products li .prod-add').first().click();
    await shop.locator('#ed-search').fill('HIL606');
    await shop.locator('#ed-products li', { hasText: 'HIL606' }).first().locator('.prod-add').click();
    await shop.waitForFunction(() => window.hilViewer.state.config.items.length === 3, null, { timeout: 30000 });
    const tall = await shop.evaluate((P) => {
      const h = window.hilViewer, id = [...h.lib.products.values()].find((p) => p.name === `${P} compatible`).id, it = h.state.layout.items.find((x) => x.product === id), all = h.state.layout.items;
      return { units: it.units, left: h.state.layout.omitted.length, clash: all.some((a) => a !== it && a.unit <= it.top && a.top >= it.unit) };
    }, TEST_PRODUCT);
    check('a unit an admin made taller takes that much room in the rack', tall.units === 8 && tall.left === 0 && !tall.clash, JSON.stringify(tall).slice(0, 200));
    const needed = await shop.locator('#ed-advice').innerText();
    check('the visitor is told what the device needs', /also needs Rack Mount Router/.test(needed), needed);
    const said = await shop.evaluate(async (P) => {
      const h = window.hilViewer, c = h.state.config, id = [...h.lib.products.values()].find((p) => p.name === `${P} compatible`).id;
      h.select(c.items.find((i) => i.product === id).id);
      document.querySelector('#sel-tools [data-do="cable"]').click();
      return { msg: document.querySelector('#link-bar').textContent, n: h.state.config.connections.length };
    }, TEST_PRODUCT);
    // four HIL devices whose chain an admin ended at three
    await shop.locator('#ed-new').click();
    await shop.locator('#ed-search').fill(`${TEST_PRODUCT} chain`);
    for (let n = 1; n <= 4; n++) { await shop.locator('#ed-products li .prod-add').first().click(); await shop.waitForFunction((k) => window.hilViewer.state.layout.items.length === k, n, { timeout: 30000 }); }
    const chained = await shop.evaluate(async () => {
      const h = window.hilViewer, ids = h.state.config.items.map((i) => i.id), said = [];
      for (const id of ids.slice(1)) {
        h.select(ids[0]);
        document.querySelector('#sel-tools [data-do="cable"]').click();
        const u = h.state.config.items.find((i) => i.id === id).unit;
        [...document.querySelectorAll('#ed-map .unit')].find((b) => new RegExp(`U${u}\\b`).test(b.innerText)).click();
        await new Promise((r) => setTimeout(r, 1200));
        said.push(document.querySelector('#link-bar').textContent);
      }
      return { chain: h.state.config.parallel.map((c) => c.length).join(), said: said.at(-1) };
    });
    check('a chain ends at the number the admin chose', chained.chain === '3' && /at most 3 devices/.test(chained.said), JSON.stringify(chained));
    // the same device: one IO row with 8 analog outputs
    await shop.locator('#ed-search').fill('Universal HIL Connect');
    await shop.locator('#ed-products li .prod-add').first().click(); await wait(1200);
    const few = await shop.evaluate(() => ({ n: window.hilViewer.state.config.connections.length, list: document.querySelector('#ed-links').innerText }));
    check('a HIL Connect that needs more channels than the admin set is connected, and the list says so', few.n === 1 && /Not all channels will work.*has only 8 AO/.test(few.list), JSON.stringify(few));
    check('a HIL device that was unticked cannot be connected', said.n === 0 && /works only with HIL506\+/.test(said.msg), JSON.stringify(said));
    await shop.close();

    await tab('Products').click();
    await row.waitFor({ timeout: 30000 });
    const del = row.locator('button', { hasText: 'Delete' });
    await del.click();
    check('Delete asks once more', (await row.locator('button.adm-danger').innerText()) === 'Really delete?');
    await row.locator('button.adm-danger').click();
    await row.waitFor({ state: 'detached', timeout: 30000 });
    const cat = (await call('catalog')).data;
    check('the product is gone for visitors too', !!cat.products && !cat.products.some((x) => x.look?.name === name));

    // ---- team ----
    await tab('Team and roles').click();
    const tools = page.locator('.adm-tools');
    const msg = tools.locator('.adm-msg');
    await page.locator('.adm-team').waitFor({ timeout: 30000 });
    await tools.locator('input[type=email]').fill(TEST_EMAIL_2);
    await tools.locator('input[type=text]').fill('password123456');
    await tools.locator('button', { hasText: 'Add admin' }).click();
    await page.waitForFunction(() => /firewall|can now sign in/.test(document.querySelector('.adm-tools .adm-msg').textContent), null, { timeout: 30000 });
    check('a very common password for a new admin is refused, in plain words', /firewall refused/.test(await msg.innerText()));
    await tools.locator('input[type=text]').fill(randomPassword());
    await tools.locator('button', { hasText: 'Add admin' }).click();
    const person = page.locator('.adm-team tbody tr', { hasText: TEST_EMAIL_2 });
    await person.waitFor({ timeout: 30000 });
    check('an admin adds another admin', /can now sign in/.test(await msg.innerText()));
    const me = page.locator('.adm-team tbody tr', { hasText: 'you' });
    check('nobody can remove themselves: no Remove button on your own row', await me.locator('button', { hasText: 'Remove' }).count() === 0);
    await person.locator('button', { hasText: 'Remove' }).click();
    await person.locator('button.adm-danger').click();
    await person.waitFor({ state: 'detached', timeout: 30000 });
    check('an admin removes another admin', true);

    // ---- phone width ----
    await page.setViewportSize({ width: 375, height: 667 });
    for (const t of ['Products', 'Add a product', 'Team and roles']) {
      await tab(t).click();
      await wait(1200);
      const fits = await page.evaluate(() => { const b = document.querySelector('.adm-body'); return b.scrollWidth <= b.clientWidth && document.documentElement.scrollWidth <= innerWidth; });
      check(`"${t}" fits a phone screen`, fits);
      await page.locator('.adm-body .hint-i:visible').last().click();
      const box = await page.locator('.hint-pop').boundingBox();
      check(`"${t}": an open hint stays on the phone screen`, !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 375 && box.y + box.height <= 667, JSON.stringify(box));
    }

    // ---- an admin who is removed is sent back to sign-in ----
    await asOwner('admin/team', { action: 'remove', email: TEST_EMAIL });
    await tab('Quote requests').click();
    await page.locator('.login-form').waitFor({ timeout: 30000 });
    check('a removed admin lands on the sign-in screen at the next click', true);
  } catch (e) { check('the admin page test ran to the end', false, e.message.split('\n').slice(0, 3).join(' / ')); }
  await ctx.close();
  await sweep();
  const team = (await asOwner('admin/team')).data.people ?? [];
  check('no test admin is left', team.length > 0 && !team.some((p) => [TEST_EMAIL, TEST_EMAIL_2].includes(p.email)));
}

/** All groups, or only the named one. */
/** The HIL Connect panel: the chosen card stands out and opens in its place, and one name serves both saving and the rack. */
export async function hilConnectTests(browser) {
  section('HIL Connect panel');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']), page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const card = (name) => page.locator('.card-opt', { has: page.locator('.nm', { hasText: new RegExp(`^${name}$`) }) });
  const top = async (l) => (await l.boundingBox()).y;
  const unit = () => page.evaluate(() => { const { state } = window.hilViewer, i = state.config.items.find((x) => x.id === state.selectedId); return i ? [i.label ?? '', i.saved ?? '', i.configuration ?? ''].join('|') : 'nothing selected'; });
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    const quick = await page.evaluate(async () => { const h = window.hilViewer; h.editor.load({ rack: 'rack-42u', testbedName: 'TEST', items: [] }); try { await h.setMode('hilconnect'); h.editor.load({ rack: 'rack-37u', testbedName: 'TEST', items: [{ id: 'other', product: 'hil606', unit: 1 }] }); await h.setMode('rack'); h.editor.load({ rack: 'rack-42u', testbedName: 'TEST', items: [] }); await h.setMode('rack'); return ''; } catch (e) { return e.message; } });
    check('back to the rack while it is still being rebuilt: nothing breaks', quick === '', quick);
    await page.locator('button[data-mode="hilconnect"]').click();
    await wait(1000);
    check('no front text, no "Back to the rack", no second name', await page.locator('#hc-front, #hc-return, #hc-label').count() === 0);

    // ---- the name: the kind first, "Custom" after any change, or the visitor's own words. The code stands under it ----
    const title = () => page.locator('#hc-title').innerText(), preset = (id) => page.locator(`#hc-presets button[data-preset="${id}"]`).click(), slot = (i) => page.locator('#hc-slots button').nth(i).click();
    const names = [];
    for (const id of ['universal', 'e-drive', 'bms', 'empty']) { await preset(id); names.push(await title()); }
    check('the kind comes first in the name', names.join() === 'Universal HIL Connect,e-Drive HIL Connect,BMS HIL Connect,Empty HIL Connect', names.join());
    await preset('universal');
    check('the code stands under the name', (await page.locator('#hc-code .hc-code-text').innerText()) === 'N0JV3JV2JU1JU0LV0LU0KV0KU0');
    const blocked = await card('Analog Output Card').evaluate((b) => ({ off: b.getAttribute('aria-disabled'), back: getComputedStyle(b).backgroundColor, text: getComputedStyle(b.querySelector('.nm')).color, why: b.querySelector('.why')?.textContent }));
    check('a card over the limit is white on gray and names the slot in the way', JSON.stringify(blocked) === JSON.stringify({ off: 'true', back: 'rgb(109, 110, 113)', text: 'rgb(255, 255, 255)', why: 'LIMIT: slot F uses all 32 AO' }), JSON.stringify(blocked));
    const both = await card('BMS Digital Card').locator('.why').innerText();
    check('two limits: both slots are named', both === 'LIMIT: slot H uses all 32 DO, slot G uses all 32 DI', both);
    const none = card('CAN Relay Output Card').locator('.no-use');
    check('a card without HIL channels shows the empty sign, with its meaning on hover', await none.locator('svg').isVisible() && (await none.innerText()).trim() === '' && (await none.getAttribute('title')) === 'No HIL channels');
    await card('Analog Output Card').evaluate((b) => b.click());      // Playwright itself waits for a row that is not blocked
    check('a refused card changes nothing', (await title()) === 'Universal HIL Connect' && /in slot F first/.test(await page.locator('#hc-msg').innerText()));
    await card('Blank panel').click();
    check('any change makes it a Custom HIL Connect, with a code of its own', (await title()) === 'Custom HIL Connect' && /^N0XX0/.test(await page.locator('#hc-code .hc-code-text').innerText()), await title());
    const off = async (n) => (await card(n).getAttribute('aria-disabled')) === 'true';
    check('in the free slot a card that shares channels fits, a second Analog Output Card does not', !(await off('High Voltage Output Card')) && !(await off('Current Output Card')) && await off('Analog Output Card'));
    await page.locator('#hc-name').pressSequentially('XYZ');
    check('a typed name is the whole name, at once', (await title()) === 'XYZ', await title());
    await page.locator('#hc-name').fill('');

    // cards that are wired to the same channels, with no switch to move either; and one that has a switch
    await preset('empty'); await slot(0); await card('BMS Digital Card').click(); await slot(1);
    const same = await card('BMS Digital Card').locator('.why').innerText();
    check('a second BMS Digital Card is refused: it uses the same channels as the first', same === 'LIMIT: uses the same HIL channels as slot A' && await off('BMS Digital Card') && !(await off('Fiber Optic Input Card')), same);
    await card('Dual Resolver Card').click(); await slot(2);
    check('a Dual Resolver Card leaves room for an Analog Output Card', !(await off('Analog Output Card')));
    await card('HV CAN Resistor Emulator Card').click();
    check('the HV CAN Resistor Emulator can be picked', /^N0KB0MX0MP0/.test(await page.locator('#hc-code .hc-code-text').innerText()), await page.locator('#hc-code').innerText());
    await preset('universal');

    await slot(3);
    await card('CAN Relay Output Card').click();
    await wait(600);
    const next = card('Smart Cell Emulator Card');
    await next.scrollIntoViewIfNeeded();
    const before = await top(next);
    const mid = await next.evaluate(async (e) => {
      e.click();
      await new Promise((r) => setTimeout(r, 60));
      const { hc } = window.hilViewer;
      return hc.group.children.filter((o) => { let hit = false; o.traverse((m) => { if (m.userData.item === 3) hit = true; }); return hit; }).length;
    });
    check('the old card is gone at once, only the new one slides in', mid === 1, `${mid} cards in the slot`);
    await wait(500);
    check('the clicked card stays where it was', Math.abs(await top(next) - before) < 2, `moved ${await top(next) - before}`);
    const open = await page.locator('#hc-picker li').evaluateAll((l) => l.filter((li) => li.querySelector('.details')).map((li) => ({ name: li.querySelector('.nm').textContent, back: getComputedStyle(li).backgroundColor, text: getComputedStyle(li.querySelector('.details dd')).color })));
    check('only the chosen card is open, white on dark gray', JSON.stringify(open) === JSON.stringify([{ name: 'Smart Cell Emulator Card', back: 'rgb(65, 64, 66)', text: 'rgb(255, 255, 255)' }]), JSON.stringify(open));

    await page.locator('#hc-name').fill('TEST delete me');
    await page.locator('#hc-save [type="submit"]').click();
    await page.locator('#hc-saved .saved-row', { hasText: 'TEST delete me' }).waitFor();
    await page.locator('#hc-add').click();
    await wait(1500);
    check('saved, then added: the unit in the rack has the saved name', (await unit()) === 'TEST delete me|TEST delete me|universal', await unit());
    const configure = page.locator('button', { hasText: 'Configure this HIL Connect' });
    await configure.click();
    await wait(800);
    check('opened from the rack, the button updates that unit', (await page.locator('#hc-add').innerText()) === 'Update in rack' && await page.locator('#hc-rackwhere').isVisible());
    // a change to a saved one: it is no longer the saved one
    await page.locator('#hc-slots button').nth(3).click();
    await card('Blank panel').click();
    check('a changed saved one loses its name', (await page.locator('#hc-title').innerText()) === 'Custom HIL Connect' && (await page.locator('#hc-name').inputValue()) === '');
    await page.locator('#hc-add').click();
    await wait(1000);
    check('it is a Custom HIL Connect in the rack too', (await unit()) === 'custom||universal' && /Custom HIL Connect/.test(await page.locator('#ed-map').innerText()), await unit());
    await configure.click();
    await wait(800);
    await page.locator('#hc-name').fill('TEST mine');
    await page.locator('#hc-add').click();
    await wait(1000);
    check('a typed name is used without saving, and no unit is added', (await unit()) === 'TEST mine||universal' && await page.evaluate(() => window.hilViewer.state.config.items.length) === 1, await unit());
    await configure.click();
    await wait(800);
    check('the name comes back when the unit is opened again', (await page.locator('#hc-name').inputValue()) === 'TEST mine');
  } catch (e) { check('the HIL Connect panel test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** The configuration code of a HIL Connect: in the saved list, in the details of a unit, and in the admin panel. */
export async function codeTests(browser) {
  section('HIL Connect codes');
  // Typhoon's own code for the Universal HIL Connect, from the hardware team's list of ready-made ones
  const UNIVERSAL = 'N0JV3JV2JU1JU0LV0LU0KV0KU0', EMPTY = 'N0' + 'XX0'.repeat(8), NAME = 'TEST delete me';
  const ctx = await quietContext(browser, { ...SCREENS['desktop 1440×820'], permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage(), row = page.locator('#hc-saved .saved-row', { hasText: NAME }), code = row.locator('.hc-code-text');
  try {
    await page.goto(SITE);
    await appReady(page);
    await declineCookies(page);
    await page.locator('button[data-mode="hilconnect"]').click();
    const save = async (preset) => {
      await page.locator(`#hc-presets button[data-preset="${preset}"]`).click();
      await page.locator('#hc-name').fill(NAME);
      await page.locator('#hc-save [type="submit"]').click();
      await wait(800);
      return code.innerText();
    };
    check("a saved Universal has Typhoon's own code", (await save('universal')) === UNIVERSAL, await code.innerText());
    check('the code stands where the date was', await row.locator('.when').count() === 0);
    const offered = await page.locator('#hc-picker').innerText();
    check('the card list leaves out cards without a 3D model', /Digital Input/i.test(offered) && !/5Arms|PSU|no 3D model/i.test(offered), offered.replace(/\s+/g, ' ').slice(0, 300));
    await row.locator('.hc-copy').click();
    check('"Copy" copies the code', (await page.evaluate(() => navigator.clipboard.readText())) === UNIVERSAL);
    const bms = await save('bms');
    check('BMS: every cell emulator has four addresses of its own', /^N0NM1NM5NM9NM13NM17NM21/.test(bms), bms);
    // Mixed boxes. Each code was read by the formulas of Typhoon's own app, which made the same cards in the same slots of it.
    const mixed = {
      'cell emulators between CAN cards': ['N0NM4LW0NM8LX1NM12MP2NM16MO3', 'smart-cell-emulator can-relay-output smart-cell-emulator can-resistor-emulator smart-cell-emulator hv-can-resistor-emulator smart-cell-emulator hv-can-isolation-resistance-emulator'],
      'fiber cards next to BMS digital': ['N0LZ0MA0XX0XX0XX0XX0XX0KB0', 'fiber-optic-input fiber-optic-output blank-panel blank-panel blank-panel blank-panel blank-panel bms-digital'],
      'Universal, turned around': ['N0KU0KV0LU0LV0JU3JU2JV1JV0', 'digital-output digital-input analog-output analog-input current-output current-output high-voltage high-voltage'],
    };
    for (const [what, [want, cards]] of Object.entries(mixed)) {
      await page.evaluate((c) => window.hilViewer.hc.apply({ slots: Object.fromEntries(c.map((id, i) => ['ABCDEFGH'[i], id])), base: null, label: null }), cards.split(' '));
      await page.locator('#hc-name').fill(NAME);
      await page.locator('#hc-save [type="submit"]').click();
      check(`the code of ${what}`, await code.filter({ hasText: want }).waitFor({ timeout: 5000 }).then(() => true, () => false), await code.innerText());
    }
    const parts = await page.evaluate(() => ['130v-rms-ao-card', 'psu-card-0-5a'].map((id) => window.hilViewer.lib.details.products[id].sku));
    check('cards without a 3D model have the part numbers of the hardware team', parts.join() === '24526,24034', parts.join());
    check('an empty box has the code of an empty box', (await save('empty')) === EMPTY, await code.innerText());
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
    await row.locator('.hc-copy').click();
    check('where copying is blocked, the code is selected', (await page.evaluate(() => getSelection().toString())) === EMPTY);

    await page.locator('button[data-mode="rack"]').click();
    await page.evaluate(() => { const { editor } = window.hilViewer; editor.load({ rack: 'rack-42u', testbedName: 'TEST', items: [{ product: 'hil-connect-chassis', configuration: 'universal', unit: 3 }] }); });
    await wait(1500);
    await page.evaluate(() => { const { select, state } = window.hilViewer; select(state.config.items[0].id); });
    check('a selected HIL Connect shows its code in the details', (await page.locator('#details .hc-code-text').innerText()) === UNIVERSAL);

    // ---- the admin panel, with made-up requests: nothing is written to the database ----
    const admin = await ctx.newPage(), quote = (name, items) => ({ id: name, name, email: QUOTE_EMAIL_REAL, created_at: new Date().toISOString(), parts: [], config: { items } });
    await admin.addInitScript((s) => localStorage.setItem('hilcfg.session', JSON.stringify(s)), { ...owner, role: 'admin' });
    await admin.route('**/api/admin/quotes', (r) => r.fulfill({ json: [
      quote('two boxes', [{ product: 'hil606', unit: 9 }, { product: 'hil-connect-chassis', configuration: 'universal', unit: 3 }, { product: 'hil-connect-chassis', label: 'Mine', slots: {}, unit: 11 }]),
      quote('unknown card', [{ product: 'hil-connect-chassis', slots: { A: 'no-such-card' }, unit: 1 }]), { ...quote('odd', []), config: { items: [null, 5, 'x'] } }] }));
    await admin.goto(SITE + 'admin/');
    await declineCookies(admin);
    await admin.locator('.adm-tab', { hasText: 'Quote requests' }).click();
    await admin.locator('.adm-quote').first().waitFor({ timeout: 30000 });
    const said = await admin.locator('.adm-quote').evaluateAll((l) => l.map((q) => { q.open = true; return [...q.querySelectorAll('.adm-codes li')].map((li) => [li.firstChild.textContent, li.querySelector('.hc-code-text')?.textContent ?? li.lastChild.textContent]); }));
    check('a quote request lists the code of each HIL Connect', JSON.stringify(said[0]) === JSON.stringify([['U3, Universal HIL Connect', UNIVERSAL], ['U11, Mine', EMPTY]]), JSON.stringify(said[0]));
    check('a card that is not in the code list gives a reason, not a wrong code', /^No code: no-such-card/.test(said[1]?.[0]?.[1] ?? ''), JSON.stringify(said[1]));
    check('a broken setup does not break the page', said.length === 3 && said[2].length === 0, JSON.stringify(said));
  } catch (e) { check('the code test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** The ready-made racks: an admin makes one in 3D, shows it first, hides it and deletes it, and visitors see each step. Changes what the test address opens with for a moment, so it runs by itself. */
export async function readyRackTests(browser) {
  section('Ready-made racks');
  await sweep();
  const startNow = async () => (await asOwner('admin/racks')).data.racks.find((r) => r.start)?.id ?? 'sample-rack', before = await startNow();
  const ctx = await quietContext(browser, { ...SCREENS['desktop 1440×820'], racks: true }), page = await ctx.newPage(), errors = [], NAME = `${TEST_PRODUCT} rack`;
  page.on('pageerror', (e) => errors.push(e.message));
  // the admin pass only on the admin page's own storage: the configurator page never reads it
  await page.addInitScript((s) => localStorage.setItem('hilcfg.session', JSON.stringify(s)), { ...owner, role: 'admin' });
  const visitor = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(SITE);
    const poster = await p.locator('#poster').count();
    await appReady(p);
    const got = await p.evaluate(() => ({ open: document.querySelector('#ed-open').selectedOptions[0].textContent, list: [...document.querySelectorAll('#ed-open optgroup[data-kind="ready"] option')].map((o) => o.textContent), n: window.hilViewer.state.layout.items.length, left: window.hilViewer.state.layout.omitted.length, start: !!document.querySelector('#poster:not(.gone)') }));
    return { p, poster, ...got };
  };
  const card = (n) => page.locator('.adm-racks .adm-row').filter({ has: page.locator('strong', { hasText: new RegExp(`^${n}$`) }) });
  const press = async (n, what) => { await card(n).locator('button', { hasText: what }).click(); };
  const said = (re) => page.waitForFunction((t) => new RegExp(t).test(document.querySelector('.adm-status').textContent), re, { timeout: 20000 });
  const studio = page.locator('.adm-studio'), inside = page.frameLocator('#adm-editor');
  try {
    await page.goto(SITE + 'admin/');
    await declineCookies(page);
    await page.locator('.adm-tab', { hasText: 'Ready-made racks' }).click();
    await card('BMS').waitFor({ timeout: 30000 });
    check('the app\'s own four racks are listed, each with a drawing', await page.locator('.adm-racks .adm-row[data-rack^="example-"], .adm-racks .adm-row[data-rack="sample-rack"]').count() === 4 && await card('BMS').locator('.adm-strip i').count() === 9);
    const first = page.locator('.adm-racks .adm-row', { has: page.locator('.adm-first') });
    check('one is marked as the first, and it cannot be hidden', await first.count() === 1 && await first.locator('.adm-check input').isDisabled());

    // ---- make one ----
    await page.locator('.adm-tools input').fill('bms');
    await page.locator('button', { hasText: 'Make a rack' }).click();
    check('a name that exists is refused', /name already/.test(await page.locator('.adm-tools .adm-msg').innerText()));
    await page.locator('.adm-tools input').fill(NAME);
    await page.locator('.adm-from select').selectOption('example-e-drive');
    await page.locator('button', { hasText: 'Make a rack' }).click();
    await page.locator('.adm-studio.is-ready').waitFor({ timeout: 60000 });
    const shown = async (s) => inside.locator(s).isVisible();
    check('the editor has the products, and nothing meant for visitors', await shown('#ed-search') && !(await shown('#rfq')) && !(await shown('#guide')) && !(await shown('#ed-open')) && !(await shown('#parts-pdf')) && !(await shown('#mode [data-mode="desk"]')) && !(await shown('.tour')));
    await inside.locator('#ed-search').fill('Main Power');
    await inside.locator('#ed-products .prod-add').first().click();
    await wait(1200);
    await studio.locator('button', { hasText: 'Cancel' }).click();
    check('Cancel asks before it throws changes away', await studio.locator('button', { hasText: 'Throw the changes away?' }).count() === 1);
    await studio.locator('button', { hasText: 'Save rack' }).click();
    await studio.waitFor({ state: 'detached', timeout: 20000 });
    check('the saved rack is in the list with the added product', /Main Power Control Unit/.test(await card(NAME).innerText()) && await card(NAME).locator('.adm-strip i').count() === 8);
    let v = await visitor();
    check('visitors find it in the dropdown, and the page still opens as before', v.list.includes(NAME) && v.open !== NAME, JSON.stringify([v.list, v.open]));
    await v.p.locator('#ed-open').selectOption({ label: NAME });
    await wait(1500);
    const opened = await v.p.evaluate(() => { const s = window.hilViewer.state; return { n: s.layout.items.length, name: s.config.testbedName, msg: document.querySelector('#ed-msg').textContent }; });
    check('it opens with its own name and all its units', opened.n === 8 && opened.name === NAME && !opened.msg, JSON.stringify(opened));
    check('the visitor page shows nothing of the admin panel', !/admin|sign out/i.test(await v.p.locator('body').innerText()));
    await v.p.close();

    // ---- show it first ----
    await press(NAME, 'Show this one first');
    await said('opens with');
    v = await visitor();
    check('the page opens with the rack the admin chose', v.open === NAME && v.n === 8 && v.left === 0 && !v.start, JSON.stringify(v, ['open', 'n', 'left', 'start']));
    await v.p.close();
    v = await visitor();
    check('the start picture of the other rack is not shown on the next visit', v.poster === 0 && v.open === NAME);
    await v.p.close();
    check('the first one has no Delete button', await card(NAME).locator('button', { hasText: 'Delete' }).count() === 0);
    const r = await asOwner('admin/racks', { action: 'delete', id: await startNow() });
    check('and the server refuses to delete it', r.status === 409, `${r.status}`);
    await asOwner('admin/racks', { action: 'start', id: before });
    await page.locator('.adm-tab', { hasText: 'Ready-made racks' }).click();
    await card(NAME).locator('button', { hasText: 'Delete' }).waitFor({ timeout: 20000 });

    // ---- hide and delete ----
    await card(NAME).locator('.adm-check input').uncheck();
    await card(NAME).locator('button', { hasText: /^Save$/ }).click();
    await said('was saved');
    v = await visitor();
    check('a hidden rack is gone from the dropdown', !v.list.includes(NAME) && v.list.length >= 1, JSON.stringify(v.list));
    await v.p.close();
    await press(NAME, 'Delete');
    check('Delete asks once more', await card(NAME).locator('button', { hasText: 'Really delete?' }).count() === 1);
    await press(NAME, 'Really delete?');
    await card(NAME).waitFor({ state: 'detached', timeout: 20000 });
    check('and it is gone', !(await asOwner('admin/racks')).data.racks.some((x) => x.name === NAME));

    // ---- a changed rack of the app, with made-up answers: nothing is written ----
    const sent = [], setup = { version: 2, rack: 'rack-12u', testbedName: 'x', items: [{ product: 'hil606', unit: 1 }, { product: 'no-such-product', unit: 4 }, { product: 'mydrive-hil-ic7-system-module-controller-enclosure', unit: 6 }], connections: [], parallel: [] };
    await page.route('**/api/admin/racks', (route) => {
      if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, updated_at: new Date().toISOString(), updated_by: 'x' } }); }
      return route.fulfill({ json: { racks: [{ id: 'example-bms', name: 'Battery', config: setup, visible: true, start: false }] } });
    });
    await page.locator('.adm-tab', { hasText: 'Ready-made racks' }).click();
    await card('Battery').waitFor({ timeout: 20000 });
    const notes = await card('Battery').locator('.adm-notes').innerText();
    check('a rack with a product that is gone, or that lacks something, says so', /no longer exists \(no-such-product\)/.test(notes) && /Enclosure also needs/i.test(notes), notes);
    await press('Battery', 'Back to original');
    await press('Battery', 'Really go back?');
    await card('BMS').waitFor({ timeout: 20000 });
    check('"Back to original" brings the app\'s own rack back', JSON.stringify(sent) === '[{"id":"example-bms","name":"","config":null}]' && await card('BMS').locator('.adm-strip i').count() === 9, JSON.stringify(sent));
    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the ready-made rack test ran to the end', false, e.message.split('\n')[0]); }
  if ((await startNow()) !== before) await asOwner('admin/racks', { action: 'start', id: before });
  await sweep();
  await ctx.close();
}

/** The info buttons of the visitor page: a short word on the page, the explanation behind the button. */
/** "Upload your own 3D model" in the admin panel, from the file to the visitor's rack. */
export async function modelTests(browser) {
  section('Upload a 3D model');
  await sweep();
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']), page = await ctx.newPage(), errors = [], NAME = `${TEST_PRODUCT} HIL`;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((s) => localStorage.setItem('hilcfg.session', JSON.stringify(s)), { ...owner, role: 'admin' });
  const up = page.locator('.up'), next = up.locator('.btn.primary'), msg = () => up.locator('.adm-studio-msg').innerText(), step = (t) => up.locator('h3', { hasText: t }).waitFor({ timeout: 20000 });
  const give = (name, buffer) => up.locator('input[type=file]').setInputFiles({ name, mimeType: 'model/gltf-binary', buffer });
  /** Click the model, dx and dy pixels from its middle. */
  const hit = async (dx, dy) => { const b = await up.locator('.up-view canvas').boundingBox(); await page.mouse.click(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy); await wait(300); };
  const mine = async () => { const names = (await asOwner('admin/models')).data.names, id = Object.keys(names).find((k) => names[k].startsWith(NAME)); return { name: names[id], ...(await call('catalog')).data.models.find((m) => m.id === id) }; };
  try {
    await page.goto(SITE + 'admin/');
    await declineCookies(page);
    await page.locator('.adm-tab', { hasText: 'Add a product' }).click();
    const add = page.locator('.adm-form'), type = add.locator('select').nth(0), upload = add.locator('button', { hasText: 'Upload your own 3D model' });
    check('a new rack is work for a developer: the type is not offered', await type.locator('option[value="rack"]').count() === 0 && await type.locator('option').count() === 7);
    await type.selectOption('controller');
    await upload.click();
    await up.waitFor();
    const kinds = up.locator('.up-types .up-port'), picked = () => up.locator('.up-types .up-port[aria-pressed="true"]').allInnerTexts();
    check('the form asks what it is, and nothing is picked, whatever the product form says', await kinds.count() === 6 && !(await picked()).length && await next.isDisabled());
    const names = await kinds.allInnerTexts();
    check('accessories and extras are one choice, "Other rack unit", which says that it gets no cables', names.filter((t) => /Other rack unit\s+takes up space, no cables/.test(t)).length === 1 && !names.some((t) => /Accessory|Extra/.test(t)), names.join(' / '));
    // ---- what it refuses ----
    const refused = async (what, name, buffer, re) => { await give(name, buffer); await page.waitForFunction((s) => new RegExp(s).test(document.querySelector('.up .adm-studio-msg').textContent), re.source, { timeout: 15000 }).catch(() => {}); check(`${what} is refused, in plain words`, re.test(await msg()) && await next.isDisabled(), await msg()); };
    await refused('a STEP file', 'x.step', Buffer.from('ISO-10303-21;\nHEADER;'), /STEP file.*\.glb/);
    await refused('a model that is too detailed', 'x.glb', testGlb({ triangles: 60001 }), /240,004 triangles\. The most is 60,000/);
    await refused('a file that is too big', 'x.glb', Buffer.concat([testGlb(), Buffer.alloc(5 * 1024 * 1024)]), /The most is 5 MB|damaged/);
    // ---- the way through ----
    await give('My_test-device.glb', testGlb());
    await up.locator('.up-drop strong', { hasText: 'My_test-device.glb' }).waitFor({ timeout: 20000 });
    check('a file alone is not enough: it waits for the type', /choose what it is/.test(await msg()) && await next.isDisabled() && !(await picked()).length, await msg());
    const trail = async (k) => { await up.locator(`#up-type-${k}`).click(); return (await up.locator('.up-steps li').allInnerTexts()).join(); };
    const trails = [await trail('hil-connect'), await trail('hil-interface-board'), await trail('controller'), await trail('third-party'), await trail('hil-device')];
    check('every type brings its own steps', trails.join(' / ') === 'File,Front,Slot,Save / File,Front,HIL connectors,Controllers,Cables,Save / File,Front,Place,Save / File,Front,Rack,Save / File,Front,Rack,Connectors,Save', trails.join(' / '));
    check('with a file and a type it goes on', await next.isEnabled() && (await picked()).length === 1 && /Press Next/.test(await msg()), await msg());
    await next.click(); await step('Its front');
    check('it reads the size, without the feet', /482 × 88 × 303 mm/.test(await up.locator('.up-size').innerText()), await up.locator('.up-size').innerText());
    await up.locator('button', { hasText: 'Tip back' }).click();
    check('"Tip back" turns it: now it is 303 mm high', /^482 × 303 × /.test(await up.locator('.up-size').innerText()), await up.locator('.up-size').innerText());
    await up.locator('button', { hasText: 'Tip forward' }).click();
    await next.click(); await step('Its place in the rack');
    const feet = up.locator('input[type=checkbox]');
    check('the app guesses its place: rack ears, 2U, without the feet', (await up.locator('#up-it-stands').inputValue()) === 'ears' && (await up.locator('#up-height').inputValue()) === '2' && await feet.isChecked() && (await msg()) === '', await msg());
    await feet.uncheck();
    check('with its feet it would stand in the unit below: the page says so', /12 mm into the rack unit below/.test(await msg()), await msg());
    await feet.check();
    await up.locator('#up-height').selectOption('1');
    check('a height that is too low is noticed', /into the rack unit above/.test(await msg()), await msg());
    await up.locator('#up-height').selectOption('2');
    await next.click(); await step('Its connectors');
    await up.locator('#up-it-works-like').selectOption('HIL506+');
    check('it asks for the connectors one by one', await up.locator('.up-port').count() === 4 && await next.isDisabled() && /Analog IO/.test(await msg()));
    await hit(120, 10); await hit(-120, 10);
    await up.locator('.up-port[data-port="Port_HSSL"]').click(); await hit(-60, 10); await hit(60, 10);
    check('analog on the right side is refused', /analog has to be on the left/.test(await msg()) && await next.isDisabled(), await msg());
    for (const [port, dx] of [['Conn_Analog', -120], ['Conn_Digital', 120]]) { await up.locator(`.up-port[data-port="${port}"]`).click(); await up.locator('.up-looks button', { hasText: 'Front' }).click(); await hit(dx, 10); }
    check('with every connector in place the form goes on', /All connectors are in place/.test(await msg()) && await next.isEnabled(), await msg());
    await next.click(); await step('Save it');
    check('the file\'s name is a first name for the model', (await up.locator('#up-name').inputValue()) === 'My test device');
    await up.locator('#up-name').fill(NAME);
    await next.click();
    await up.waitFor({ state: 'detached', timeout: 40000 });
    const m = await mine(), at = (n) => m.info.ports.find((p) => p.name === n);
    check('the model is stored with its facts', m.info?.units === 2 && m.info.device === 'HIL506+' && m.info.triangles === 24 && Math.abs(m.info.size.height - 88) < 0.2 && m.info.ports.length === 4, JSON.stringify(m.info));
    check('a click in the view is the same place on the device', at('Conn_Analog').face === 'front' && Math.abs(at('Conn_Analog').x + at('Conn_Digital').x) < 2 && at('Conn_Analog').x < -40 && Math.abs(at('Conn_Analog').y) < 1 && at('Port_HSSL').face === 'back' && Math.abs(at('Port_HSSL').y - 303) < 1, JSON.stringify(m.info.ports));
    const stored = zlib.gunzipSync(Buffer.from(await (await fetch(`${SITE}api/models/${m.id}.${m.version}.bin`)).arrayBuffer()));
    check('the stored file has no feet and none of the maker\'s remarks', glbDoc(stored).meshes.length === 2 && !/SECRET|foot/.test(stored.toString('latin1')));
    // ---- the product ----
    check('the product takes over the type from the form', (await type.inputValue()) === 'hil-device', await type.inputValue());
    check('the new model is chosen, and it brings the rules of the HIL506+', (await add.locator('select').nth(1).inputValue()) === m.id && (await add.locator('.adm-chain select').inputValue()) === '16');
    await add.locator('.adm-grid input').nth(0).fill(NAME);
    await add.locator('.adm-grid input').nth(1).fill('T-777');
    await add.locator('button', { hasText: 'Save product' }).click();
    const row = page.locator('.adm-row').filter({ has: page.locator('strong', { hasText: NAME }) });
    await row.waitFor({ timeout: 30000 });
    check('the admin panel says it goes in the rack and on the desk', /Rack and desk/.test(await row.innerText()), (await row.innerText()).slice(0, 200));
    check('the product shows the picture of the model', await row.locator('.adm-pic img').evaluate((i) => i.decode().then(() => i.naturalWidth > 100, () => false)));
    await row.locator('button', { hasText: 'Try it in a rack' }).click();
    await page.locator('.adm-studio.is-ready').waitFor({ timeout: 60000 });
    await page.waitForFunction(() => { const s = document.querySelector('#adm-editor').contentWindow.hilViewer.state; return s.cablesOf === s.config; }, null, { timeout: 20000 });      // the 3D rack follows a moment later
    const inFrame = await page.evaluate(() => { const s = document.querySelector('#adm-editor').contentWindow.hilViewer.state; return { n: s.layout.items.length, left: s.layout.omitted.length, cables: s.config.connections.length }; });
    check('"Try it in a rack" shows it with a HIL Connect cabled to it', inFrame.n === 2 && inFrame.left === 0 && inFrame.cables === 1, JSON.stringify(inFrame));
    await page.locator('.adm-studio button', { hasText: 'Close' }).click();
    // ---- the visitor ----
    const shop = await ctx.newPage();
    shop.on('pageerror', (e) => errors.push(e.message));
    await shop.goto(SITE);
    await declineCookies(shop);
    await appReady(shop);
    await shop.locator('#ed-new').click();
    await shop.locator('#ed-search').fill(NAME);
    await shop.locator('#ed-products li .prod-add').first().click();
    await shop.waitForFunction(() => window.hilViewer.state.layout.items.length === 1, null, { timeout: 30000 });
    await wait(1500);
    const seen = await shop.evaluate(() => { const it = window.hilViewer.state.layout.items[0]; return { units: it.units, parts: document.getElementById('parts').innerText, page: document.documentElement.innerHTML.includes('SECRET') }; });
    check('a visitor puts it in the rack: 2U, and on the parts list', seen.units === 2 && /T-777/.test(seen.parts) && !seen.page, JSON.stringify(seen).slice(0, 200));
    // on the desk: a board plugs into the connectors the admin clicked on, and two of the devices make a stack
    const onDesk = await shop.evaluate(async (NAME) => {
      const h = window.hilViewer, id = [...h.lib.products.values()].find((p) => p.name === NAME)?.id, d = h.desk;
      await h.setMode('desk');
      const offered = d.data.deviceChoices.includes(id), model = h.lib.product(id).model, row = h.lib.desc(model).front_rows[0], out = { offered, bad: [] };
      for (const board of d.data.boards.filter((b) => !/^added-/.test(b))) {
        await d.load({ devices: [id], ring: false, boards: [{ id: 'b1', board, anchor: `0:${row.name}`, seats: [], partner: null }] });
        if (d.cfg.devices[0] !== id) { out.bad.push(`${board}: another device`); continue; }
        if (d.cfg.boards.length) { out.fits = (out.fits ?? 0) + 1; for (const m of d.check()) out.bad.push(`${board}: ${m}`); }
      }
      await d.load({ devices: [id, id], ring: true, boards: [] });
      return { ...out, stack: d.cfg.devices.length, par: d.cableCount.par, row, parts: document.getElementById('parts').innerText, bad: [...out.bad, ...d.check()] };
    }, NAME);
    check('the same device is offered on the desk, and the boards of the HIL506+ plug into it', onDesk.offered && onDesk.fits > 0 && !onDesk.bad.length, JSON.stringify(onDesk).slice(0, 600));
    check('its IO row is where the admin clicked', Math.abs(onDesk.row.position_mm[0] - (at('Conn_Analog').x + at('Conn_Digital').x) / 2) < 0.1 && onDesk.row.position_mm[2] === at('Conn_Analog').z, JSON.stringify(onDesk.row));
    check('two of them make a stack with a paralleling cable, on the parts list', onDesk.stack === 2 && onDesk.par === 1 && /T-777/.test(onDesk.parts), JSON.stringify(onDesk).slice(0, 400));
    await shop.close();
    // ---- change it, delete it ----
    await row.locator('button', { hasText: 'Change this 3D model' }).click();
    await step('Its place in the rack');
    await up.locator('#up-height').selectOption('3');
    await next.click(); await step('Its connectors');
    check('a model that is changed still has its connectors', /All connectors are in place/.test(await msg()), await msg());
    await next.click(); await step('Save it'); await next.click();
    await up.waitFor({ state: 'detached', timeout: 40000 });
    const now = await mine();
    check('the change is stored under the same id, as a new version', now.id === m.id && now.info.units === 3 && now.version !== m.version, JSON.stringify([m.version, now.version, now.info.units]));
    const del = row.locator('button', { hasText: 'Delete this 3D model' });
    await del.click(); await row.locator('button', { hasText: 'Really delete it?' }).click();
    await page.waitForFunction(() => /is used by/.test(document.querySelector('.adm-status').textContent), null, { timeout: 20000 });
    check('a model that a product uses cannot be deleted', (await mine()).id === m.id);
    // ---- "Other rack unit" ----
    for (const [from, to, what] of [['controller', 'third-party', 'an "Other rack unit" is saved as an Extra'], ['accessory', 'accessory', 'an accessory stays an accessory']]) {
      await page.locator('.adm-tab', { hasText: 'Add a product' }).click();
      await type.selectOption(from);
      await upload.click(); await up.waitFor();
      await up.locator('#up-type-third-party').click();
      await give('other.glb', testGlb());
      await up.locator('.up-drop strong', { hasText: 'other.glb' }).waitFor({ timeout: 20000 });
      await next.click(); await step('Its front');
      await next.click(); await step('Its place in the rack');
      await next.click(); await step('Save it');
      await up.locator('#up-name').fill(`${TEST_PRODUCT} other ${from}`);
      await next.click(); await up.waitFor({ state: 'detached', timeout: 40000 });
      check(`${what}, and goes in the rack`, (await type.inputValue()) === to && /rack/i.test(await add.locator('.adm-tag').first().innerText()), `${await type.inputValue()}, ${await add.locator('.adm-tag').first().innerText()}`);
    }
    check('no errors on either page', !errors.length, errors.join(' / '));
  } catch (e) { check('the upload test ran to the end', false, e.message.split('\n').slice(0, 3).join(' / ')); }
  await ctx.close();
  await sweep();
  const left = Object.values((await asOwner('admin/models')).data.names ?? {}).filter((n) => n.startsWith(TEST_PRODUCT));
  check('no test model is left', !left.length, left.join(', '));
}

/** The upload form for what does not stand in a rack: a HIL Connect card, a controller that sits on a board, one that stands beside the HIL devices, and an interface board. Then a visitor uses them. */
export async function partTests(browser) {
  section('Upload cards, boards and controllers');
  await sweep();
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']), page = await ctx.newPage(), errors = [], N = (n) => `${TEST_PRODUCT} ${n}`;
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);
  await page.addInitScript((s) => localStorage.setItem('hilcfg.session', JSON.stringify(s)), { ...owner, role: 'admin' });
  const up = page.locator('.up'), next = up.locator('.adm-studio-head .btn.primary'), msg = () => up.locator('.adm-studio-msg').innerText(), step = (t) => up.locator('h3', { hasText: t }).waitFor();
  const add = page.locator('.adm-form'), models = add.locator('select').nth(1), warns = () => add.locator('.adm-warn:visible').allInnerTexts(), said = () => page.locator('.adm-status').innerText();
  /** Click the model at a point that is dx, dy mm from the middle of the view, seen straight from above. px: pixels in one mm. */
  const hit = async (dx, dy, px) => { await wait(300); const b = await up.locator('.up-view canvas').boundingBox(); await page.mouse.click(b.x + b.width / 2 + dx * px, b.y + b.height / 2 - dy * px); await wait(200); };
  const start = async (kind, shape) => {
    await page.locator('.adm-tab', { hasText: 'Add a product' }).click();
    await add.locator('button', { hasText: 'Upload your own 3D model' }).click();
    await up.locator(`#up-type-${kind}`).click();
    await up.locator('input[type=file]').setInputFiles({ name: `my_${shape}.glb`, mimeType: 'model/gltf-binary', buffer: testGlb({ shape }) });
    await up.locator('.up-drop strong', { hasText: `my_${shape}.glb` }).waitFor(); await next.click();
    await step(/^2\./); await next.click(); await step(/^3\./);
  };
  const keep = async (name) => { await step('Save it'); await up.locator('#up-name').fill(N(name)); await next.click(); await up.waitFor({ state: 'detached' }); await add.locator('.adm-grid input').nth(0).fill(N(name)); };
  const row = (name) => page.locator('.adm-row').filter({ has: page.locator('strong', { hasText: N(name) }) });
  const store = async (name) => { await add.locator('button', { hasText: 'Save product' }).click(); await row(name).waitFor(); };
  const infoOf = async (name) => { const names = (await asOwner('admin/models')).data.names, id = Object.keys(names).find((k) => names[k] === N(name)); return (await call('catalog')).data.models.find((m) => m.id === id); };
  const near = (p, x, y, z) => !!p && Math.abs(p.x - x) < 0.3 && Math.abs(p.y - y) < 0.3 && Math.abs(p.z - z) < 0.3;
  const inFrame = async (button, name, ready, look) => {
    await row(name).locator('button', { hasText: button }).click();
    await page.locator('.adm-studio.is-ready').waitFor({ timeout: 60000 });
    const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith(SITE));
    await frame.waitForFunction(ready, null, { timeout: 20000 }).catch(() => {});
    const out = await frame.evaluate(look);
    out.said = await page.locator('.adm-studio .adm-studio-msg').innerText();
    await page.locator('.adm-studio button', { hasText: 'Close' }).click();
    return out;
  };
  try {
    await page.goto(SITE + 'admin/');
    await declineCookies(page);

    // ---- a controller with plugs of its own ----
    await start('controller', 'controller');
    check('a controller: the form asks what it plugs in like, and waits for the answer', /Choose what it plugs in like/.test(await msg()) && await next.isDisabled(), await msg());
    await up.locator('#up-it-plugs-in-like').selectOption('own');
    check('with plugs of its own it needs a board: the form says so', /upload the interface board it sits on/.test(await msg()) && await next.isEnabled(), await msg());
    await next.click(); await keep('ctl');
    check('and the admin page says it again', /upload the board it sits on/.test(await said()), await said());
    await store('ctl');
    const ctl = await infoOf('ctl');
    check('its foot is the middle of its underside', ctl.info.sort === 'controller' && ctl.info.stands === 'board' && !ctl.info.like && ctl.info.box.lo.join() === '-50,-30,0', JSON.stringify(ctl.info));

    // ---- a unit that stands beside the HIL devices ----
    await start('controller', 'unit');
    await up.locator('#up-it-stands').selectOption('beside');
    await next.click(); await step('Its connectors');
    await hit(-50, 40, 4.4);
    const more = up.locator('button', { hasText: 'more that look the same' });
    check('one click, and the app finds the connectors that look the same', /Add 2 more/.test(await more.innerText()));
    await more.click();
    await next.click(); await keep('unit'); await store('unit');
    const unit = await infoOf('unit');
    check('all three are stored, in the middle of each, from left to right', unit.info.stands === 'beside' && unit.info.ports.length === 3 && [-50, -10, 30].every((x, i) => near(unit.info.ports[i], x, 40, 94)), JSON.stringify(unit.info.ports));

    // ---- an interface board with a place for the first, and cables to the second ----
    await start('hil-interface-board', 'board');
    check('a board: the app finds its two HIL connectors by itself', /found the connectors by itself/.test(await msg()) && await up.locator('.up-port small', { hasText: 'done, back' }).count() === 2, await msg());
    await up.locator('.adm-check', { hasText: 'Another board plugs into its front' }).click();
    check('a board for another one in front asks for two more connectors', await up.locator('.up-port').count() === 4 && await next.isDisabled());
    await up.locator('.adm-check', { hasText: 'Another board plugs into its front' }).click();
    await up.locator('#up-its-hil-connectors').selectOption('top');
    const upwards = await up.locator('.up-port small').allInnerTexts();
    await up.locator('#up-its-hil-connectors').selectOption('back');
    check('the connectors follow the side the admin picks, and switching back restores them', upwards.join() === 'done, top,done, top' && (await up.locator('.up-port small').allInnerTexts()).join() === 'done, back,done, back', upwards.join(' / '));
    await next.click(); await step('Controllers on it');
    await up.locator('button', { hasText: 'Add a place' }).click();
    check('a place that is not clicked yet stops the form', await next.isDisabled());
    await up.locator('#up-controller').selectOption(ctl.id);
    await hit(40, -15, 3.5);
    await next.click(); await step('Connectors for cables');
    await hit(-100, 15, 3.5); await more.click();
    await next.click(); await keep('board');
    const seated = add.locator(`.adm-ticks[aria-label="Controllers"] label`, { hasText: N('ctl') }), standing = add.locator(`.adm-ticks[aria-label="Controllers"] label`, { hasText: N('unit') });
    check('a controller with a place on the board is ticked, the other one is not', await seated.locator('input').isChecked() && !(await standing.locator('input').isChecked()) && !/beside/.test(await seated.innerText()) && /stands beside the board$/.test((await standing.innerText()).trim()), await standing.innerText());
    check('a board without a HIL device is no good: a warning says so', (await warns()).some((t) => /nobody can put this board on the desk/.test(t)), (await warns()).join(' / '));
    await add.locator('.adm-ticks input[data-id="hil404"]').check();
    check('a tick takes the warning away', !(await warns()).some((t) => /on the desk/.test(t)));
    await add.locator('.adm-ticks input[data-id="hil606"]').check();
    await standing.locator('input').check();
    await store('board');
    const board = await infoOf('board'), i = board.info;
    check('the board is stored in its own frame: 0 is the middle between its plugs', near(i.plugs[0], -64.5, 0, 0) && near(i.plugs[1], 64.5, 0, 0) && i.rest.hi[1] === -10 && Math.abs(i.seats[0].x - 40) < 4 && Math.abs(i.seats[0].y + 80) < 4 && i.seats[0].accepts[0] === ctl.id && i.ports.length === 3, JSON.stringify(i));
    const desk = await inFrame('Try it on the desk', 'board', () => window.hilViewer.state.mode === 'desk' && window.hilViewer.desk.objs.size >= 3 && window.hilViewer.desk.cableCount.bnc === 3,
      () => { const d = window.hilViewer.desk, b = d.cfg.boards[0]; return { hil: d.cfg.devices[0], seat: b?.seats[0], partner: b?.partner, bnc: d.cableCount.bnc, guide: !!document.querySelector('.tour') }; });
    check('"Try it on the desk" shows the board with both controllers and three cables', /^hil(404|606)$/.test(desk.hil) && /-ctl$/.test(desk.seat) && /-unit$/.test(desk.partner) && desk.bnc === 3 && !desk.guide && /how visitors see it/.test(desk.said), JSON.stringify(desk));

    // ---- a HIL Connect card ----
    await start('hil-connect', 'card');
    check('a card: the app puts its plate where the blank panels are', (await msg()) === 'It fits the slot.', await msg());
    const right = up.locator('.adm-size input').first();
    await right.fill('30'); await right.press('Tab');
    check('a card that reaches into the next slot is noticed', /30 mm out of its slot/.test(await msg()), await msg());
    await up.locator('.adm-size input').first().fill('0'); await up.locator('.adm-size input').first().press('Tab');
    await next.click(); await keep('card');
    check('the admin is told what to fill in next', /channels and code letters/.test(await said()) && (await warns()).some((t) => /has no code/.test(t)), (await warns()).join(' / '));
    await add.locator('.adm-four input[data-key="AO"]').fill('8');
    await add.locator('input[data-key="switch-AO"]').check();
    const letters = add.locator('input[data-key="code"]');
    await letters.fill('ju');
    check('letters of another card bring a warning', (await letters.inputValue()) === 'JU' && (await warns()).some((t) => /JU is already used by the Current Output/.test(t)), (await warns()).join(' / '));
    await letters.fill('q');
    await add.locator('button', { hasText: 'Save product' }).click();
    check('one letter is not enough', /two letters, or none/.test(await add.locator('.adm-msg').innerText()));
    await letters.fill('qq');
    await store('card');
    const card = await infoOf('card');
    check('the card is stored in the frame of its slot', card.info.box.lo[1] === -228 && card.info.box.hi[1] === 10 && card.info.box.lo[0] === -20.1 && card.info.box.lo[2] === 0, JSON.stringify(card.info));
    const hc = await inFrame('Try it in a HIL Connect', 'card', () => !!window.hilViewer.hc.cards.A?.obj, () => ({ id: window.hilViewer.hc.cards.A?.id, code: document.querySelector('#hc-code').innerText }));
    check('"Try it in a HIL Connect" shows it in slot A, with its letters in the code', /-card$/.test(hc.id) && /^N0QQ0XX0/.test(hc.code), JSON.stringify(hc));

    // ---- the visitor ----
    const shop = await ctx.newPage();
    shop.on('pageerror', (e) => errors.push(e.message));
    await shop.goto(SITE);
    await declineCookies(shop);
    await appReady(shop);
    const seen = await shop.evaluate(async (P) => {
      const h = window.hilViewer, id = (n) => [...h.lib.products.values()].find((p) => p.name === `${P} ${n}`)?.id, ids = Object.fromEntries(['ctl', 'unit', 'board', 'card'].map((n) => [n, id(n)])), D = h.desk.data;
      const raw = [...D.boards, ...D.controllers, ...h.hc.cardIds].filter((x) => x.startsWith('up-')).length;
      await h.setMode('desk');
      await h.desk.load({ devices: ['hil404'], ring: false, boards: [{ id: 'b1', board: ids.board, anchor: '0:x', seats: [ids.ctl], partner: ids.unit }] });
      for (let n = 0; n < 60 && h.desk.cableCount.bnc !== 3; n++) await new Promise((r) => setTimeout(r, 100));
      const at = (k) => { const o = h.desk.objs.get(k); return o && o.target.pos.toArray().map((v) => v * 1000); }, b = at('b1'), c = at('b1/0'), hil = h.desk.devs[0].pos.toArray().map((v) => v * 1000);
      return { ids, raw, b, c, hil, parts: document.getElementById('parts').innerText, bnc: h.desk.cableCount.bnc };
    }, TEST_PRODUCT);
    check('the models alone are no products: only what an admin made of them is offered', seen.raw === 0, String(seen.raw));
    check('the board hangs on the HIL device, and the controller stands on its place', !!seen.b && !!seen.c && Math.abs(seen.b[0]) < 0.1 && Math.abs(seen.c[0] - seen.b[0] - i.seats[0].x) < 0.1 && Math.abs(seen.c[1] - seen.b[1] - i.seats[0].z) < 0.1 && Math.abs(seen.c[2] - seen.b[2] + i.seats[0].y) < 0.1, JSON.stringify([seen.b, seen.c, seen.hil]));
    check('all three are on the parts list', ['board', 'ctl', 'unit'].every((n) => seen.parts.includes(N(n))) && seen.bnc === 3, seen.parts.slice(0, 300));
    // two of these boards on one device with two rows, and a stack: nothing goes through anything
    const packed = await shop.evaluate(async (ids) => { const d = window.hilViewer.desk; await d.load({ devices: ['hil404', 'hil404'], ring: false, boards: [0, 1].map((n) => ({ id: `b${n}`, board: ids.board, anchor: `${n}:x`, seats: [ids.ctl], partner: ids.unit })) }); await new Promise((r) => setTimeout(r, 1500)); return { n: d.cfg.boards.length, bnc: d.cableCount.bnc }; }, seen.ids);
    check('two of them on two devices work as well', packed.n === 2 && packed.bnc === 6, JSON.stringify(packed));
    const pairs = await shop.evaluate(async (ids) => { const d = window.hilViewer.desk, { data } = d, bad = new Set(); let n = 0;
      const part = (b) => (b === ids.board ? { board: b, seats: [ids.ctl], partner: ids.unit } : { board: b, seats: (d.lib.desc(b).seat_anchors ?? []).map((x) => x.accepts?.find((c) => data.controllers.includes(c)) ?? null), partner: data.onBoard.find((x) => x.board === b && !x.seat)?.controller ?? null });
      const own = data.boards.filter((b) => !/^added-/.test(b));
      for (const [a, b] of [[ids.board, ids.board], ...own.flatMap((b) => [[ids.board, b], [b, ids.board]])]) { n++;
        await d.apply({ devices: ['hil606'], boards: [{ ...part(a), anchor: '0:front_row_lower' }, { ...part(b), anchor: '0:front_row_upper' }] }, false);
        if (d.cfg.boards.length < 2) bad.add(`${a}+${b}: a board is missing`); for (const m of d.check()) bad.add(`${a}+${b}: ${m}`); }
      return { n, own: own.length, bad: [...bad] }; }, seen.ids);
    check(`next to each of the app's own boards on one HIL606 nothing touches, in ${pairs.n} pairs`, pairs.n === 2 * pairs.own + 1 && pairs.own >= 8 && !pairs.bad.length, pairs.bad.slice(0, 6).join('; '));
    await shop.evaluate(() => { const h = window.hilViewer; h.editor.load({ version: 2, rack: 'rack-42u', testbedName: 'TEST', parallel: [], connections: [], items: [] }); return h.setMode('hilconnect', { slots: {} }); });
    const option = shop.locator('.card-opt', { hasText: N('card') });
    check('the card is in the visitor\'s list once, by its own name', await option.count() === 1 && await shop.locator('.card-opt', { hasText: 'Uploaded 3D model' }).count() === 0 && /8 AO/.test(await option.innerText()));
    await option.click();
    await shop.waitForFunction(() => !!window.hilViewer.hc.cards.A?.obj, null, { timeout: 20000 });
    check('its channels count', /8 \/ 32/.test(await shop.locator('#hc-meter').innerText()));
    await shop.locator('#hc-add').click();
    await shop.waitForFunction(() => window.hilViewer.state.mode === 'rack' && window.hilViewer.state.config.items.some((x) => Object.values(x.slots ?? {}).some((c) => /-card$/.test(c))), null, { timeout: 20000 });
    const config = await shop.evaluate(() => { const c = structuredClone(window.hilViewer.state.config); return { ...c, items: c.items.filter((x) => Object.values(x.slots ?? {}).some((k) => /-card$/.test(k))), connections: [], parallel: [] }; });
    check('the HIL Connect with it goes into the rack', config.items.length === 1);

    // ---- change the board, then delete ----
    await page.getByLabel('Search products').fill(N('board'));
    await row('board').locator('button', { hasText: 'Change this 3D model' }).click();
    await step('Its HIL connectors'); await next.click(); await step('Controllers on it');
    check('a board that is changed still has its place, and the controller stands there', /check that the controller sits right/.test(await msg()) && (await up.locator('#up-controller').inputValue()) === ctl.id, await msg());
    await up.locator('button', { hasText: 'Turn by 90°' }).click();
    await next.click(); await step('Connectors for cables');
    check('and its connectors', /3 connectors/.test(await msg()), await msg());
    await next.click(); await step('Save it'); await next.click();
    await up.waitFor({ state: 'detached' });
    const turned = await infoOf('board');
    check('the change is stored under the same id, and nothing else moved', turned.id === board.id && turned.version !== board.version && JSON.stringify({ ...turned.info, seats: 0 }) === JSON.stringify({ ...i, seats: 0 }) && turned.info.seats[0].turn === 90, JSON.stringify(turned.info));
    await asOwner('admin/products', { action: 'delete', id: seen.ids.card });
    await shop.reload(); await appReady(shop);
    const without = await shop.evaluate(async (c) => { const h = window.hilViewer; h.editor.load(c); await new Promise((r) => setTimeout(r, 2500)); const it = h.state.layout.items[0]; return { n: h.state.layout.items.length, left: h.state.layout.omitted.length, a: it?.cards?.A }; }, config);
    check('a saved rack still opens after its card was deleted: that slot is empty', without.n === 1 && without.left === 0 && without.a === 'blank-panel', JSON.stringify(without));
    check('no errors on either page', !errors.length, errors.join(' / '));
  } catch (e) { check('the test of cards, boards and controllers ran to the end', false, e.message.split('\n').slice(0, 4).join(' / ')); }
  await ctx.close();
  await sweep();
  const left = Object.values((await asOwner('admin/models')).data.names ?? {}).filter((n) => n.startsWith(TEST_PRODUCT));
  check('no test model is left', !left.length, left.join(', '));
}

export async function hintTests(browser) {
  section('Info buttons');
  for (const [screen, touch] of [['desktop 1440×820', false], ['phone 375×667', true]]) {
    const ctx = await quietContext(browser, SCREENS[screen]), page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.grantPermissions(['clipboard-write'], { origin: new URL(SITE).origin });
    await page.addLocatorHandler(page.locator('.cky-consent-container'), async () => { await page.locator('.cky-btn-reject').first().click(); });
    const name = (t) => `${touch ? 'phone' : 'computer'}: ${t}`, pop = page.locator('.hint-pop');
    /** Open the button named `about`, read its text, close it. */
    const says = async (about) => {
      const b = page.locator(`.hint-i[aria-label="Info: ${about}"]:visible`);
      await b.scrollIntoViewIfNeeded();
      if (touch) await b.tap(); else await b.hover();
      await pop.waitFor({ timeout: 5000 });
      const text = await pop.innerText(), at = await pop.boundingBox(), size = page.viewportSize();
      const inside = at.x >= 0 && at.y >= 0 && at.x + at.width <= size.width && at.y + at.height <= size.height;
      await page.keyboard.press('Escape');
      return inside ? text : `off the screen: ${JSON.stringify(at)}`;
    };
    try {
      await page.goto(SITE);
      await appReady(page);
      const list = page.locator('#ed-products');
      check(name('the product list does not repeat how a negotiated device is made'), !/negotiated/.test(await list.innerText()));
      const made = await page.evaluate(() => window.hilViewer.editor.entries().find((e) => e.made)?.name);
      await page.locator('#ed-search').fill(made);
      await list.locator('button.prod').first().click();
      check(name('an opened one says it once'), (await list.innerText()).match(/negotiated/g)?.length === 1);
      check(name('Add to rack'), /lowest free space/.test(await says('Add to rack')));
      await page.locator('#ed-link').click();
      check(name('a copied link'), /on any computer/.test(await says('Link copied')));
      await page.locator('#ed-new').click();
      check(name('no cables yet'), /come by themselves/.test(await says('None yet')) && (await page.locator('#ed-links').innerText()).trim() === 'None yet');
      // a list that is drawn again while its text is open
      await page.locator('.hint-i[aria-label="Info: None yet"]').click();
      await page.evaluate(() => window.hilViewer.editor.renderCables());
      await page.waitForFunction(() => document.querySelector('.hint-pop').hidden, null, { timeout: 5000 });
      check(name('the text goes when its button is gone'), true);
      await page.locator('#mode [data-mode="desk"]').click();
      await page.locator('#lbl-desk-map .hint-i').waitFor({ timeout: 30000 });
      check(name('the 2D view of the desk'), /Click a \+/.test(await says('2D view')));
      check(name('the ring'), /closes the ring/.test(await says('Paralleling')));
      await page.locator('#mode [data-mode="hilconnect"]').click();
      await page.locator('#lbl-hc-save .hint-i').waitFor({ timeout: 30000 });
      check(name('where a HIL Connect is saved'), (await says('Save or use it')) === 'Saved in this browser only.');
      check(name('no error on the page'), !errors.length, errors.join('; '));
    } catch (e) { check(name('the test ran to the end'), false, e.message.split('\n')[0]); }
    await ctx.close();
  }
}

export async function browserTests(only = null) {
  const browser = await openChrome();
  const phones = Object.keys(SCREENS).filter((s) => s.startsWith('phone')), wide = Object.keys(SCREENS).filter((s) => !s.startsWith('phone'));
  const halves = { 'guide-phone': (b) => guideTests(b, phones), 'guide-wide': (b) => guideTests(b, wide) };
  if (halves[only]) { try { await halves[only](browser); } finally { await browser.close(); } return; }
  const groups = { visitor: visitorTests, view: viewTests, rack: rackTests, desk: deskTests, desksaving: deskSavingTests, cables: cableTests, depth: depthTests, saving: savingTests, hilconnect: hilConnectTests, codes: codeTests, racks: readyRackTests, models: modelTests, parts: partTests, admin: adminTests, hints: hintTests, guide: guideTests };
  try {
    for (const [name, run] of Object.entries(groups)) if (!only || only === name) await run(browser);
  } finally { await browser.close(); }
  note('Not covered: a real finger on a real phone, and how the 3D picture looks.');
}
