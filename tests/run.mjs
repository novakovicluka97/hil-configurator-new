// Runs the tests against the test address and prints one summary.
//   node tests/run.mjs            everything: server, desklayout, cableroutes, browser, speed
//   node tests/run.mjs server     only the named parts (server, desklayout, cableroutes, browser, speed). desklayout and cableroutes need no upload: they try the files on this PC
//   node tests/run.mjs rack       one group of the browser tests: visitor, view, rack, desk, desksaving, cables, depth, saving, hilconnect, codes, racks, models, parts, admin, hints, guide (the slowest; guide-phone and guide-wide are its two halves). They can run side by side in
//                                 several windows, but not `admin` next to `server` or `rack`: they make and remove the same test products, and the rack
//                                 test would count a test rack. Nor `racks` next to `server`, `admin` or `speed`: it changes for a moment what the page opens with.
//                                 `models` and `parts` make test products too: neither next to the other, nor next to `server`, `rack`, `racks` or `admin`.
// Upload first (node scripts/deploy-typhoon.mjs): the tests check what is on the test address, not the files on this PC.
import { SITE, summary } from './lib.mjs';

const PARTS = {
  server: async () => (await import('./server.mjs')).serverTests(),
  desklayout: async () => (await import('./desklayout.mjs')).deskLayoutTests(),
  cableroutes: async () => (await import('./cableroutes.mjs')).cableRouteTests(),
  browser: async () => (await import('./browser.mjs')).browserTests(),
  ...Object.fromEntries(['visitor', 'view', 'rack', 'desk', 'desksaving', 'cables', 'depth', 'saving', 'hilconnect', 'codes', 'racks', 'models', 'parts', 'admin', 'hints', 'guide', 'guide-phone', 'guide-wide'].map((g) => [g, async () => (await import('./browser.mjs')).browserTests(g)])),
  speed: async () => (await import('./speed.mjs')).speedTests(),
};
const want = process.argv.slice(2).filter((a) => PARTS[a]);
const run = want.length ? want : ['server', 'desklayout', 'cableroutes', 'browser', 'speed'];
const unknown = process.argv.slice(2).filter((a) => !PARTS[a]);
if (unknown.length) { console.error(`Unknown part: ${unknown.join(', ')}. Use: ${Object.keys(PARTS).join(', ')}.`); process.exit(2); }

console.log(`Testing ${SITE}`);
const started = Date.now();
for (const part of run) {
  try { await PARTS[part](); }
  catch (e) { console.error(`\nThe ${part} tests stopped: ${e.message}`); process.exitCode = 1; }
}

const s = summary();
console.log('\n' + '='.repeat(64));
for (const r of s.rows) console.log(`${r.pass === r.n ? 'ok  ' : 'FAIL'} ${String(r.pass).padStart(3)} of ${String(r.n).padEnd(3)} ${r.g}`);
console.log('='.repeat(64));
const passed = s.total - s.failed.length;
console.log(`${passed} of ${s.total} checks passed, in ${Math.round((Date.now() - started) / 1000)} s.`);
if (s.failed.length) {
  console.log('\nFailed:');
  for (const f of s.failed) console.log(`  ${f.group}: ${f.name}${f.detail ? `  ->  ${f.detail}` : ''}`);
  process.exitCode = 1;
}
