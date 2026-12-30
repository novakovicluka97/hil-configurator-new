// Which connector of an interface board a cable joins to which connector of the unit beside the stack. Pure data (no three.js, no DOM):
// the desk draws the cables with it (harness.js), and the admin panel tells with it whether there will be any.

/** 'Sub-D 50 (3 rows)' -> 'Sub-D 50' */
export const portType = (p) => (p.type ?? '').replace(/\s*\(.*\)\s*$/, '').trim();
/** The family of a connector that a cable can go to: 'BNC', 'Sub-D', or null. */
export const kindOf = (type) => (type === 'BNC' ? 'BNC' : /^Sub-D/i.test(type) ? 'Sub-D' : null);

/**
 * Pairs of ports, one of `a` and one of `b`, that a cable joins. The same sort of connector goes together, and where the names
 * agree (Digital_A and DIO_A) they decide: a socket meant for another device then stays free. Otherwise the order counts.
 */
export function pairPorts(a, b) {
  const words = (p) => new Set(p.name.replace(/Analog/g, 'AIO').replace(/Digital/g, 'DIO').split('_').filter((w) => !/^(SubD|BNC|HIL|MLB)/.test(w)));
  const out = [];
  for (const type of new Set(a.map(portType))) {
    if (!kindOf(type)) continue;
    const from = a.filter((p) => portType(p) === type), free = b.filter((p) => portType(p) === type);
    const same = (p, q) => { const w = words(q); return [...words(p)].every((x) => w.has(x)) && words(p).size > 0; };
    const named = from.map((p) => [p, free.find((q) => same(p, q))]).filter(([, q]) => q);
    if (named.length) out.push(...named);
    else from.slice(0, free.length).forEach((p, i) => out.push([p, free[i]]));
  }
  return out;
}
