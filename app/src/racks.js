// The racks a visitor can choose. They are products of the type "rack": the catalogue has the ones Typhoon sells, and an
// admin can change them, hide them or add more. A rack is drawn with one of the packed rack models. When an admin gives it
// another height, width or depth than its model has, the model is stretched to that size (library.js, `resize`).
// Pure data, no three.js, no DOM.
//
// Sizes are the ones on the buttons: height in rack units, floor in cm. The outside of a rack is a little bigger (EDGE).
export const EDGE = 3.4;
export const LIMITS = { units: [6, 52], width: [60, 120], depth: [60, 120] };       // the server checks the same (api/admin/products.php)

/** The size a rack model has by itself. */
export const ownSize = (desc) => ({ units: desc.rack_units, width: Math.round(desc.outer_mm.width / 10 - EDGE), depth: Math.round(desc.outer_mm.depth / 10 - EDGE) });
/** The id a setup knows a rack by: the originals keep the name of their model, so every saved setup and link still opens. */
export const rackId = (product) => product.rack_id ?? product.id;

/** Racks with a back door are the detailed ones; their side panels can open too. */
export function sidesCanOpen(rackDesc) { return hasBackDoor(rackDesc); }
export function opensAtTheSides(rackDesc) { return sidesCanOpen(rackDesc) && rackDesc.side_doors !== false; }
export function hasBackDoor(rackDesc) { return !!rackDesc?.node_groups?.includes?.('RearDoor'); }

/** How far back a unit may reach in a rack, in mm from the front of the rails: up to the inside of the back door. */
const BACK_DOOR = 16;
export const roomBehind = (desc) => desc.footprint_mm.y[1] - BACK_DOOR;

/** Rack products that can be drawn, smallest first: [{ id, product, name, units, base }]. `now`: also this one, even when it is hidden. */
export function racks(lib, now = null) {
  const out = [];
  for (const p of lib.products.values()) {
    const id = rackId(p), d = p.kind === 'rack' && lib.entries.get(p.model)?.kind === 'rack' ? lib.desc(id) : null;
    if (!d || (p.hidden && id !== now)) continue;
    const s = ownSize(d);
    out.push({ id, product: p.id, name: p.name, ...s, base: `${s.width} × ${s.depth}` });
  }
  return out.sort((a, b) => a.units - b.units || a.width - b.width || a.depth - b.depth || a.name.localeCompare(b.name));
}
/**
 * The description of a row of the model index. A row can borrow the model of another one (`src`) at a size of its own: the 12U and 24U racks are drawn
 * with the 27U model, because their first 3D models had no back door. `sides`: whether the side doors open, when that is not simply what the model can.
 */
export function rowDesc(desc, row) {
  if (!desc || !(row?.size || row?.sides != null)) return desc;
  const d = row.size ? resizedDesc(desc, row.size) : desc;
  return { ...d, name: row.name, ...(row.sides != null && { side_doors: row.sides }) };
}
/**
 * A setup names a rack by its id. Each rack gets a row of its own in the model index (`entries`) that borrows a rack model, at another size when an admin
 * gave it one (`size`: { units, width, depth }, see `resizedDesc`). `sides`: whether its side doors open, when an admin said so.
 */
export function rackRows(entries, products) {
  const from = new Map(entries);
  for (const p of products.values()) {
    const m = p.kind === 'rack' ? from.get(p.model) : null;
    if (m?.kind === 'rack') entries.set(rackId(p), { ...m, id: rackId(p), name: p.name, src: m.src ?? m.id, size: p.specs?.rack ?? m.size ?? null, sides: p.specs?.sides ?? m.sides });
  }
}
/** The rack of another height: on the same floor size when that exists, else the usual one of that height. */
export function withHeight(all, id, units) {
  const same = all.filter((r) => r.units === units), base = all.find((r) => r.id === id)?.base;
  return (same.find((r) => r.id === id) ?? same.find((r) => r.base === base) ?? same[0]).id;
}
/**
 * The rack for a setup whose units reach `mm` back: the one it has when that is deep enough, else the nearest deeper one
 * that is offered: the same height before a taller one, then the same width, then the smallest depth. null: none is deep enough.
 */
