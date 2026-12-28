// Browser tests: the real pages in the Chrome of this PC, clicked the way a person would.
import fs from 'node:fs';
import { SITE, SCREENS, section, check, note, wait, call, asOwner, owner, sweep, removeTestQuotes, randomPassword, openChrome, quietContext, appReady, declineCookies,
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
      'Breakout Box F', 'Remote IO', 'MyDrive HIL IC7 Frequency Converter', 'MyDrive HIL IC7 System Module HIL Connect', 'MyDrive HIL IC7 System Module Controller Enclosure', 'Power Electronics Gen3 HIL Compatible Device',
      'EPC M HIL Compatible - System', 'EPC M HIL Compatible - 500kVA Module', 'SEL735 Power Quality Meter', 'SEL851 Feeder Protection Relay', 'ComAp InteliGen 1000 Genset Controller', 'DeepSea 8610 MKII Genset Controller', 'AIT HIL Controller'];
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
  } catch (e) { check('the 3D view test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

/** Rack sizes, doors and side panels, dimensions, the new products, and how the cables run. */
export async function rackTests(browser) {
  section('Racks: sizes, doors, dimensions, cables');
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
    check('the page opens with the 42U rack, all doors hidden, dimensions in millimeters', r.id === 'rack-42u' && r.front === 0 && r.dims.join() === 'Width 634 mm,Depth 634 mm,Height 2,164 mm' && !r.frontShown && [...r.back, ...r.sides].every((h) => h.deg === 0 && !h.shown), JSON.stringify(r).slice(0, 200));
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
    const gone = /[^\n]*\b(tidy|shortest|housing|commercial|HILCore (Pro|Max)|cable products|external monitor)\b[^\n]*/i;
    check('no choice of cable route, cable housing or HILCore level', !gone.test(menu.text), gone.exec(menu.text)?.[0]);

    check('one row of five icons: undo, redo, empty, save, link', await page.evaluate(() => { const b = [...document.querySelectorAll('#tour-rack .icons button')], y = b.map((x) => x.getBoundingClientRect().top); return b.length === 5 && y.every((t) => t === y[0]) && b.every((x) => x.title && x.getAttribute('aria-label') && !x.innerText.trim()); }));

    // ---- the View button holds what changes the picture and not the rack ----
    const inView = ['#door', '#sides', '#show-dims', '#show-desk', '#show-io', '#show-par', '#show-pc', '#units'];
    const hiddenAll = async () => (await Promise.all(inView.map((s) => page.locator(s).isVisible()))).every((v) => !v);
    check('doors, sizes and the Show switches are out of the way until "View" is pressed', await hiddenAll() && await page.evaluate((l) => l.every((s) => !document.querySelector('.panel ' + s)), inView));
    await page.locator('#view-btn').click();
    check('"View" opens them all', (await Promise.all(inView.map((s) => page.locator(s).isVisible()))).every(Boolean));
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
        out.push({ id: m.id, door: names.some((n) => /elephant/i.test(n)), glass: names.includes('DoorGlass'), side: names.some((n) => /sidelogo/.test(n)) });
      }
      return out;
    });
    check('no rack has the elephant on its front door, and the side panels keep their logo', logos.length === 9 && logos.every((l) => !l.door && l.glass) && logos.filter((l) => l.side).length === 7, JSON.stringify(logos));

    // ---- dimensions ----
    check('there is no scale figure to show', await page.locator('#show-figure').count() === 0);
    check('dimensions show width, depth, height and the floor space with doors open', ['Width 634 mm', 'Depth 634 mm', 'Height 2,164 mm'].every((t) => r.dims.includes(t)) && r.dims.some((t) => /^Floor space with doors open: [\d,]+ × [\d,]+ mm$/.test(t)), r.dims.join(' | '));
    await click('#sides button[data-sides="closed"]');
    await click('#door button[data-door="closed"]');
    r = await rack();
    check('with everything closed the floor space line is gone and the desk is back', r.dims.length === 3 && r.desk === 0, r.dims.join(' | '));
    await click('#units button[data-unit="in"]');
    r = await rack();
    check('the units switch to inches', r.dims.join() === 'Width 25.0 in,Depth 25.0 in,Height 85.2 in', r.dims.join(' | '));
    await click('#units button[data-unit="mm"]');
    check('and back to millimeters', (await rack()).dims.includes('Height 2,164 mm'));
    await page.locator('#show-dims').uncheck();
    check('dimensions can be switched off', !(await rack()).dims.length);

    await page.keyboard.press('Escape');

    // ---- sizes ----
    const heights = await page.locator('#rack-size button').allInnerTexts();
    check('six rack heights are offered', heights.join() === '12U,24U,27U,33U,37U,42U', heights.join());
    const seen = [];
    for (const h of heights) {
      await click(`#rack-size button:text-is("${h}")`);
      const n = (await rack()).bases.length;
      for (let i = 0; i < n; i++) {
        await click(`#rack-base button >> nth=${i}`);
        r = await rack();
        const name = r.id.replace('rack-', '').replace('u-80', 'U-80TH').replace(/u$/, 'U-60TH'), detailed = !['rack-12u', 'rack-24u'].includes(r.id);
        seen.push({ id: r.id, ok: r.sidesRow === detailed && (r.sides.length === 2) === detailed && (r.back.length > 0) === detailed && (!detailed || r.parts.includes(name)),
          saw: `${r.id}: side switch ${r.sidesRow}, sides ${r.sides.length}, back doors ${r.back.length}, ${/Server Rack[^\t\n]*/.exec(r.parts)?.[0] ?? 'no rack in the parts list'}` });
      }
    }
    check('nine racks open, each with its own name in the parts list', seen.length === 9 && new Set(seen.map((s) => s.id)).size === 9 && seen.every((s) => s.ok), seen.filter((s) => !s.ok).map((s) => s.saw).join(' · ') || seen.map((s) => s.id).join(', '));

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
      for (const h of ['12U', '27U', '33U', '37U']) { await p.locator(`#rack-size button:text-is("${h}")`).click(); await wait(500); }
      await p.waitForFunction(() => window.hilViewer.state.rack.startsWith('rack-37u'), null, { timeout: 30000 });
      const wrong = await p.evaluate(() => [...window.wrongRacks]);
      check('quick clicks on a slow connection never mix two racks', wrong.length === 0, wrong.join(', '));
    } finally { await quick.close(); }

    // ---- cables ----
    const cables = await page.evaluate(() => {
      const { cables: { cables }, cableDraw } = window.hilViewer.state, io = cables.filter((c) => c.type === 'io'), par = cables.filter((c) => c.type === 'par');
      return { io: io.length, plugs: io.every((c) => c.plugs.length === 2), drawn: Math.max(0, ...cableDraw.group.children.filter((m) => m.name === 'IO cable plugs').map((m) => m.count)),
        par: par.length, side: par.every((c) => c.route.some((w) => Math.abs(w.p[0]) > 230)), broken: cables.filter((c) => c.route.some((w) => w.p.some((v) => !Number.isFinite(v)))).length };
    });
    check('every IO cable has a plug at both ends', cables.io > 0 && cables.plugs && cables.drawn === cables.io * 2, JSON.stringify(cables));
    check('paralleling cables run down the side of the rack', cables.par > 0 && cables.side && !cables.broken, JSON.stringify(cables));

    // ---- the desk: boards and controllers apart, in the menu and on the desk ----
    await page.evaluate(() => window.hilViewer.setMode('desk'));
    await wait(1500);
    const desk = await page.evaluate(() => ({ boards: document.querySelectorAll('#desk-boards li').length, controllers: document.querySelectorAll('#desk-controllers li').length,
      both: [...document.querySelectorAll('#desk-boards li')].some((b) => [...document.querySelectorAll('#desk-controllers li')].some((c) => c.innerText === b.innerText)),
      clash: window.hilViewer.desk.check(), text: document.querySelector('.panel').innerText }));
    check('interface boards and controllers have a list each', desk.boards > 3 && desk.controllers > 3 && !desk.both, JSON.stringify([desk.boards, desk.controllers]));
    check('nothing on the desk overlaps or hangs over the edge', desk.clash.length === 0, JSON.stringify(desk.clash));
    check('the desk menu has no monitor switch and no HILCore choice', !gone.test(desk.text), gone.exec(desk.text)?.[0]);
    await page.evaluate(() => window.hilViewer.setMode('rack'));
    await wait(1500);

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
    await add('HIL Connect, Universal');
    let l = await links();
    check('a HIL Connect alone in the rack waits for a HIL device, and the Cables list says so', !l.io && /No cable yet/.test(l.list), JSON.stringify(l));
    await add('HIL606');
    l = await links();
    check('a new HIL device takes the unit that waits', l.io === 'universal@1 > hil606@7', JSON.stringify(l));
    await add('HIL Connect, BMS');
    await add('HIL606');
    l = await links();
    check('a new HIL Connect goes to the nearest HIL device with a free row', l.io === 'bms@9 > hil606@7, universal@1 > hil606@7', JSON.stringify(l));
    await page.locator('#ed-undo').click(); await page.locator('#ed-undo').click(); await wait(900);
    check('one undo takes back the unit together with its cable', (await links()).io === 'universal@1 > hil606@7');
    await page.locator('#ed-redo').click(); await page.locator('#ed-redo').click(); await wait(900);

    await page.locator('#ed-map .unit', { hasText: 'HIL Connect, Universal' }).click(); await wait(900);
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
    await page.locator('#ed-links li', { hasText: 'HIL Connect, BMS' }).locator('button.row-btn').click(); await wait(600);
    check('a click on a cable in the list lights it up, both ribbons', await page.evaluate(() => { const s = window.hilViewer.state; return s.cableGroup.length === 2 && s.cableGroup.every((i) => s.cables.cables[i].type === 'io') && s.selectedCable != null; }));
    await page.locator('#ed-links li', { hasText: 'HIL Connect, BMS' }).locator('button.rm').click(); await wait(900);
    await add('HIL606');
    l = await links();
    check('a cable the visitor took off does not come back by itself', l.io === 'universal@1 > hil606@15' && /No cable yet/.test(l.list), JSON.stringify(l));

    // ---- a small controller without rack ears ----
    await click('#ed-new');
    await page.locator('#ed-search').fill('SEL735 Power');
    await page.locator('#ed-products li', { hasText: 'SEL735 Power Quality Meter' }).locator('.prod-add').click();
    await wait(1600);
    const sel = await page.evaluate(() => ({ items: window.hilViewer.state.config.items.map((i) => [i.product, i.carries]), parts: document.querySelector('#parts').innerText }));
    check('a small controller comes on a rack shelf, and is not listed as a HIL device', JSON.stringify(sel.items) === '[["rack-shelf-1u","sel735-power-quality-meter"]]' && /Rack shelf, 1U/.test(sel.parts) && !/HILCore/.test(sel.parts), JSON.stringify(sel).slice(0, 200));
    check('no error on the page', !errors.length, errors.join('; '));
  } catch (e) { check('the rack test ran to the end', false, e.message.split('\n')[0]); }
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
    const d37 = await addDeep('37U'), d12 = await addDeep('12U');
    check('where a height has no deep rack of the same width, the nearest one is used', d37.rack === 'rack-37u-80' && d12.rack === 'rack-27u-80', JSON.stringify([d37.rack, d12.rack]));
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
    check('the BMS rack is deep enough for its power supply', await page.evaluate(() => window.hilViewer.state.config.rack === 'rack-42u-80' && document.querySelector('#ed-msg').hidden));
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
    await page.locator('#rack-size button:text-is("27U")').click();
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

