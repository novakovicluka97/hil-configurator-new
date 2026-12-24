// Speed test: the two promises of the contract.
//   1. First picture in under 3 seconds on about 20 Mbps internet.
//   2. Smooth on a five-year-old office laptop with built-in graphics.
// "First picture" = the rack is on screen (the app marks that moment as "hil:first-picture").
// The old laptop is a stand-in: Chrome runs with its processor slowed down 4 times. The graphics chip
// cannot be slowed down, so the frame numbers are a hint, not a proof.
// Chrome opens with a window here, so the real graphics chip draws the 3D.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE, SCREENS, GUIDE_KEYS, section, check, note, wait, openChrome } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAPTOP = { viewport: { width: 1366, height: 768 } };          // a common office laptop screen
const NET_20MBPS = { offline: false, latency: 20, downloadThroughput: 20e6 / 8, uploadThroughput: 5e6 / 8 };
export const BUDGET = { firstPictureMs: 3000, fps: 30, serverMs: 200 };   // fps and serverMs: my own lines, not the contract's

/**
 * Two things decide the load time besides the app itself. Both are measured first, without any limiter.
 *   the line:   how fast this PC's own internet is, taken from a big file on a fast public file server
 *               (the one the 3D library comes from). The 20 Mbps limiter can only slow a line down, not speed it up.
 *   the server: how long the test server takes to answer one small request.
 */
async function lineAndServer() {
  const timed = async (url, headers = {}) => {
    const t = performance.now();
    const b = await (await fetch(url, { cache: 'no-store', headers })).arrayBuffer();
    return { ms: performance.now() - t, bytes: b.byteLength };
  };
  // The line: count only the time the bytes are flowing, from the first piece to the last. Best of three.
  const CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
  let lineMbps = 0;
  for (let i = 0; i < 3; i++) {
    const reader = (await fetch(`${CDN}?n=${i}`, { cache: 'no-store', headers: { 'Accept-Encoding': 'identity' } })).body.getReader();
    let first = 0, bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!first) first = performance.now(); else bytes += value.byteLength;
    }
    lineMbps = Math.max(lineMbps, (bytes * 8 / 1e6) / ((performance.now() - first) / 1000));
  }
  // The admin page is a small file that always comes from the server itself, never from a copy Cloudflare keeps.
  await timed(SITE + 'admin/');                                              // the first call opens the connection
  const small = [];
  for (let i = 0; i < 5; i++) small.push((await timed(SITE + 'admin/')).ms);
  small.sort((x, y) => x - y);
  return { lineMbps: Math.round(lineMbps), serverMs: Math.round(small[2]) };
}

/** Runs in the page once the picture is up: what was loaded before it. */
function loadReport() {
  const mark = performance.getEntriesByName('hil:first-picture')[0];
  const shown = mark ? mark.startTime : window.__shown;
  const res = performance.getEntriesByType('resource').filter((e) => e.responseEnd <= shown + 50);
  const ours = res.filter((e) => e.name.startsWith(location.origin) || /jsdelivr|fonts\.g/.test(e.name));
  const kb = (a) => Math.round(a.reduce((n, e) => n + (e.transferSize || 0), 0) / 1024);
  return { firstPictureMs: Math.round(shown), marked: !!mark, files: ours.length, protocol: ours.find((e) => e.name.startsWith(location.origin))?.nextHopProtocol, downloadedKB: kb(ours), others: res.length - ours.length, othersKB: kb(res.filter((e) => !ours.includes(e))) };
}

async function loadOnce(ctx, { cpu = 1 } = {}) {
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    new MutationObserver(() => { const l = document.getElementById('loading'); if (l && l.hidden && !window.__shown) window.__shown = performance.now(); })
      .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', NET_20MBPS);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.goto(SITE, { waitUntil: 'commit' });
  await page.waitForFunction(() => !!window.__shown || performance.getEntriesByName('hil:first-picture').length > 0, null, { timeout: 180000 });
  await wait(300);
  return { page, cdp, ...(await page.evaluate(loadReport)) };
}

