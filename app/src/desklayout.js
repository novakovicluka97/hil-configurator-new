// Where things stand on the desk, and how big the table has to be for them. Pure numbers (no three.js, no DOM), so it can be tried
// with any number of units of any size (tests/desklayout.mjs).
// Metres, seen from above: x to the right, z to the front. The stack of HIL devices stands at x = 0, its front at z = 0.
//
// What stands where:
//   the middle       the stack, and in front of it the boards that hang on an IO cable, one behind the other
//   both sides       the units that a harness joins to a board (dSPACE, ...), in one column on each side
//   far left         the laptop and the small network switch
//
// The table is as wide as it always is, and gets deeper for more units. Only a unit that is itself wider than its side makes it wider.
//
// Why no two harnesses meet: each one leaves its board sideways and changes its depth only in the aisle between the stack and the
// column, all of them along the same curve (`run`). In each column the units stand in the order in which their harnesses start.

export const TABLE = { X0: -1.32, X1: 1.18, Z0: -0.53, Z1: 0.52, TOP: 0.75 };
const EDGE = 0.045;             // free wood along the edges
const GAP = 0.035;              // between two units of a column
const AISLE = 0.4;              // from the middle of the stack to a column
const CORNER = -0.8;            // the network cables pass here, between the left column and the laptop; it moves out for wide units
const STEP = 0.05;              // the table grows in steps of this

/**
 * The columns. units: [{ key, start: z where its harness leaves the board, level: height of the board (only the order counts),
 *   x: [from, to], z: [from, to]: the ground it needs round its own origin, want: z its origin would like, side: 1 or -1, the one it likes }]
 * reach: how far from the middle the stack and its boards go, with the start of a harness.
 * -> { at: Map key -> { side, x, z }, aisle, left, right: how far out the columns go, front }
 */
export function columns(units, { reach = 0 } = {}) {
  const n = units.length;
  // back to front: by where the harness starts, and of boards above one another the highest first
  const order = [...units.keys()].sort((a, b) => units[a].start - units[b].start || units[b].level - units[a].level || a - b);
  const stand = (sides) => {
    const end = { 1: -Infinity, [-1]: -Infinity }, z = [];
    for (const i of order) {
      const u = units[i], s = sides[i];
      z[i] = Math.max(u.want, end[s] + GAP - u.z[0]);
      end[s] = z[i] + u.z[1];
    }
    return { z, front: Math.max(end[1], end[-1]) };
  };
  // the split that keeps the table shallow, and as many as possible on the side they like
  let best = null;
  const look = (sides) => {
    const r = stand(sides), cost = Math.max(0, r.front) * 10 + r.z.reduce((s, z, i) => s + (z - units[i].want), 0) + sides.reduce((s, x, i) => s + (x === units[i].side ? 0 : 0.6), 0);
    if (!best || cost < best.cost - 1e-9) best = { ...r, sides, cost };
  };
  if (n <= 10) for (let m = 0; m < 2 ** n; m++) look(units.map((u, i) => ((m >> i) & 1 ? -u.side : u.side)));
  else look(order.reduce((s, i, k) => { s[i] = k % 2 ? -1 : 1; return s; }, []));
  const many = Math.max(...[1, -1].map((s) => best?.sides.filter((x) => x === s).length ?? 0));
  // many harnesses side by side like a wider aisle, as long as the table has the room
  const least = Math.max(AISLE, reach + 0.16), widest = Math.max(0, ...units.map((u) => u.x[1] - u.x[0]));
  const aisle = Math.max(least, Math.min(least + 0.035 * Math.max(0, many - 2), -CORNER - EDGE - widest)), at = new Map(), out = { 1: 0, [-1]: 0 };
  units.forEach((u, i) => {
    const side = best.sides[i];
    at.set(u.key, { side, x: side > 0 ? aisle - u.x[0] : -aisle - u.x[1], z: best.z[i] });
    out[side] = Math.max(out[side], aisle + u.x[1] - u.x[0]);
  });
  return { at, aisle, left: out[-1], right: out[1], front: n ? best.front : -Infinity };
}

/**
 * The boards on an IO cable, one behind the other in front of the stack. groups: [{ key, z: [from, to]: its ground, its connector side at the back }],
 * the one of the lowest device first: the cables of the higher ones then pass over it. from: where the boards in the stack end.
 * land: the room a cable needs to come down behind a board. -> { at: Map key -> z of its origin, front }
 */
export function row(groups, { from, land }) {
  const at = new Map();
  let z = from;
  for (const g of groups) { at.set(g.key, z + land - g.z[0]); z += land + g.z[1] - g.z[0] + GAP; }
  return { at, front: groups.length ? z - GAP : -Infinity };
}

/** The table, the laptop's corner and the rest that follows from how far things go. -> { X0, X1, Z0, Z1, TOP, corner } */
export function tableFor({ left = 0, right = 0, front = -Infinity }) {
  const up = (v) => Math.ceil(v / STEP - 1e-6) * STEP, corner = Math.min(CORNER, -(left + EDGE));
  return { ...TABLE, corner, X0: TABLE.X0 + corner - CORNER, X1: Math.max(TABLE.X1, up(right + EDGE)), Z1: Math.max(TABLE.Z1, front > TABLE.Z1 - EDGE ? up(front + EDGE) : 0) };
}

/** How far along its way in depth (0 to 1) a harness is, at the share k of the aisle. */
export const run = (k) => k * k * (3 - 2 * k);