export async function visitorTests(browser) {
  section('Visitor page');
  const ctx = await quietContext(browser, SCREENS['desktop 1440×820']);
  const page = await ctx.newPage();
  const asked = [];
  page.on('request', (r) => { if (r.url().startsWith(SITE + 'api/')) asked.push(r.url().slice(SITE.length)); });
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
    dl = page.waitForEvent('download', { timeout: 60000 });
    await page.locator('#q-pdf').click();
    pdf = await isPdf(await dl);
    check('"Download PDF" after the request saves a PDF', pdf.ok, `${pdf.name}, ${pdf.kb} KB`);

    const rows = (await asOwner('admin/quotes')).data;
    const q = Array.isArray(rows) ? rows.find((x) => x.name === 'TEST Delete-me') : null;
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
    check('four tabs: Products, Add a product, Team and roles, Quote requests', await page.locator('.adm-tab').count() === 4);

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
    check('the products show the app\'s own rules as ticks', (await ticked('hil404')).join() === 'hil404' && (await ticked('hil506-plus')).sort().join() === 'hil506-plus,hil606' && (await ticked('remote-io')).join() === 'hil606,HIL604',
      JSON.stringify([await ticked('hil404'), await ticked('hil506-plus'), await ticked('remote-io')]));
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
    await tab('Add a product').click();
    await add.locator('.adm-grid input').nth(0).fill(`${TEST_PRODUCT} tall rack`);
    await add.locator('select').nth(0).selectOption('rack');
    await add.locator('.adm-size input').nth(0).fill('47');
    await add.locator('.adm-size input').nth(2).fill('90');
    await add.locator('button', { hasText: 'Save product' }).click();
    await page.locator('.adm-row strong', { hasText: 'tall rack' }).waitFor({ timeout: 30000 });
    await tab('Add a product').click();
    await add.locator('.adm-grid input').nth(0).fill(`${TEST_PRODUCT} compatible`);
    await add.locator('select').nth(0).selectOption('hil-compatible');
    await add.locator('select').nth(1).selectOption('epc-power-pd-cab-hil-compatible-device');
    await add.locator('.adm-ticks input[data-id="hil606"]').uncheck();
    await add.locator('button', { hasText: 'Save product' }).click();
    await page.locator('.adm-row strong', { hasText: 'compatible' }).first().waitFor({ timeout: 30000 });

    const shop = await ctx.newPage();
    await shop.addLocatorHandler(shop.locator('.cky-consent-container'), async () => { await shop.locator('.cky-btn-reject').first().click(); });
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
      const d = lib.desc(rack.id);
      return { units: d.rack_units, outer: d.outer_mm, buttons: [...document.querySelectorAll('#rack-size button')].map((b) => b.textContent), hils: of('compatible').specs?.hils };
    }, TEST_PRODUCT);
    check('the new rack is offered at its own size', seen.units === 47 && seen.outer.depth === 934 && seen.outer.width === 634 && seen.buttons.includes('47U'), JSON.stringify(seen));
    await shop.locator('#rack-size button', { hasText: '47U' }).click();
    await shop.waitForFunction(() => window.hilViewer.state.layout.rack.units === 47, null, { timeout: 30000 });
    check('and it stands in the 3D view', await shop.evaluate(() => { const r = window.hilViewer.state.rackObj.root; r.updateMatrixWorld(true); let top = 0; r.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); top = Math.max(top, o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).max.y); } }); return top > 2.3 && top < 2.5; }));
    await shop.locator('#ed-search').fill(`${TEST_PRODUCT} compatible`);
    await shop.locator('#ed-products li .prod-add').first().click();
    await shop.locator('#ed-search').fill('HIL606');
    await shop.locator('#ed-products li', { hasText: 'HIL606' }).first().locator('.prod-add').click();
    await shop.waitForFunction(() => window.hilViewer.state.config.items.length === 3, null, { timeout: 30000 });
    const said = await shop.evaluate(async (P) => {
      const h = window.hilViewer, c = h.state.config, id = [...h.lib.products.values()].find((p) => p.name === `${P} compatible`).id;
      h.select(c.items.find((i) => i.product === id).id);
      document.querySelector('#sel-tools [data-do="cable"]').click();
      return { msg: document.querySelector('#link-bar').textContent, n: h.state.config.connections.length };
    }, TEST_PRODUCT);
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
  check('no test admin is left', team.every((p) => p.source === 'setup'));
}

