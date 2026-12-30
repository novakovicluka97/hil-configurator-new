// HIL Connect cards, interface boards and controllers that an admin uploads: the facts stored with the 3D model, turned into the same
// description the app's own models have. So the HIL Connect, the desk and the rules read an uploaded part like any other.
// What stands in a rack is at the end. The form that asks for the facts: modelupload.js and uploadparts.js, with modelfit.js. Visitors load this file, but never those three.
// The server checks the facts: api/admin/models.php.
//
// Frame, in mm: x to the right seen from the front, y to the back, z up. Where 0, 0, 0 is:
//   card         the middle of the outer face of its front plate, at the lower edge. The plate looks to the back (+y)
//   board        the middle between its two HIL connectors, on their face. The board reaches to the front (-y)
//   controller   its foot: the point that goes on the place of a board. Beside the stack: the middle of its underside
//
// info.sort says which of the three it is. A model that stands in a rack has none.
//   card         { box }
//   board        { box, rest: everything but the plugs, face: 'back' | 'top', plugs: [analog, digital], front?: [analog, digital] for another board,
//                  seats: [{ x, y, z, turn, accepts: [foot ids] }], ports: [{ type, face, x, y, z }] }
//   controller   { box, stands: 'board' | 'beside', like?: the foot it has the same as, ports }
// Foot id: the id of the controller model that was first with this kind of foot. All controllers with the same foot fit the same places.
// No three.js, no DOM.

/** Type of a product -> the sort of 3D model it takes, and the other way round: the kind such a model has in the model index. */
export const SORT_OF = { 'hil-connect': 'card', 'hil-interface-board': 'board', controller: 'controller' };
export const KIND_OF = { card: 'card', board: 'hil-interface-board', controller: 'controller' };
/** The connectors a desk cable can join (harness.js draws them): type -> width, how far it stands out, height. The server knows the same list. */
export const CABLE_TYPES = { BNC: [14.5, 8, 14.5], 'Sub-D 9': [31, 6, 12.5], 'Sub-D 15': [39, 6, 12.5], 'Sub-D 25': [53, 6, 12.5], 'Sub-D 37': [69, 6, 12.5], 'Sub-D 50': [67, 6, 15.5] };
export const MOST_SEATS = 4, MOST_PORTS = 64;

const FACING = { front: [0, -1, 0], back: [0, 1, 0], top: [0, 0, 1] };
const at = (p) => [p.x, p.y, p.z], DIN = 'DIN 41612, 96 pin';
// No words in the names: then the cables go by order, the first connector here to the first one there (deskports.js)
const cablePorts = (ports) => ports.map((p, i) => ({ name: `${p.type === 'BNC' ? 'BNC' : 'SubD'}${i + 1}`, type: p.type, position_mm: at(p), facing: FACING[p.face] }));

function partDesc(name, f) {
  const [lo, hi] = [f.box.lo, f.box.hi];
  const d = { name, kind: KIND_OF[f.sort], uploaded: true, bbox_mm: { xmin: lo[0], xmax: hi[0], ymin: lo[1], ymax: hi[1], zmin: lo[2], zmax: hi[2] },
    dimensions_mm: { width_overall: f.size.width, height_overall: f.size.height, depth_overall: f.size.depth } };
  if (f.sort === 'controller') return { ...d, stands: f.stands, like: f.like ?? null, ...(f.stands === 'beside' ? { mounting: 'desk' } : {}), ports: cablePorts(f.ports) };
  if (f.sort !== 'board') return d;
  const two = (l, base) => l.map((p, i) => ({ name: `${base}_${i ? 'Digital' : 'Analog'}`, p: at(p) })), plugs = two(f.plugs, 'HIL'), front = f.front ? two(f.front, 'Front') : [];
  // plugs at the back edge go straight into the device. Sockets on top are for flat cables, as on the app's own desk boards
  const plugged = f.face === 'back' ? { mounting: 'plug-in', mating_connectors: plugs.map((c) => ({ name: c.name, type: DIN, face_centre_mm: c.p, face_normal: FACING.back })) } : { mounting: 'desk' };
  return { ...d, ...plugged, rest_mm: f.rest,
    ports: [...plugs.map((c) => ({ name: c.name, type: f.face === 'back' ? DIN : '96-pin flat-cable header', position_mm: c.p, facing: FACING[f.face] })),
      ...front.map((c) => ({ name: c.name, type: DIN, position_mm: c.p, facing: FACING.front })), ...cablePorts(f.ports)],
    seat_anchors: f.seats.map((s, i) => ({ name: `Controller ${i + 1}`, accepts: s.accepts, position_mm: at(s), rotation: { axis: [0, 0, 1], angle_deg: s.turn }, approach_dir: [0, 0, -1], travel_mm: 60 })),
    host_anchor: front.length ? { name: 'front', position_mm: [0, 1, 2].map((k) => (front[0].p[k] + front[1].p[k]) / 2), rotation: { axis: [0, 0, 1], angle_deg: 0 }, approach_dir: [0, 1, 0], travel_mm: 80, engagement_mm: 0, connectors: front.map((c) => c.name) } : null };
}

// ---------- what stands in a rack ----------

export const PITCH = 44.45;            // one rack unit
export const isIo = (name) => name.startsWith('Conn_');
/** The size a connector is drawn with while it is placed, and stored with: width, how far it stands out, height. */
export const portSize = (name) => (isIo(name) ? [94, 6, 13] : name === 'Port_HSSL' ? [15, 4, 25] : [17, 4, 14]);

/**
 * The IO rows of an uploaded HIL device, for the desk: the same as in interfaces/hil_front_row_anchors.json. The point of a row is the
 * middle between its analog and its digital connector, which the admin clicked on.
 */
function frontRows(ports) {
  return ['', '_Upper', '_Lower'].flatMap((r) => {
    const names = [`Conn_Analog${r}`, `Conn_Digital${r}`], [a, d] = names.map((n) => ports.find((p) => p.name === n && p.face === 'front'));
    return a && d ? [{ name: `front_row${r.toLowerCase()}`, position_mm: ['x', 'y', 'z'].map((k) => (a[k] + d[k]) / 2), rotation: { axis: [0, 0, 1], angle_deg: 0 }, approach_dir: [0, 1, 0], travel_mm: 80, engagement_mm: 8, connectors: names }] : [];
  });
}

/** The same facts as the description file of a model of the app's own: that is what the rest of the app reads. */
export function descOf(name, f) {
  const ports = f.ports.map((p) => { const [x, y, z] = portSize(p.name); return { name: p.name, label: p.name, face: p.face, center_mm: { x: p.x, y: p.y, z: p.z }, size_mm: { x, y, z } }; });
  return { name, ...(f.mount === 'ears' ? { rack_units: f.units } : { stands_on_shelf: true }), rack_unit_mm: PITCH, io_rows: f.io_rows, ...(f.device ? { front_rows: frontRows(f.ports) } : {}),
    dimensions_mm: { width_overall: f.size.width, height_overall: f.size.height, depth_overall: f.size.depth, front_projection: f.front, width_body: f.width_body, depth_body: f.depth_body,
      height_body: f.mount === 'ears' ? Math.round((f.units * PITCH - 0.9) * 10) / 10 : f.size.height },
    front_ports: ports.filter((p) => p.face === 'front'), back_ports: ports.filter((p) => p.face === 'back') };
}

/** The description of any uploaded model, from its name and the facts stored with it. */
export const uploadedDesc = (name, info) => (info.sort ? partDesc(name, info) : descOf(name, info));
