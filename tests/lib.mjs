// Shared helpers for the tests.
// The tests run on this PC against the test address. They make their own test data ("TEST delete me …"),
// check it, and remove it again. They never run against any other address.
import '../scripts/env.mjs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

export const SITE = process.env.HILCFG_TEST_SITE || 'https://configurator-test.typhoon-hil.com/';
{
  // Safety: only a local preview or an address with "test" in its name. The tests add and delete data.
  const host = new URL(SITE).hostname;
  if (!(host === 'localhost' || host === '127.0.0.1' || /(^|[.-])test([.-]|$)/.test(host))) {
    console.error(`Refusing to run: ${host} does not look like a test address.`);
    process.exit(2);
  }
}

export const TEST_EMAIL = 'test-delete-me@typhoon-hil.com';
export const TEST_EMAIL_2 = 'test-delete-me-2@typhoon-hil.com';
export const TEST_PRODUCT = 'TEST delete me';          // every test product name starts with this
// Quote requests of the tests. An example.com address never gets mail from the server. The second address is the
// email service's own test inbox: mail to it is taken and thrown away, so the sending itself is tested.
export const QUOTE_EMAIL = 'test-delete-me@example.com';
export const QUOTE_EMAIL_REAL = 'delivered+hil-test@resend.dev';
export const randomPassword = () => 'T-' + crypto.randomBytes(12).toString('base64url');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- results ----------

