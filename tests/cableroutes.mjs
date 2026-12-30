// The cables behind and in front of a rack, in hundreds of setups nobody has made yet: do two of them run through each other, or through a unit?
// Only numbers, so it needs no browser and no upload: it tries the files on this PC.
import fs from 'node:fs';
import { check, note, section } from './lib.mjs';
import { rackRows, roomBehind, rowDesc } from '../app/src/racks.js';
import { layoutRack } from '../app/src/layout.js';
import { bodies as checkBodies, checkClearance, planCables, sampleRoute } from '../app/src/cables.js';
import * as M from '../app/src/rackmodel.js';

const load = (f) => JSON.parse(fs.readFileSync(new URL(`../app/${f}`, import.meta.url), 'utf8'));
const DESK = { pc: { x: -900, y: 300, z: 330 }, over: { x: -700, y: 420, z: 740 }, switchPort: (i) => [-700 + (i % 8) * 14, 200, 754 + Math.floor(i / 8) * 14] };

/** The catalogue and its rules, as rackmodel.js reads them, without any 3D. */
export function plainLib() {
  const index = load('packed/models.index.json'), catalog = load('packed/catalog.json'), hc = load('packed/hilconnect-configurations.json');
  for (const p of catalog.products) p.device = p.kind === 'hil-device' ? p.name : null;       // as adapters/web.js does it
  const products = new Map(catalog.products.map((p) => [p.id, p])), entries = new Map(index.models.map((m) => [m.id, m]));
  rackRows(entries, products);
  const descs = new Map([...entries.values()].filter((m) => m.desc).map((m) => [m.id, rowDesc(load(`packed/${m.desc}`), m)]));
  return { products, entries, hc, units: load('packed/units.json'), rules: load('packed/rules.json'), details: load('packed/details.json'), channels: load('packed/hilconnect-channels.json'), pairs: new Map(),
    desc: (id) => descs.get(id) ?? null, hcConfiguration: (id) => hc.configurations.find((c) => c.id === id) ?? null,
    product(id) { const p = products.get(id), e = entries.get(id); return p ? { id, name: p.name, kind: p.kind, model: p.model ?? null, device: p.device } : e ? { id, name: e.name, kind: e.kind, model: id } : null; } };
}

const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);
/** The smallest distance between two lines in space. */
function apart(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b, lim = (v) => Math.min(1, Math.max(0, v));
  let s = den > 1e-9 ? lim((b * f - c * e) / den) : 0, t = e > 1e-9 ? (b * s + f) / e : 0;
  if (t < 0) { t = 0; s = a > 1e-9 ? lim(-c / a) : 0; } else if (t > 1) { t = 1; s = a > 1e-9 ? lim((b - c) / a) : 0; }
  const v = p1.map((x, i) => x + d1[i] * s - p2[i] - d2[i] * t);
  return Math.hypot(...v);
}
const RIBBON = 81, THICK = 1.2;
/** Do cables `a` and `b` touch? A ribbon lies flat across the rack, so only its height and depth count, where the two are above each other. -> [x, y, z] or null */
function touch(a, b) {
  if (a.lo.some((v, i) => v > b.hi[i] + 45 || b.lo[i] > a.hi[i] + 45)) return null;
  const A = a.line, B = b.line, flat = !!(a.width || b.width), reach = (a.width || b.width) ? (a.width ? RIBBON / 2 : a.radius) + (b.width ? RIBBON / 2 : b.radius) - 1 : 0, need = (a.width ? THICK / 2 : a.radius) + (b.width ? THICK / 2 : b.radius);
  // only pieces of `b` in the same or the next slice of height can be near
  for (let i = 1; i < A.length; i++) for (let s = -1; s <= 1; s++) for (const j of b.slices.get(Math.floor(A[i][2] / 12) + s) ?? []) {
    const p = A[i], q = B[j];
    if (Math.abs(p[1] - q[1]) > 12) continue;
    if (flat ? Math.abs(p[0] - q[0]) >= reach : Math.abs(p[0] - q[0]) > 14) continue;
    const cut = (v) => (flat ? [0, v[1], v[2]] : v);
    if (apart(cut(A[i - 1]), cut(p), cut(B[j - 1]), cut(q)) < need) return p.map(Math.round);
  }
  return null;
}

/** Everything that is wrong with the cables of one setup: [{ kind, what }], and how far the ribbons stick out behind their connectors, in mm. */
export function lookAt(lib, cfg) {
  const layout = layoutRack(cfg, lib), plan = planCables(lib, cfg, layout, DESK), bad = [], out = [];
  const inside = plan.cables.filter((c) => c.from !== null || c.to !== null).map((c) => ({ ...c, line: sampleRoute(c.cut ?? c.route) }));
  for (const c of inside) {
    c.lo = [0, 1, 2].map((k) => Math.min(...c.line.map((p) => p[k]))); c.hi = [0, 1, 2].map((k) => Math.max(...c.line.map((p) => p[k])));
    c.slices = new Map();
    c.line.forEach((p, j) => { if (j) { const s = Math.floor(p[2] / 12); (c.slices.get(s) ?? c.slices.set(s, []).get(s)).push(j); } });
  }
  for (const c of inside) if (c.line.some((p) => p.some((v) => !Number.isFinite(v)))) bad.push({ kind: 'broken', what: c.id });
  inside.forEach((a, i) => inside.slice(i + 1).forEach((b) => { const at = touch(a, b); if (at) bad.push({ kind: [a.type, b.type].sort().join('-'), what: `${a.id} × ${b.id} at ${at}` }); }));
  for (const h of checkClearance(lib, layout, lib.desc(cfg.rack), inside)) bad.push({ kind: `${h.cable.split(':')[0]}-unit`, what: `${h.cable} in ${h.what} at ${h.at.map(Math.round)}` });
  const door = roomBehind(lib.desc(cfg.rack));
  for (const c of inside) { const y = Math.max(...c.line.map((p) => p[1])); if (y > door - (c.radius ?? 1)) bad.push({ kind: `${c.type}-back door`, what: `${c.id} ${Math.round(y - door)} mm` }); }
  // how far a ribbon reaches back, past its own plug and past the units it has to go around
  const units = checkBodies(lib, layout);
  for (const c of inside) if (c.type === 'io' && c.rearEnd) {
    const back = c.line.filter((p) => p[1] > 312), zs = back.map((p) => p[2]), lo = Math.min(...zs) - 34, hi = Math.max(...zs) + 34;
    out.push({ id: c.id, mm: Math.round(Math.max(...back.map((p) => p[1])) - Math.max(c.plugs[1].p[1] + 36, ...units.filter((b) => b.lo[2] < hi && b.hi[2] > lo).map((b) => b.hi[1]))), lengthM: c.lengthM });
  }
  return { bad, out, plan };
}

