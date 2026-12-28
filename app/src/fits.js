// What works with what. Every pairing rule is asked here, by the rack, by the desk and by the admin panel.
//   HIL device - HIL device             parallelOk: may the two be paralleled ("Connects with" in the admin panel)
//   HIL device - HIL Compatible device,  hilOk: may it be connected to this HIL device ("Works with")
//                HIL Connect, board
//   interface board - controller         controllerOk
// Each rule has a starting value from the packed files. An admin can switch any single pair on or off; only those switches
// are stored (the product's `specs`, and `lib.pairs` for two HIL devices). A HIL device that an admin added follows the
// original one whose 3D model it uses, until it gets a switch of its own.
// Pure data, no three.js, no DOM. `lib` needs: products, entries, rules, units, details, pairs, boardFacts (interfaces/compatibility.json).

export const CHASSIS = 'HILConnect_chassis';
export const pairKey = (a, b) => [a, b].sort().join('|');

/** The HIL devices the rules can say something about: [catalogue row]. */
export const hilProducts = (lib) => [...lib.products.values()].filter((p) => p.kind === 'hil-device' && p.device);
/** The original HIL device that `hil` follows: itself, or the one whose model it uses. */
const home = (lib, hil) => (hil.added ? hilProducts(lib).find((p) => !p.added && p.device === hil.device) : null) ?? hil;

// ---------- HIL device with HIL device ----------

/** Before any switch: devices of the same paralleling group. */
export function parallelBase(lib, a, b) {
  const H = lib.rules.hil_devices, ha = home(lib, a), hb = home(lib, b);
  const own = ha !== a || hb !== b ? lib.pairs?.get(pairKey(ha.id, hb.id)) : undefined;
  return own ?? (!!H[a.device] && H[a.device].paralleling_group === H[b.device]?.paralleling_group);
}
export function parallelOk(lib, aId, bId) {
  const a = lib.products.get(aId), b = lib.products.get(bId);
  if (!a?.device || !b?.device) return false;
  return lib.pairs?.get(pairKey(aId, bId)) ?? parallelBase(lib, a, b);
}
/** Names of the HIL devices `id` can be paralleled with. */
export const parallelNames = (lib, id) => hilProducts(lib).filter((p) => !p.hidden && parallelOk(lib, id, p.id)).map((p) => p.name).sort();

// ---------- a unit or a board with a HIL device ----------

/** How a HIL Compatible device connects, from the packed files: its own entry, or the one of the product whose model it uses. */
const compatFacts = (lib, p) => lib.units.compatibles[p.id] ?? (p.like?.kind === p.kind ? lib.units.compatibles[p.like.id] : null) ?? null;
const boardFacts = (lib, p) => { const all = lib.boardFacts?.board_on_hil ?? []; return all.find((x) => x.board === p.id) ?? all.find((x) => x.board === p.model) ?? null; };

/** Which rule a product has with HIL devices: 'system', 'connect', 'board', 'compatible', or null when it has none. */
export function hilRule(lib, p) {
  if (!p) return null;
  if (p.system) return 'system';
  if (p.kind === 'hil-interface-board') return 'board';
  if (p.kind === 'hil-connect') return p.model === CHASSIS ? 'connect' : null;
  return p.kind === 'hil-compatible' || compatFacts(lib, p) ? 'compatible' : null;
}
/** The HIL devices a product works with before any switch, by the name the rules know them by. */
function hilBase(lib, p) {
  switch (hilRule(lib, p)) {
    case 'system': return lib.details.systems[p.id]?.hil_devices ?? [];
    case 'connect': return Object.keys(lib.rules.hil_devices);
    case 'board': return (boardFacts(lib, p)?.hil ?? []).map((m) => lib.entries.get(m)?.name).filter(Boolean);     // models no longer sold drop out
    case 'compatible': return compatFacts(lib, p)?.hil_devices ?? [];
    default: return [];
  }
}
/** Before the switch for this very pair. `hil`: a HIL device's row, or the name of one that is not in the catalogue. */
export function hilOkBase(lib, p, hil) {
  if (typeof hil === 'string') return hilBase(lib, p).includes(hil);
  const h = home(lib, hil), own = h !== hil ? p.specs?.hils?.[h.id] : undefined;
  const key = hil.device, alias = lib.units.compatibility_aliases?.[key] ?? key, base = hilBase(lib, p);
  return own ?? (base.includes(key) || base.includes(alias));
}
export const hilOk = (lib, p, hil) => p.specs?.hils?.[typeof hil === 'string' ? hil : hil.id] ?? hilOkBase(lib, p, hil);

/** Earlier HIL devices that a list still names although the catalogue has none of them ("HIL604"). */
export const earlierHils = (lib, p) => hilBase(lib, p).filter((n) => !lib.rules.hil_devices[n]);
/** "Works with" as text: the names of all HIL devices that go with this product. */
export function worksWith(lib, id) {
  const p = lib.products.get(id);
  if (!p) return [];
  return [...hilProducts(lib).filter((h) => !h.hidden && hilOk(lib, p, h)).map((h) => h.name), ...earlierHils(lib, p).filter((n) => hilOk(lib, p, n))].sort();
}

/** How many IO rows of the HIL device a unit takes: 0, 1, 2, or null when nobody has said. */
export const ioRowsBase = (lib, p) => { const c = compatFacts(lib, p); return !c ? null : c.takes_io ? c.rows : 0; };
export const ioRows = (lib, p) => p.specs?.rows ?? ioRowsBase(lib, p);
/** The IO need in words. */
export function ioText(lib, id, text) {
  const p = lib.products.get(id);
  if (p?.specs?.rows == null) return text;
  return ['No IO rows', 'Single Row of IOs', 'Two Rows of IOs'][p.specs.rows];
}

// ---------- a controller with an interface board ----------

/** The packed pairs of this board and this controller (a pair can name the seat it takes on the board). */
export function seatPairs(lib, board, controller) {
  const all = lib.boardFacts?.controller_on_board ?? [];
  // the packed files know a product by its own id; one they do not know follows the product whose model it uses
  const name = (p, k) => (all.some((x) => x[k] === p.id) ? p.id : p.model);
  const b = name(board, 'board'), c = name(controller, 'controller');
  return all.filter((x) => x.board === b && x.controller === c);
}
export const controllerOkBase = (lib, board, controller) => seatPairs(lib, board, controller).length > 0;
export const controllerOk = (lib, board, controller) => board.specs?.controllers?.[controller.id] ?? controllerOkBase(lib, board, controller);