export function deepEnough(lib, id, mm) {
  const d = lib.desc(id);
  if (!d || roomBehind(d) >= mm) return id;
  const own = ownSize(d);
  return racks(lib).filter((r) => r.units >= own.units && roomBehind(lib.desc(r.id)) >= mm)
    .sort((a, b) => a.units - b.units || Math.abs(a.width - own.width) - Math.abs(b.width - own.width) || a.depth - b.depth)[0]?.id ?? null;
}
/** The rack to show when `id` is not offered (any more): the nearest one that is at least as high. */
export function offered(lib, id) {
  const all = racks(lib);
  if (!all.length || all.some((r) => r.id === id)) return id;
  const d = lib.desc(id), units = d?.rack_units ?? 42, base = d?.outer_mm ? ownSize(d).width : 60;
  const high = all.filter((r) => r.units >= units);
  return (high.length ? high : [...all].reverse()).sort((a, b) => Math.abs(a.units - units) - Math.abs(b.units - units) || Math.abs(a.width - base) - Math.abs(b.width - base))[0].id;
}

/**
 * How the points of a rack model move when it gets another size. The two side channels, the front and the back keep their
 * shape; what lies between them grows or shrinks. mm, the axes of the description files (x right, y back, z up).
 * -> { x, y, z }: functions, or null when the size is the model's own.
 */
export function stretch(desc, size) {
  const own = ownSize(desc), s = { ...own, ...size };
  if (s.units === own.units && s.width === own.width && s.depth === own.depth) return null;
  /** Below a nothing moves, above b all moves by `by`, in between evenly. */
  const zone = (a, b, by) => (v) => (v <= a ? v : v >= b ? v + by : a + ((v - a) * (b - a + by)) / (b - a));
  const z1 = desc.units.unit1_lower_z_mm, pitch = desc.units.pitch_mm, half = desc.outer_mm.width / 2;
  const side = zone(285, half - 28, ((s.width - own.width) * 10) / 2);
  return { x: (v) => Math.sign(v) * side(Math.abs(v)),
    y: zone(80, desc.rear_rails.y_mm[0] - 10, (s.depth - own.depth) * 10),
    z: zone(z1, z1 + own.units * pitch, (s.units - own.units) * pitch) };
}

/** The description of a rack model at another size. */
export function resizedDesc(desc, size) {
  const f = stretch(desc, size);
  if (!f) return desc;
  const d = structuredClone(desc), units = size.units ?? desc.rack_units, pitch = d.units.pitch_mm;
  const span = (o, k) => { if (Array.isArray(o?.[k])) o[k] = o[k].map(f[k[0]]); };
  d.footprint_mm = { x: d.footprint_mm.x.map(f.x), y: d.footprint_mm.y.map(f.y) };
  const [x0, x1] = d.footprint_mm.x, [y0, y1] = d.footprint_mm.y;
  d.outer_mm = { width: x1 - x0, depth: y1 - y0, height: f.z(desc.outer_mm.height) };
  d.rack_units = units;
  Object.assign(d.units, { count: units, usable_height_mm: units * pitch, lower_edge_z_mm: Array.from({ length: units }, (_, i) => d.units.unit1_lower_z_mm + i * pitch) });
  for (const r of [d.front_rails, d.rear_rails]) { span(r, 'y_mm'); span(r, 'z_mm'); }
  d.rear_rails.mounting_plane_y_mm = f.y(d.rear_rails.mounting_plane_y_mm);
  if (d.usable_depth_mm != null) d.usable_depth_mm = d.rear_rails.mounting_plane_y_mm - d.front_rails.mounting_plane_y_mm;
  if (d.door?.hinge_axis_mm) d.door.hinge_axis_mm.x = f.x(d.door.hinge_axis_mm.x);
  if (d.cable_back_y_mm != null) d.cable_back_y_mm = f.y(d.cable_back_y_mm);
  for (const m of d.markings ?? []) {
    for (const k of Object.keys(m.plane ?? {})) m.plane[k] = f[k](m.plane[k]);
    for (const k of Object.keys(m.rect_mm ?? {})) m.rect_mm[k] = m.rect_mm[k].map(f[k]);
  }
  for (const w of d.wiring_ducts_mm ?? []) for (const k of Object.keys(w)) w[k] = w[k].map(f[k]);
  return d;
}
