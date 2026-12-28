// Desk mode paralleling cables: HSSL1 of one device to HSSL2 of the next, with the
// rack's route length (cables.js) and the same paralleling rules and cable products
// (rules.json). Positions in mm, FreeCAD axes, in one common frame.
import { routeLength } from './cables.js';

const wp = (p) => ({ p });
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/**
 * One paralleling cable behind the devices at `yBack`. devName, otherName: the two devices as the rules know them.
 * -> {route, lengthM, fitM, product, productName, hssl}
 */
export function deskParallelCable(lib, devName, otherName, a, b, yBack) {
  const R = lib.rules, route = [wp(add(a, [0, 4, 0])), wp([a[0], yBack, a[2]]), wp([(a[0] + b[0]) / 2, yBack + 12, (a[2] + b[2]) / 2]),
    wp([b[0], yBack, b[2]]), wp(add(b, [0, 4, 0]))];
  const L = routeLength(route) / 1000, hssl = R.hil_devices[devName]?.hssl;
  const other = R.hil_devices[otherName]?.hssl, same = hssl === other;
  const opts = (same && R.paralleling.cable_products[hssl]) || {}, fit = [1, 2].find(m => m >= L && opts[String(m)]);
  const product = fit ? opts[String(fit)] : null;
  return { route, lengthM: L, fitM: fit ?? null, product, productName: product ? lib.product(product)?.name ?? product : same ? null : `paralleling cable, ${hssl} to ${other} (not in the catalogue)`, hssl };
}

/** HSSL1 (lower) / HSSL2 (upper) of a device description, in its own frame (mm), from its one Port_HSSL entry, as in the rack. */
export function hsslOf(desc) {
  const p = desc?.back_ports?.find(q => q.name === 'Port_HSSL');
  if (!p) return null;
  const c = p.center_mm, dz = (p.size_mm?.z ?? 25) / 4;
  return { hssl1: [c.x, c.y, c.z - dz], hssl2: [c.x, c.y, c.z + dz] };
}
