// Browser tests: the real pages in the Chrome of this PC, clicked the way a person would.
import fs from 'node:fs';
import { SITE, SCREENS, section, check, note, wait, call, asOwner, sweep, removeTestQuotes, randomPassword, openChrome, quietContext, appReady, declineCookies,
  TEST_EMAIL, TEST_EMAIL_2, TEST_PRODUCT } from './lib.mjs';

const GUIDE_STEPS = { rack: 10, Desk: 5, 'HIL Connect': 6 };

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

async function guideTests(browser) {
  for (const [screen, options] of Object.entries(SCREENS)) {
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

/** Is this file a PDF of a sensible size? */
async function isPdf(download) {
  const file = await download.path();
  const buf = fs.readFileSync(file);
  return { ok: buf.subarray(0, 5).toString() === '%PDF-' && buf.length > 30000, kb: Math.round(buf.length / 1024), name: download.suggestedFilename() };
}

async function visitorTests(browser) {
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
      priceBox: !document.getElementById('price-box').hidden, parts: document.getElementById('parts').innerText,
      canvas: !!document.querySelector('#view canvas'), triangles: window.hilViewer.stats().triangles,
    }));
    check('the 3D picture is drawn', seen.canvas && seen.triangles > 1000, `${seen.triangles} triangles`);
    check('no sign-in link and no admin control', !/sign in|sign out|admin/i.test(seen.text) && !seen.adminLink);
    check('no price box and no prices in the parts list', !seen.priceBox && !/€|\$|\bEUR\b|\bUSD\b|\bCHF\b/.test(seen.parts));
    check('the page never asks the server for prices or sign-in', !asked.some((u) => /^api\/(prices|login|admin)/.test(u)), asked.join(', '));

    let dl = page.waitForEvent('download', { timeout: 60000 });
    await page.locator('#parts-pdf').click();
    let pdf = await isPdf(await dl);
    check('"Download PDF" under the parts list saves a PDF', pdf.ok, `${pdf.name}, ${pdf.kb} KB`);

    await page.locator('#rfq').click();
    const form = page.locator('dialog.qdlg[open] form');
    await form.locator('[name=firstname]').fill('TEST');
    await form.locator('[name=lastname]').fill('Delete-me');
    await form.locator('[name=email]').fill('test-delete-me@example.com');
    await form.locator('[name=company]').fill('TEST University');
    await form.locator('[name=country]').selectOption('Serbia');
    await form.locator('[name=job]').selectOption('Researcher');
    await form.locator('[name=vertical]').selectOption('Academia');
    await form.locator('[name=consent]').check();
    await form.locator('#q-send').click();
    await page.waitForFunction(() => !document.querySelector('.rfq-done').hidden || !document.querySelector('#q-err').hidden, null, { timeout: 30000 });
    const done = await page.evaluate(() => ({ ok: !document.querySelector('.rfq-done').hidden, err: document.querySelector('#q-err').textContent, parts: document.getElementById('parts').innerText }));
    check('the quote form sends and says thank you', done.ok, done.err);
    check('"Academia" switches the parts list to the academic items', /for Academia/.test(done.parts));
    dl = page.waitForEvent('download', { timeout: 60000 });
    await page.locator('#q-pdf').click();
    pdf = await isPdf(await dl);
    check('"Download PDF" after the request saves a PDF', pdf.ok, `${pdf.name}, ${pdf.kb} KB`);

    const rows = (await asOwner('admin/quotes')).data;
    const q = Array.isArray(rows) ? rows.find((x) => x.name === 'TEST Delete-me') : null;
    check('the request is stored with all its fields', q && q.vertical === 'Academia' && q.pricing === 'academic' && q.job_function === 'Researcher' && q.country === 'Serbia' && (q.parts ?? []).length > 0, JSON.stringify(q ?? rows).slice(0, 200));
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
    const placed = await shop.evaluate(() => ({ msg: document.getElementById('ed-msg').innerText, parts: document.getElementById('parts').innerText }));
    check('it can be put into the rack and shows in the parts list', /placed at U1/.test(placed.msg) && /T-555/.test(placed.parts), placed.msg);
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
    await adminTests(browser);
    await guideTests(browser);
  } finally { await browser.close(); }
  note('Not covered: a real finger on a real phone, and how the 3D picture looks.');
}