/** Setups by chance: HIL devices and all sorts of units, with and without space between them, cabled by the app itself and paralleled in any order. */
export function* setups(lib, n, seed = 11) {
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const hils = [{ product: 'hil606' }, { product: 'hil606' }, { product: 'hil506-plus' }, { product: M.SHELF, carries: 'hil404' }];
  const units = [...lib.products.values()].filter((p) => p.kind === 'hil-compatible' && p.model && lib.units.compatibles[p.id]).map((p) => M.asCandidate(lib, p.id)).filter((c) => M.needsIo(lib, { id: 'x', ...c }));
  const hcs = ['universal', 'bms', 'e-drive'].filter((c) => lib.hcConfiguration(c)).map((configuration) => ({ product: 'hil-connect-chassis', configuration }));
  for (let t = 0; t < n; t++) {
    let cfg = M.normalize({ rack: pick(['rack-42u-80', 'rack-42u', 'rack-37u', 'rack-37u-80']), testbedName: 't', items: [] }), unit = 1;
    for (let k = 0; k < 9; k++) {
      const cand = rnd() < 0.4 ? pick(hils) : rnd() < 0.55 && units.length ? pick(units) : rnd() < 0.15 ? { product: 'remote-io' } : pick(hcs);
      unit += rnd() < 0.55 ? 0 : 1 + Math.floor(rnd() * 3);
      const r = M.addCabled(lib, cfg, { ...cand, unit });
      if (r.error) continue;
      cfg = r.cfg; unit += M.itemUnits(lib, cand) ?? 1;
    }
    // one in three has its network switch in the rack, some of them a PC as well
    if (t % 3 === 0) for (const product of ['16-port-rack-mount-switch', ...(t % 2 ? ['rack-mount-industrial-computer-with-setup'] : [])]) { const r = M.addCabled(lib, cfg, { product, unit: M.lowestFree(lib, cfg, { product }) }); if (!r.error) cfg = r.cfg; }
    const ids = cfg.items.filter((i) => M.deviceName(lib, i)).map((i) => i.id);
    for (let i = 1; i < ids.length; i++) if (rnd() < 0.7) { const r = M.parallel(lib, cfg, pick(ids.slice(0, i)), ids[i]); if (!r.error) cfg = r.cfg; }
    if (cfg.parallel[0]?.length > 2 && rnd() < 0.5) { const [a, b] = pick(M.chainLinks(cfg, cfg.parallel[0])); cfg = M.cutParallel(cfg, a, b).cfg; }
    yield cfg;
  }
}

export function cableRouteTests() {
  section('The way of the cables, in setups by chance');
  const lib = plainLib(), bad = new Map(), far = [], ready = ['sample-rack', 'example-microgrid', 'example-e-drive', 'example-bms'].map((f) => M.validate(lib, M.normalize(load(`configs/${f}.json`))).cfg), wrong = [];
  const N = Number(process.env.N) || 300;
  let cables = 0, hits = 0;
  for (const cfg of [...ready, ...setups(lib, N)]) {
    const r = lookAt(lib, cfg);
    cables += r.plan.cables.length;
    for (const o of r.out) far.push(o.mm);
    hits += r.bad.length;
    if (ready.includes(cfg)) wrong.push(...r.bad.map((b) => b.what));
    for (const b of r.bad) (bad.get(b.kind) ?? bad.set(b.kind, []).get(b.kind)).push(`${b.what} [${cfg.items.map((i) => `${i.carries ?? i.configuration ?? i.product}@${i.unit}`)}]`);
  }
  if (process.env.SHOW) for (const [k, v] of bad) console.log(k, v.length, '\n   ', v.slice(0, Number(process.env.SHOW)).join('\n    '));
  far.sort((a, b) => a - b);
  check('in the ready-made racks no cable runs through another one or through a unit', !wrong.length, wrong.join('; '));
  // A rack stuffed by chance can leave too little room behind it for every ribbon. Those are the few that are let through here.
  check(`in ${N} setups by chance nearly none does either (${hits} of ${cables} cables)`, hits <= cables * 0.005, [...bad].map(([k, v]) => `${k} ${v.length}: ${v[0]}`).join('; ').slice(0, 1500));
  check('the flat cables stay close behind the units', far.length > 50 && far.at(Math.floor(far.length * 0.9)) <= 40, `past what is there: half within ${far[far.length >> 1]} mm, 9 of 10 within ${far.at(Math.floor(far.length * 0.9))} mm, most ${far.at(-1)} mm`);
  note(`Past what is there: half within ${far[far.length >> 1]} mm, the furthest ${far.at(-1)} mm.`);
}
