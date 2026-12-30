// The table of the desk, with units nobody has made yet: any number, any size. Only numbers, so it needs no browser and no upload.
// A product that an admin adds may be of any size. Whatever it is: nothing overlaps, nothing hangs over an edge, and the table gets
// deeper, not wider, as long as a unit fits beside the stack at all.
import { TABLE, columns, row, tableFor } from '../app/src/desklayout.js';
import { check, section } from './lib.mjs';

export function deskLayoutTests() {
  section('The table of the desk, with units of any size');
  let seed = 7;
  const rnd = (a, b) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a + ((b - a) * seed) / 2147483648; };
  const bad = new Map(), miss = (what, eg) => { if (!bad.has(what)) bad.set(what, JSON.stringify(eg)); };
  let most = 0;
  const N = 4000;
  for (let t = 0; t < N; t++) {
    const huge = t % 4 === 0, n = Math.floor(rnd(0, 17)), reach = rnd(0.1, 0.24);
    const units = Array.from({ length: n }, (_, i) => { const w = rnd(0.05, huge ? 1.4 : 0.31), d = rnd(0.05, huge ? 1.2 : 0.5), off = rnd(-0.1, 0.1), start = Math.round(rnd(0, 12));
      return { key: `u${i}`, start, level: Math.floor(rnd(0, 4)), x: [-w / 2 + off, w / 2 + off], z: [-d / 2, d / 2], want: Math.max(-0.28 + d / 2, rnd(-0.1, 0.1) + start * 0.08 - 0.16), side: rnd(0, 1) < 0.5 ? 1 : -1 }; });
    const c = columns(units, { reach }), T = tableFor({ left: c.left, right: c.right, front: c.front });
    const boxes = units.map((u) => { const p = c.at.get(u.key); return p && { x0: p.x + u.x[0], x1: p.x + u.x[1], z0: p.z + u.z[0], z1: p.z + u.z[1] }; });
    if (boxes.some((b) => !b || !Object.values(b).every(Number.isFinite))) { miss('a unit has no place', units); continue; }
    boxes.forEach((a, i) => {
      if (a.x0 < T.corner - 1e-9 || a.x1 > T.X1 + 1e-9 || a.z0 < T.Z0 - 1e-9 || a.z1 > T.Z1 + 1e-9) miss('a unit hangs over an edge, or stands on the laptop', [a, T]);
      if (a.x0 < reach && a.x1 > -reach) miss('a unit stands in the stack', a);
      for (const b of boxes.slice(i + 1)) if (a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1) miss('two units overlap', [a, b]);
    });
    if (!huge && T.X1 - T.X0 > TABLE.X1 - TABLE.X0 + 1e-9) miss('the table got wider for units that fit beside the stack', [T, units.length]);
    if (!n && Object.keys(TABLE).some((k) => T[k] !== TABLE[k])) miss('an empty table is not the usual size', T);
    most = Math.max(most, n);
  }
  check(`units of any size, up to ${most} at once, never overlap or hang over an edge`, !bad.size, [...bad].map(([k, v]) => `${k}: ${v.slice(0, 200)}`).join('; '));
  // the boards that stand on the table with an IO cable: one behind the other
  let ok = true;
  for (let t = 0; t < 500; t++) {
    const g = Array.from({ length: Math.floor(rnd(1, 9)) }, (_, i) => ({ key: i, z: [-rnd(0.02, 0.3), rnd(0.02, 0.4)] })), from = rnd(0.06, 0.3), r = row(g, { from, land: 0.1 });
    let end = from;
    for (const x of g) { const z = r.at.get(x.key); if (z + x.z[0] < end + 0.1 - 1e-9) ok = false; end = z + x.z[1]; }
    if (Math.abs(end - r.front) > 1e-9) ok = false;
  }
  check('boards on an IO cable stand one behind the other, with room for the cable', ok);
}
