// The round cables behind the stack on the desk. Positions in mm, FreeCAD axes (x right, y back, z up), in one common frame.
// Paralleling: HSSL1 of one device to HSSL2 of the next, and from the last back to the first when the ring is closed, with the
// rack's route length (cables.js) and the same paralleling rules and cable products (rules.json).
import { routeLength } from './cables.js';

const HEAD = 68;               // the connector and its boot are straight this far out of the port
const BOW = 16, DEPTH = 94;    // a cable to the next device runs this far beside the ports and behind them
const RING_BOW = 44, RING_DEPTH = 124;   // the one that closes the ring passes behind all the others

/** The way of one paralleling cable. a: HSSL1 of the one device, b: HSSL2 of the other. side: 1 or -1, so that neighbours never cross. */
function parallelRoute(a, b, side, ring) {
  const bow = (ring ? RING_BOW : BOW) * side, deep = ring ? RING_DEPTH : DEPTH, back = Math.max(a[1], b[1]), s = Math.sign(b[2] - a[2]) || 1, far = Math.abs(b[2] - a[2]) > 90;
  const out = (p) => [[p[0], p[1] + 4, p[2]], [p[0], p[1] + HEAD, p[2]], ...(ring ? [[p[0], back + deep - 8, p[2]]] : [])];
  const mid = far ? [[a[0] + bow, back + deep, a[2] + s * 26], [b[0] + bow, back + deep, b[2] - s * 26]] : [[(a[0] + b[0]) / 2 + bow, back + deep, (a[2] + b[2]) / 2]];
  return [...out(a), ...mid, ...out(b).reverse()].map((p) => ({ p }));
}

/**
 * One paralleling cable. devName, otherName: the two devices as the rules know them. a, b: the two ports.
 * low: the same two ports with the devices standing right on one another. The length comes from there: the wooden
 * risers of the 3D view are only for the picture and never change what is ordered.
 * -> {route, lengthM, fitM, product, productName, hssl}
 */
export function deskParallelCable(lib, devName, otherName, a, b, low, { side = 1, ring = false } = {}) {
  const R = lib.rules, L = routeLength(parallelRoute(low.a, low.b, side, ring)) / 1000, hssl = R.hil_devices[devName]?.hssl;
  const other = R.hil_devices[otherName]?.hssl, same = hssl === other;
  const opts = (same && R.paralleling.cable_products[hssl]) || {}, fit = [1, 2].find(m => m >= L && opts[String(m)]);
  const product = fit ? opts[String(fit)] : null;
  return { route: parallelRoute(a, b, side, ring), lengthM: L, fitM: fit ?? null, product, productName: product ? lib.product(product)?.name ?? product : same ? null : `paralleling cable, ${hssl} to ${other} (not in the catalogue)`, hssl };
}

/** HSSL1 (lower) / HSSL2 (upper) of a device description, in its own frame (mm), from its one Port_HSSL entry, as in the rack. */
export function hsslOf(desc) {
  const p = desc?.back_ports?.find(q => q.name === 'Port_HSSL');
  if (!p) return null;
  const c = p.center_mm, dz = (p.size_mm?.z ?? 25) / 4;
  return { hssl1: [c.x, c.y, c.z - dz], hssl2: [c.x, c.y, c.z + dz] };
}
