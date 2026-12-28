// Draws, ahead of time, the pictures that come out of the 3D models:
//   app/packed/poster/   the sample rack as the page shows it at once, before the live 3D is ready
//                        (four versions: wide and tall screen, light and dark)
//   app/packed/thumbs/   a small picture of every product, for the product lists
// How: it opens the app from app/ in the Chrome installed on this PC and lets the app draw them itself,
// so they always match what the live 3D shows a moment later.
// Run: node scripts/render.mjs          scripts/pack.mjs runs it by itself when the app changed since the last run.
//      node scripts/render.mjs --force  draw again even if nothing changed
// Needs the browser tool of the tests: run "npm install" in tests/ once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ROOT } from './env.mjs';

const APP = path.join(ROOT, 'app'), OUT = path.join(APP, 'packed');
const STAMP = path.join(OUT, 'renders.json');     // what the pictures were drawn from, and the list of thumbnails
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** A fingerprint of everything the pictures depend on: the code, the models, the sample rack, the page's styles. */
export function sourcePrint() {
  const h = crypto.createHash('sha256');
  const files = [path.join(APP, 'index.html'), ...walk(path.join(APP, 'src')), ...walk(path.join(APP, 'configs')),
    ...walk(OUT).filter((f) => !f.startsWith(path.join(OUT, 'poster')) && !f.startsWith(path.join(OUT, 'thumbs')) && f !== STAMP)].sort();
  for (const f of files) { h.update(path.relative(APP, f)); h.update(fs.readFileSync(f)); }
  return h.digest('hex').slice(0, 16);
}

/** Are the pictures on disk drawn from the app as it is now? */
export function fresh() {
  try { return JSON.parse(fs.readFileSync(STAMP, 'utf8')).from === sourcePrint(); } catch { return false; }
}

/** app/ on a spare port. The two server questions get the plain answers: no prices, no catalogue edits. */
function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/api/site') { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"prices":false}'); return; }
    if (p === '/api/catalog') { res.writeHead(200, { 'Content-Type': 'application/json' }).end('[]'); return; }
    const file = path.join(APP, p.endsWith('/') ? p + 'index.html' : p);
    if (!file.startsWith(APP + path.sep)) { res.writeHead(404).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(buf);
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

/**
 * The start picture's versions. Each shows more height than a screen does (cover), so the page can size it to match
 * the live view on any screen shape (see the script next to #poster in index.html, which holds the same numbers).
 */
const POSTERS = {
  wide: { w: 2076, h: 1200, tall: false },   // screens wider than tall
  tall: { w: 744, h: 1200, tall: true },     // phones held upright
};
const SEEN = ['hil-visualizer.guide-seen', 'hil-visualizer.guide-seen.desk', 'hil-visualizer.guide-seen.hilconnect'];

export async function render({ quiet = false } = {}) {
  const say = (...a) => { if (!quiet) console.log(...a); };
  let chromium;
  try { ({ chromium } = createRequire(path.join(ROOT, 'tests', 'package.json'))('playwright-core')); }
  catch { throw new Error('The browser tool is missing. Run "npm install" in tests/ once, then try again.'); }
  const started = Date.now(), site = await serve();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const open = async (options) => {
    const ctx = await browser.newContext(options);
    await ctx.addInitScript((keys) => { try { for (const k of keys) localStorage.setItem(k, '1'); } catch {} }, SEEN);
    const page = await ctx.newPage();
    await page.goto(site.url);
    await page.waitForFunction(() => window.hilViewer?.settled, null, { timeout: 120000 });
    await page.evaluate(() => window.hilViewer.settled);
    return { ctx, page };
  };
  const save = (file, dataUrl) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64')); };
  try {
    // 1. Start pictures: the app's own stock view, drawn by the app (viewer.poster).
    fs.rmSync(path.join(OUT, 'poster'), { recursive: true, force: true });
    for (const scheme of ['light', 'dark']) {
      const { ctx, page } = await open({ viewport: { width: 1366, height: 768 }, colorScheme: scheme });
      const rule = await page.evaluate(() => ({ page: window.hilPosterRule, app: window.hilViewer.viewer.framing() }));
      const near = (a, b) => Math.abs(a - b) < 0.001;
      if (!rule.page || !['fit', 'wide', 'tall', 'tallBelow'].every((k) => near(rule.page.frame[k], rule.app[k]))) {
        throw new Error(`The start picture's sizing rule in app/index.html (${JSON.stringify(rule.page?.frame)}) no longer matches the 3D view (${JSON.stringify(rule.app)}). Bring the numbers in index.html in step.`);
      }
      for (const [shape, p] of Object.entries(POSTERS)) {
        const url = await page.evaluate(([p, how]) => window.hilViewer.viewer.poster(p.w, p.h, { tall: p.tall, ...how }), [p, rule.page.pictures[shape]]);
        save(path.join(OUT, 'poster', `${shape}-${scheme}.webp`), url);
      }
      await ctx.close();
    }
    // 2. Thumbnails: every product of the rack list, every card and every desk part, drawn by the app's own picture maker.
    const { ctx, page } = await open({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const thumbs = await page.evaluate(async () => {
      const h = window.hilViewer, { layoutRack } = await import('./src/layout.js'), { renderThumbs } = await import('./src/renders.js'), { thumbId } = await import('./src/thumbs.js');
      const jobs = new Map();
      for (const e of h.editor.entries()) {
        const id = thumbId(e.cand);
        if (jobs.has(id)) continue;
        let parts = null;
        try {
          const it = layoutRack({ rack: 'rack-42u', items: [{ id: 't', ...e.cand, unit: 1 }], connections: [], parallel: [] }, h.lib).items[0];
          parts = it?.generic ? [{ box: it.generic, name: it.name }] : it?.parts;
        } catch { /* not drawable */ }
        if (parts?.length) jobs.set(id, parts);
      }
      for (const m of h.lib.entries.values()) if (m.kind !== 'rack') jobs.set(thumbId(m.id), [{ model: m.id, pos: [0, 0, 0], hide: [] }]);
      const out = {}, W = 240, H = 160, c = document.createElement('canvas');
      c.width = W; c.height = H;
      for (const [id, parts] of jobs) {
        const t = await renderThumbs(h.lib, parts, 'thumb:' + id);
        if (!t?.angled) continue;
        const img = new Image(); img.src = t.angled; await img.decode();
        const g = c.getContext('2d'); g.clearRect(0, 0, W, H); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, W, H);
        out[id] = c.toDataURL('image/webp', 0.9);
      }
      return out;
    });
    await ctx.close();
    fs.rmSync(path.join(OUT, 'thumbs'), { recursive: true, force: true });
    for (const [id, url] of Object.entries(thumbs)) save(path.join(OUT, 'thumbs', `${id}.webp`), url);
    fs.writeFileSync(STAMP, JSON.stringify({ from: sourcePrint(), posters: Object.keys(POSTERS).flatMap((s) => [`${s}-light`, `${s}-dark`]), thumbs: Object.keys(thumbs).sort() }, null, 1) + '\n');
    say(`Drew 4 start pictures and ${Object.keys(thumbs).length} product pictures in ${((Date.now() - started) / 1000).toFixed(0)} s.`);
  } finally {
    await browser.close();
    site.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--force') && fresh()) console.log('The pictures are up to date. Use --force to draw them again.');
  else render().catch((e) => { console.error(e.message ?? e); process.exit(1); });
}
