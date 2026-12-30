// What works with what. Every pairing rule is asked here, by the rack, by the desk and by the admin panel.
//   HIL device - HIL device             parallelOk: may the two be paralleled ("Connects with" in the admin panel)
//                                       chainLimit: how many may run in one chain
//   HIL device - HIL Compatible device,  hilOk: may it be connected to this HIL device ("Works with")
//                HIL Connect, board
//   IO rows and their channels           ioOf: what a HIL device, or a Remote IO, offers
//   interface board - controller         controllerOk
//   a product - another one it needs     needsOf: "Needs this too", only for the types in NEEDY
//
// A host is a unit with IO rows that others plug into: a HIL device, or a Remote IO (rules.json, remote_io). The Remote IO brings the
// same connectors over the network. It is slow, so from the start only a HIL Connect goes with it; an admin can tick more.
// Each rule has a starting value from the packed files. An admin can switch any single pair on or off; only those switches
// are stored (the product's `specs`, and `lib.pairs` for two HIL devices). A HIL device that an admin added follows the
// original one whose 3D model it uses, until it gets a switch of its own.
// Pure data, no three.js, no DOM. `lib` needs: products, entries, rules, units, details, pairs, boardFacts (interfaces/compatibility.json).

export const CHASSIS = 'HILConnect_chassis';
export const pairKey = (a, b) => [a, b].sort().join('|');

/** The HIL devices the rules can say something about: [catalogue row]. */
export const hilProducts = (lib) => [...lib.products.values()].filter((p) => p.kind === 'hil-device' && p.device);
const remoteFacts = (lib, p) => (p.device ? null : lib.rules.remote_io?.products[p.id] ?? lib.rules.remote_io?.products[p.like?.id] ?? null);
export const isRemoteIo = (lib, p) => !!p && !!remoteFacts(lib, p);
export const isHost = (lib, p) => !!p && ((p.kind === 'hil-device' && !!p.device) || isRemoteIo(lib, p));
/** Every unit others can plug into, the HIL devices first: [catalogue row]. */
export const hosts = (lib) => [...hilProducts(lib), ...[...lib.products.values()].filter((p) => isRemoteIo(lib, p))];
/** The original that a HIL device or a Remote IO follows: itself, or the one whose model it uses. */
const home = (lib, hil) => (!hil.added ? null : hil.device ? hilProducts(lib).find((p) => !p.added && p.device === hil.device) : lib.products.get(hil.like?.id)) ?? hil;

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

/** The numbers an admin can choose for the longest chain. The server checks the same (api/admin/products.php). */
export const CHAIN = { min: 2, max: 64 };
/** How many devices a chain with this HIL device in it may have. Base: before the admin's own number for this very product. */
export const chainMaxBase = (lib, p) => { const h = home(lib, p); return (h !== p ? h.specs?.chain : null) ?? lib.rules.hil_devices[p.device]?.max_in_chain ?? null; };
export const chainMax = (lib, p) => p.specs?.chain ?? chainMaxBase(lib, p);
/** The longest chain these HIL devices can be in together: the lowest number among them counts. */
export const chainLimit = (lib, ids) => Math.min(...ids.map((id) => { const p = lib.products.get(id); return (p && chainMax(lib, p)) ?? Infinity; }));

// ---------- what a HIL device offers: IO rows, and the channels on each ----------

/** The numbers an admin can choose for the channels of one type. The server checks the same (api/admin/products.php). */
export const CHANNELS = { min: 0, max: 128 };
/** Rows of IO connectors on the 3D model. No more can be used than that. */
export const rowsOnModel = (lib, p) => (lib.rules.hil_devices[p.device] ?? remoteFacts(lib, p))?.io_rows ?? 0;
/** { rows, AO, AI, DO, DI }: the IO rows and the channels on one of them. Base: before the admin's own numbers for this very product. */
export const ioBase = (lib, p) => { const h = home(lib, p), f = lib.rules.hil_devices[p.device] ?? remoteFacts(lib, p); return { rows: rowsOnModel(lib, p), ...f?.io, ...(h !== p ? h.specs?.io : null) }; };
export const ioOf = (lib, p) => { const io = { ...ioBase(lib, p), ...p.specs?.io }; return { ...io, rows: Math.min(io.rows, rowsOnModel(lib, p)) }; };
/** The channels on one IO row in words. */
export const ioRowText = (lib, p) => { const io = ioOf(lib, p); return ['AI', 'AO', 'DI', 'DO'].map((t) => `${io[t]} ${t}`).join(', '); };

/** Does something need channels that an IO row of `host` does not have? `need`: the highest channel of each type. -> null, or what to tell the visitor. `who`: "the cards go". */
export function tooFew(lib, need, host, who) {
  const io = ioOf(lib, host), short = ['AO', 'AI', 'DO', 'DI'].filter((t) => io[t] < (need[t] ?? 0)), and = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
  return short.length ? `Not all channels will work: ${who} up to ${and(short.map((t) => `${t}${need[t]}`))}, the ${host.name} has only ${and(short.map((t) => `${io[t]} ${t}`))}.` : null;
}

// ---------- a unit or a board with a HIL device ----------