/** All groups, or only the named one. */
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
      await page.locator('#hc-save button').click();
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
      'fiber cards next to BMS digital': ['N0LZ1MA1XX0XX0XX0XX0XX0KB0', 'fiber-optic-input fiber-optic-output blank-panel blank-panel blank-panel blank-panel blank-panel bms-digital'],
      'Universal, turned around': ['N0KU0KV0LU0LV0JU3JU2JV1JV0', 'digital-output digital-input analog-output analog-input current-output current-output high-voltage high-voltage'],
    };
    for (const [what, [want, cards]] of Object.entries(mixed)) {
      await page.evaluate((c) => window.hilViewer.hc.apply({ slots: Object.fromEntries(c.map((id, i) => ['ABCDEFGH'[i], id])), base: null, label: null }), cards.split(' '));
      await page.locator('#hc-save button').click();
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
    check('a quote request lists the code of each HIL Connect', JSON.stringify(said[0]) === JSON.stringify([['U3, HIL Connect, Universal', UNIVERSAL], ['U11, HIL Connect, Mine', EMPTY]]), JSON.stringify(said[0]));
    check('a card that is not in the code list gives a reason, not a wrong code', /^No code: no-such-card/.test(said[1]?.[0]?.[1] ?? ''), JSON.stringify(said[1]));
    check('a broken setup does not break the page', said.length === 3 && said[2].length === 0, JSON.stringify(said));
  } catch (e) { check('the code test ran to the end', false, e.message.split('\n')[0]); }
  await ctx.close();
}

export async function browserTests(only = null) {
  const browser = await openChrome();
  const phones = Object.keys(SCREENS).filter((s) => s.startsWith('phone')), wide = Object.keys(SCREENS).filter((s) => !s.startsWith('phone'));
  const halves = { 'guide-phone': (b) => guideTests(b, phones), 'guide-wide': (b) => guideTests(b, wide) };
  if (halves[only]) { try { await halves[only](browser); } finally { await browser.close(); } return; }
  const groups = { visitor: visitorTests, view: viewTests, rack: rackTests, depth: depthTests, saving: savingTests, codes: codeTests, admin: adminTests, guide: guideTests };
  try {
    for (const [name, run] of Object.entries(groups)) if (!only || only === name) await run(browser);
  } finally { await browser.close(); }
  note('Not covered: a real finger on a real phone, and how the 3D picture looks.');
}
