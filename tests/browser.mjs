// Browser tests: the real pages in the Chrome of this PC, clicked the way a person would.
import fs from 'node:fs';
import { SITE, SCREENS, section, check, note, wait, call, asOwner, sweep, removeTestQuotes, randomPassword, openChrome, quietContext, appReady, declineCookies,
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
    const n = await during(1200, () => page.locator('#door button[data-door="open"]').click());
    check('a change in the menu (open the door) is drawn', n >= 1, `${n} pictures`);

    // ---- product pictures, one-click add, the buttons on the unit, dragging ----
    const units = () => page.evaluate(() => window.hilViewer.state.config.items.length);
    const selected = () => page.evaluate(() => { const h = window.hilViewer, it = h.state.config.items.find((i) => i.id === h.state.selectedId); return it ? { product: it.product, unit: it.unit } : null; });
    await page.locator('#ed-new').click();
    await page.locator('#ed-confirm-yes').click();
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
    const cannot = ['SEL751 Feeder Protection Relay', 'F28379D LaunchPad', 'MyDrive HIL IC7 Frequency Converter'];
    check('products that cannot go in a rack are not offered', cannot.every((n) => list.catalogue.includes(n) && !list.names.includes(n)), cannot.filter((n) => list.names.includes(n)).join(', '));
    check('the six plain boxes are offered', ['16-Port Rack Mount Switch', 'Rack Mount Router', 'Rack Mount Industrial Computer (with Setup)', 'Rack Mounted PC (Windows)', 'Smart Power Distribution Unit', 'Programmable Power Supply 3 channel'].every((n) => list.names.includes(n)));
    check('HIL101 and HIL404 are listed once each', ['HIL101', 'HIL404'].every((d) => list.names.filter((n) => n.includes(d)).length === 1));
    // the filter: groups switch on and off one by one, and add up; none on shows everything
    const cat = (k) => page.locator(`#ed-cats button[data-cat="${k}"]`), shown = () => page.locator('#ed-products .prod').count();
    const all = await shown();
    await cat('device').click();
    const one = await shown();
    await cat('third').click();
    const two = await shown();
    check('two filters together show both groups', one > 0 && two > one && two < all && await page.locator('#ed-cats button[aria-pressed="true"]').count() === 2, `${one}, ${two} of ${all}`);
    await cat('device').click(); await cat('third').click();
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

/** Naming, saving, reopening and sharing a rack. */
export async function savingTests(browser) {
  section('Saving a rack and sharing its link');
  const ctx = await quietContext(browser, { ...SCREENS['desktop 1440×820'], permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage(), A = 'TEST rack A', B = 'TEST rack B';
  const state = (p = page) => p.evaluate(() => { const c = window.hilViewer.state.config; return { door: c.testbedName, items: c.items.map((i) => [i.product, i.unit]) }; });
  const name = page.locator('#ed-name'), saved = () => page.locator('#ed-open option:not([value=""])').allInnerTexts();
  const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#ed-save-msg').textContent), re, { timeout: 10000 });
  const save = async (n) => { await name.fill(n); await page.locator('#ed-save button[type=submit]').click(); };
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
    await page.locator('#ed-confirm-yes').click();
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
    await page.locator('#ed-save button[type=submit]').click();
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
    check('the other browser does not see the saved racks', await there.locator('#ed-open option:not([value=""])').count() === 0);
    await other.close();

    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
    await page.locator('#ed-link').click();
    await page.locator('#ed-save-msg .copybox').waitFor({ timeout: 10000 });
    check('where copying is blocked, the link shows in a box', (await page.locator('#ed-save-msg .copybox').inputValue()) === link);

    // the units whose rear connectors are guesses: the visitor is not told
    const notes = await page.evaluate(async () => {
      const h = window.hilViewer, out = [];
      for (const b of document.querySelectorAll('#ed-examples button')) { b.click(); await new Promise((r) => setTimeout(r, 2500)); out.push(...(h.state.cables?.notes ?? []), document.querySelector('.panel').innerText); }
      return out.join(' ');
    });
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
    check('product names follow the brand: HIL506 without a plus, HIL Compatible with capitals', /HIL506(?!\+)/.test(names) && !/HIL506\+/.test(names) && /HIL Compatible/.test(names) && !/HIL compatible/.test(names));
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
    await add.locator('select').nth(0).selectOption('3');
    await add.locator('select').nth(1).selectOption('white');
    await add.locator('button', { hasText: 'Save product' }).click();
    const row = page.locator('.adm-row', { hasText: name });
    await row.waitFor({ timeout: 30000 });
    check('a new product is saved and shown in the list', /added · plain box, 3U/.test(await row.innerText()));

    const shop = await ctx.newPage();
    await shop.addLocatorHandler(shop.locator('.cky-consent-container'), async () => { await shop.locator('.cky-btn-reject').first().click(); });
    await shop.goto(SITE);
    await appReady(shop);
    check('a signed-in admin is still a plain visitor on the configurator page', !/sign out|admin/i.test(await shop.locator('body').innerText()));
    await shop.locator('#ed-new').click();
    await shop.locator('#ed-confirm-yes').click();
    await shop.locator('#ed-search').fill(TEST_PRODUCT);
    const prod = shop.locator('#ed-products li', { hasText: name });
    check('the new product is in the visitor\'s product list', await prod.count() === 1);
    await prod.locator('button.prod').click();
    await prod.locator('.prod-act button', { hasText: 'Add to rack' }).click();
    await shop.waitForFunction(() => /T-555/.test(document.getElementById('parts').innerText), null, { timeout: 30000 }).catch(() => {});
    const placed = await shop.evaluate(() => ({ msg: document.querySelector('#ed-products .prod-note')?.innerText ?? '', parts: document.getElementById('parts').innerText }));
    check('it can be put into the rack and shows in the parts list', /Added at U1/.test(placed.msg) && /T-555/.test(placed.parts), placed.msg);
    await shop.close();

    const del = row.locator('button', { hasText: 'Delete' });
    await del.click();
    check('Delete asks once more', (await row.locator('button.adm-danger').innerText()) === 'Really delete?');
    await row.locator('button.adm-danger').click();
    await row.waitFor({ state: 'detached', timeout: 30000 });
    const cat = (await call('catalog')).data;
    check('the product is gone for visitors too', Array.isArray(cat) && !cat.some((x) => (x.look?.name ?? '').startsWith(TEST_PRODUCT)));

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

export async function browserTests() {
  const browser = await openChrome();
  try {
    await visitorTests(browser);
    await viewTests(browser);
    await savingTests(browser);
    await adminTests(browser);
    await guideTests(browser);
  } finally { await browser.close(); }
  note('Not covered: a real finger on a real phone, and how the 3D picture looks.');
}