/** How a HIL Compatible device connects, from the packed files: its own entry, or the one of the product whose model it uses. */
const compatFacts = (lib, p) => lib.units.compatibles[p.id] ?? (p.like?.kind === p.kind ? lib.units.compatibles[p.like.id] : null) ?? uploadedFacts(lib, p);
/** With an uploaded 3D model of a rack device the IO rows are known, because the admin clicked on them. Which HIL devices it works with is for the admin to tick. */
function uploadedFacts(lib, p) {
  if (p.kind !== 'hil-compatible' || lib.entries.get(p.model)?.kind !== 'uploaded') return null;
  const rows = lib.desc(p.model)?.io_rows ?? 0;
  return { system: p.name, io_requirements: ['No IO rows', 'Single Row of IOs', 'Two Rows of IOs'][rows], rows, takes_io: rows > 0, hil_devices: [] };
}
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
/** Before the switch for this very pair. `hil`: a HIL device's row. */
export function hilOkBase(lib, p, hil) {
  const h = home(lib, hil), own = h !== hil ? p.specs?.hils?.[h.id] : undefined;
  if (isRemoteIo(lib, hil)) return own ?? hilRule(lib, p) === 'connect';
  const key = hil.device, alias = lib.units.compatibility_aliases?.[key] ?? key, base = hilBase(lib, p);
  return own ?? (base.includes(key) || base.includes(alias));
}
export const hilOk = (lib, p, hil) => p.specs?.hils?.[hil.id] ?? hilOkBase(lib, p, hil);

/** The hosts a product can have a rule with. A board stands on the desk, where there is no Remote IO; a Remote IO does not plug into another one. */
export const hostsFor = (lib, p) => (hilRule(lib, p) === 'board' || isRemoteIo(lib, p) ? hilProducts(lib) : hosts(lib));
/** "Works with" as text: the names of all HIL devices that go with this product. */
export function worksWith(lib, id) {
  const p = lib.products.get(id);
  if (!p) return [];
  return [...hostsFor(lib, p).filter((h) => !h.hidden && hilOk(lib, p, h)).map((h) => h.name)].sort();
}

/** How many IO rows of the HIL device a unit takes: 0, 1, 2, or null when nobody has said. */
export const ioRowsBase = (lib, p) => { const c = compatFacts(lib, p); return !c ? null : c.takes_io ? c.rows : 0; };
export const ioRows = (lib, p) => (isRemoteIo(lib, p) ? 0 : p.specs?.rows ?? ioRowsBase(lib, p));
/** The IO need in words. */
export function ioText(lib, id, text) {
  const p = lib.products.get(id);
  if (p?.specs?.rows == null) return text;
  return ['No IO rows', 'Single Row of IOs', 'Two Rows of IOs'][p.specs.rows];
}

// ---------- a controller with an interface board ----------

/** The feet a 3D model of a controller has: its own, and the one an admin said it plugs in like (partfit.js). A place on a board is made for a foot. */
export function feetOf(lib, model) {
  const out = [];
  for (let m = model; m && !out.includes(m); m = lib.desc?.(m)?.like) out.push(m);
  return out;
}
/**
 * The pairs of this board and this controller that the 3D models allow: [{ seat: name(s) of the place on the board }], without a seat when the
 * controller stands beside the board. The app's own models are in the packed files. An uploaded model brings its places and its foot along.
 */
export function seatPairs(lib, board, controller) {
  const all = lib.boardFacts?.controller_on_board ?? [];
  // the packed files know a product by its own id; one they do not know follows the product whose model it uses
  const name = (p, k) => (all.some((x) => x[k] === p.id) ? p.id : p.model);
  const b = name(board, 'board'), c = name(controller, 'controller'), B = lib.desc?.(board.model), C = lib.desc?.(controller.model);
  const feet = !C?.uploaded ? [c] : C.stands === 'board' ? feetOf(lib, controller.model) : [], beside = all.filter((x) => x.board === b && x.controller === c && !x.seat);
  if (!B?.uploaded) return [...all.filter((x) => x.board === b && x.seat && feet.includes(x.controller)), ...beside];
  const seats = B.seat_anchors.filter((s) => s.accepts.some((f) => feet.includes(f))).map((s) => s.name);
  return seats.length ? [{ board: b, controller: c, seat: seats }, ...beside] : beside;
}
export const controllerOkBase = (lib, board, controller) => seatPairs(lib, board, controller).length > 0;
export const controllerOk = (lib, board, controller) => board.specs?.controllers?.[controller.id] ?? controllerOkBase(lib, board, controller);

// ---------- products that need another one ----------

/** The types where a product can be only a part of a set. A HIL device works alone, and what plugs into it is asked with hilOk. */
const NEEDY = new Set(['hil-compatible', 'third-party']);
export const canNeed = (p) => NEEDY.has(p.kind);
/** Before the admin's switches for this very product. -> Set of product ids */
export const needsBase = (lib, p) => new Set(canNeed(p) ? (lib.rules.companions?.needs?.[p.id] ?? []).filter((id) => lib.products.has(id)) : []);
export function needsOf(lib, p) {
  const out = needsBase(lib, p);
  if (canNeed(p)) for (const [id, on] of Object.entries(p.specs?.needs ?? {})) if (on && id !== p.id && lib.products.has(id)) out.add(id); else out.delete(id);
  return out;
}
/** What a setup still needs: [{ id, needs }], both product ids. `ids`: the products in it. A product that uses the 3D model of the needed one does as well. */
export function missing(lib, ids) {
  const here = new Set(ids), likes = new Set([...here].map((id) => lib.products.get(id)?.like?.id));
  return [...here].flatMap((id) => { const p = lib.products.get(id); return p ? [...needsOf(lib, p)].filter((x) => !here.has(x) && !likes.has(x)).map((needs) => ({ id, needs })) : []; });
}
