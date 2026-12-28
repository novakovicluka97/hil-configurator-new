// Runs the tests against the test address and prints one summary.
//   node tests/run.mjs            everything: server, browser, speed
//   node tests/run.mjs server     only the named parts (server, browser, speed)
//   node tests/run.mjs rack       one group of the browser tests: visitor, view, rack, depth, saving, codes, admin, guide (the slowest; guide-phone and guide-wide are its two halves). They can run side by side in
//                                 several windows, but not `admin` next to `server` or `rack`: they make and remove the same test products, and the rack
//                                 test would count a test rack.
// Upload first (node scripts/deploy-typhoon.mjs): the tests check what is on the test address, not the files on this PC.
import { SITE, summary } from './lib.mjs';

const PARTS = {
  server: async () => (await import('./server.mjs')).serverTests(),
  browser: async () => (await import('./browser.mjs')).browserTests(),
  ...Object.fromEntries(['visitor', 'view', 'rack', 'depth', 'saving', 'codes', 'admin', 'guide', 'guide-phone', 'guide-wide'].map((g) => [g, async () => (await import('./browser.mjs')).browserTests(g)])),
  speed: async () => (await import('./speed.mjs')).speedTests(),
};
const want = process.argv.slice(2).filter((a) => PARTS[a]);
const run = want.length ? want : ['server', 'browser', 'speed'];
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