const results = [];   // {group, name, ok, detail}
let group = '';
export function section(name) { group = name; console.log(`\n${name}`); }
export function check(name, ok, detail = '') {
  results.push({ group, name, ok: !!ok, detail });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? `  ->  ${detail}` : ''}`);
  return !!ok;
}
/** A check on a server answer: the status must be `want`. */
export function expect(name, r, want) { return check(name, r.status === want, `got ${r.status}, expected ${want}. ${r.data?.error ?? r.data?.html ?? ''}`); }
export function note(text) { console.log(`       ${text}`); }
export function summary() {
  const groups = [...new Set(results.map((r) => r.group))];
  const rows = groups.map((g) => { const rs = results.filter((r) => r.group === g); return { g, pass: rs.filter((r) => r.ok).length, n: rs.length }; });
  const failed = results.filter((r) => !r.ok);
  return { rows, failed, total: results.length };
}

// ---------- the server ----------

/**
 * A sign-in pass for the owner's admin account, made here from .env the same way the server makes it.
 * So the tests can reach the admin routes without typing the owner's password anywhere.
 */
function ownerPass() {
  const need = (k) => process.env[k] || (console.error(`.env is missing ${k}.`), process.exit(2));
  const secret = need('HILCFG_TYPHOON_SESSION_SECRET');
  const [email, password] = need('HILCFG_ADMINS').split(',')[0].trim().split(/:(.*)/s).map((x) => (x ?? '').trim());
  const e = email.toLowerCase(), rounds = 600000;
  const salt = crypto.createHmac('sha256', secret).update('admin-salt:' + e).digest().subarray(0, 16);
  const hash = `pbkdf2-sha256$${rounds}$${salt.toString('base64url')}$${crypto.pbkdf2Sync(password, salt, rounds, 32, 'sha256').toString('base64url')}`;
  const body = Buffer.from(JSON.stringify({ email: e, exp: Date.now() + 2 * 3600_000 })).toString('base64url');
  return { email: e, token: body + '.' + crypto.createHmac('sha256', secret + '|' + hash).update(body).digest('base64url') };
}
export const owner = ownerPass();

/** One call to the app's server. -> {status, data}. A non-JSON answer (the firewall's own page) comes back as data.html. */
export async function call(path, { token, body } = {}) {
  const r = await fetch(SITE + 'api/' + path, { method: body ? 'POST' : 'GET', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { html: text.slice(0, 60).replace(/\s+/g, ' ') }; }
  return { status: r.status, data };
}
export const asOwner = (path, body) => call(path, { token: owner.token, body });

/** Remove what an earlier, broken run may have left behind: test admins and test products. */
export async function sweep() {
  for (const email of [TEST_EMAIL, TEST_EMAIL_2]) await asOwner('admin/team', { action: 'remove', email });
  const cat = await call('catalog');
  for (const p of Array.isArray(cat.data) ? cat.data : []) {
    if (p.look && (p.look.name ?? '').startsWith(TEST_PRODUCT)) await asOwner('admin/products', { action: 'delete', id: p.id });
  }
}

/**
 * Test quote requests have no delete button in the app, so they are removed straight in the database, over SSH.
 * -> how many rows are left, or null when SSH did not answer.
 */
export function removeTestQuotes() {
  const cnf = `[client]\nhost=127.0.0.1\nuser=${process.env.HILCFG_DB_USER}\npassword="${process.env.HILCFG_DB_PASSWORD}"\n`;
  const ssh = (cmd, input = '') => spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', 'typhoon-cfg', cmd], { input, encoding: 'utf8', timeout: 60000 });
  if (ssh('cat > /private/.my_tmp.cnf && chmod 600 /private/.my_tmp.cnf', cnf).status !== 0) return null;
  const r = ssh(`mysql --defaults-extra-file=/private/.my_tmp.cnf -N ${process.env.HILCFG_DB_NAME}`,
    `DELETE FROM hilcfg_quotes WHERE name = 'TEST Delete-me' AND email IN ('${QUOTE_EMAIL}', '${QUOTE_EMAIL_REAL}'); SELECT COUNT(*) FROM hilcfg_quotes WHERE name = 'TEST Delete-me';`);
  ssh('rm -f /private/.my_tmp.cnf');
  return r.status === 0 ? Number(r.stdout.trim()) : null;
}

// ---------- the browser ----------

export const SCREENS = {
  'phone 360×640': { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'phone 375×667': { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'phone 412×915': { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'tablet 768×1024': { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'desktop 1440×820': { viewport: { width: 1440, height: 820 } },
};
export const GUIDE_KEYS = ['hil-visualizer.guide-seen', 'hil-visualizer.guide-seen.desk', 'hil-visualizer.guide-seen.hilconnect'];

/** The Chrome that is installed on this PC. `show`: with a window, so the real graphics chip draws the 3D. */
export function openChrome({ show = false } = {}) {
  return chromium.launch({ channel: 'chrome', headless: !show, args: show ? ['--window-position=40,40'] : [] });
}

/** A page that has seen all guides already, so no guide covers the page. */
export async function quietContext(browser, options = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...options });
  await ctx.addInitScript((keys) => { try { for (const k of keys) localStorage.setItem(k, '1'); } catch {} }, GUIDE_KEYS);
  return ctx;
}

/** Wait until the configurator has drawn its first picture. */
export async function appReady(page, timeout = 120000) {
  await page.waitForFunction(() => !!window.hilViewer && document.getElementById('loading')?.hidden, null, { timeout });
}

/**
 * Typhoon's website tools put a cookie banner on the test address. It is not part of the app, and it covers
 * the lower left of the page. The tests answer it the way a careful visitor would: reject. -> was it there?
 */
export async function declineCookies(page) {
  const banner = page.locator('.cky-consent-container');
  const reject = async () => {
    const b = banner.locator('.cky-btn-reject');
    if (await b.count()) await b.first().click();
    else await page.evaluate(() => document.querySelector('.cky-consent-container')?.remove());
  };
  // The banner comes when it likes, sometimes many seconds after the page. So it is also rejected
  // whenever it gets in the way of a later click on this page.
  await page.addLocatorHandler(banner, reject);
  try { await banner.waitFor({ state: 'visible', timeout: 6000 }); } catch { return false; }
  await reject().catch(() => {});
  await banner.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
  return true;
}