/** Turn the rack with the mouse for a few seconds and read the app's own frame counter. */
async function frames(page) {
  const box = await page.locator('#view').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await wait(1500);                                   // let the opening settle
  await page.mouse.move(cx - 150, cy);
  await page.mouse.down();
  for (let i = 0; i < 90; i++) { await page.mouse.move(cx - 150 + (i % 60) * 5, cy + Math.sin(i / 8) * 40); await wait(40); }
  await page.mouse.up();
  return page.evaluate(() => {
    const s = window.hilViewer.stats(), c = document.createElement('canvas').getContext('webgl2'), e = c?.getExtension('WEBGL_debug_renderer_info');
    return { fps: Math.round(s.fps), worstMs: Math.round(s.worstMs), scriptMs: +s.cpuMs.toFixed(1), pieces: s.pieces, triangles: s.triangles,
      chip: (e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown').replace(/^ANGLE \((.*?), (.*?) \(0x.*$/, '$2').replace(/ Direct3D.*$/, '') };
  });
}

export async function speedTests() {
  section('Speed: the line and the server, before the app is counted');
  const net = await lineAndServer();
  const lineOk = check(`this PC's internet: about ${net.lineMbps} Mbps (20 or more, or the 20 Mbps test means nothing)`, net.lineMbps >= 20,
    'the times below are slower than a real 20 Mbps office line would give');
  check(`the server answers one small file in ${net.serverMs} ms (my line: ${BUDGET.serverMs} ms)`, net.serverMs <= BUDGET.serverMs,
    'the page itself pays this wait; its other files come from Cloudflare');

  const browser = await openChrome({ show: true });
  const seen = (keys) => { try { for (const k of keys) localStorage.setItem(k, '1'); } catch {} };
  const out = { site: SITE, line: net };
  try {
    section('Speed: first picture on 20 Mbps (contract: under 3 s)');
    let ctx = await browser.newContext(LAPTOP);
    await ctx.addInitScript(seen, GUIDE_KEYS);
    let a = await loadOnce(ctx);
    out.firstVisit = { firstPictureMs: a.firstPictureMs, files: a.files, downloadedKB: a.downloadedKB, others: a.others, othersKB: a.othersKB, protocol: a.protocol };
    check(`first visit: ${(a.firstPictureMs / 1000).toFixed(1)} s`, a.firstPictureMs <= BUDGET.firstPictureMs, `${a.files} files, ${(a.downloadedKB / 1024).toFixed(1)} MB before the picture`);
    note(`${a.files} files of ours, ${(a.downloadedKB / 1024).toFixed(1)} MB. Plus ${a.others} files (${a.othersKB} KB) from trackers that are not ours.`);
    out.normal = await frames(a.page);
    await a.page.close();
    a = await loadOnce(ctx);                          // same browser profile: its files are kept
    out.secondVisit = { firstPictureMs: a.firstPictureMs, files: a.files, downloadedKB: a.downloadedKB };
    check(`second visit: ${(a.firstPictureMs / 1000).toFixed(1)} s`, a.firstPictureMs <= BUDGET.firstPictureMs, `${a.files} files asked again, ${a.downloadedKB} KB downloaded`);
    await ctx.close();

    section('Speed: old laptop stand-in (processor 4 times slower)');
    ctx = await browser.newContext(LAPTOP);
    await ctx.addInitScript(seen, GUIDE_KEYS);
    a = await loadOnce(ctx, { cpu: 4 });
    out.slowFirstVisit = { firstPictureMs: a.firstPictureMs };
    check(`first visit: ${(a.firstPictureMs / 1000).toFixed(1)} s`, a.firstPictureMs <= BUDGET.firstPictureMs);
    out.slow = await frames(a.page);
    check(`turning the rack: ${out.slow.fps} frames a second (my line for smooth: ${BUDGET.fps})`, out.slow.fps >= BUDGET.fps, `slowest frame ${out.slow.worstMs} ms`);
    note(`At full speed: ${out.normal.fps} frames a second. Each frame draws ${out.slow.pieces} pieces and ${out.slow.triangles} triangles.`);
    note(`Graphics chip used: ${out.slow.chip}.`);
    await ctx.close();

    section('Speed: phone screen (no contract number, for information)');
    ctx = await browser.newContext(SCREENS['phone 375×667']);
    await ctx.addInitScript(seen, GUIDE_KEYS);
    a = await loadOnce(ctx, { cpu: 4 });
    out.phone = { firstPictureMs: a.firstPictureMs };
    note(`First picture on a phone-size screen with a slow processor: ${(a.firstPictureMs / 1000).toFixed(1)} s.`);
    await ctx.close();
  } catch (e) { check('the speed test ran to the end', false, e.message.split('\n')[0]); }
  finally { await browser.close(); }

  out.trustworthy = lineOk;
  fs.mkdirSync(path.join(HERE, 'results'), { recursive: true });
  fs.writeFileSync(path.join(HERE, 'results', 'speed-latest.json'), JSON.stringify(out, null, 2));
  return out;
}
