// HIL channel count of one HIL Connect against its backplane limits.
// Pure data, no three.js. `data` is packed/hilconnect-channels.json:
// { limits: {AO, AI, DO, DI}, cards: {cardId: {AO?, AI?, DO?, DI?, selectable?, shared?, first?}} }.
// `selectable`: the types of channels that a switch on the card picks, like ['DO']. One card can have a switch for one type and none for another.
// An admin can change the numbers of a card (`specs.channels` of its product); withEdits lays them over the file.
//
// Counting rule (see the file's counting_rule): per type, fixed cards add up; selectable cards (they pick these
// channels with switches) add up among themselves but may share output channels with the fixed cards: used =
// max(fixed, selectable). Inputs are never shared, two cards would drive the same one: used = fixed + selectable.
// `shared`: types of a card that switches on it can free, so they never keep another card out: they only count when nothing else uses more.
// Cards without channels don't count. Two cards wired to the very same channels (`first`) can't be in one box: see sameWires.

export const TYPES = ['AO', 'AI', 'DO', 'DI'];
export const SLOTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const INPUTS = ['AI', 'DI'];
export const TYPE_NAMES = { AO: 'analog output', AI: 'analog input', DO: 'digital output', DI: 'digital input' };

/** Does a switch on this card pick its channels of this type? */
const picks = (c, t) => !!c.selectable?.includes(t);

/** Channels used by a set of slots -> {AO, AI, DO, DI}. */
export function countChannels(slots, data) {
  const fixed = {}, sel = {}, free = {}, used = {};
  for (const t of TYPES) { fixed[t] = 0; sel[t] = 0; free[t] = 0; }
  for (const s of SLOTS) {
    const c = data.cards[slots[s]];
    if (!c) continue;
    for (const t of TYPES) if (c[t]) { if (c.shared?.includes(t)) free[t] = Math.max(free[t], c[t]); else (picks(c, t) ? sel : fixed)[t] += c[t]; }
  }
  for (const t of TYPES) used[t] = Math.max(free[t], INPUTS.includes(t) ? fixed[t] + sel[t] : Math.max(fixed[t], sel[t]));
  return used;
}

/** The highest channel of each type a set of cards needs on the IO row of the HIL device -> {AO, AI, DO, DI}. A card can be wired to channels that do not start at 1. */
export function reachOf(slots, data) {
  const out = countChannels(slots, data);
  for (const s of SLOTS) for (const [t, from] of Object.entries(data.cards[slots[s]]?.first ?? {})) out[t] = Math.max(out[t], from - 1 + (data.cards[slots[s]][t] ?? 0));
  return out;
}

/** The slots with a card that is wired to the same channels as `cardId`, where neither has a switch to move away: two BMS Digital cards, for example. */
export function sameWires(slots, slot, cardId, data) {
  const c = data.cards[cardId], from = (x, t) => x.first?.[t] ?? 1;
  if (!c?.first) return [];
  return SLOTS.filter((s) => { const o = data.cards[slots[s]]; return s !== slot && o
    && Object.keys(c.first).some((t) => c[t] && o[t] && !picks(c, t) && !picks(o, t) && !o.shared?.includes(t) && from(o, t) < from(c, t) + c[t] && from(c, t) < from(o, t) + o[t]); });
}

/** The numbers of the card a product stands for, from the file: its own, or those of the card whose 3D model it uses. */
export const cardBase = (data, p) => data.cards[p.card_id] ?? data.cards[p.model] ?? null;
/** The card a product stands for, with the admin's numbers in it. */
export function cardNow(data, p) {
  const c = { ...cardBase(data, p), ...p.specs?.channels };
  if (typeof c.selectable === 'boolean') c.selectable = c.selectable ? TYPES.filter((t) => c[t]) : [];      // saved when there was one tick for the whole card
  return c;
}
/** `data` with the admin's numbers in it, and with the cards an admin added. */
export function withEdits(data, products) {
  const cards = { ...data.cards };
  for (const p of products.values()) {
    const id = p.card_id ?? (p.added && p.kind === 'hil-connect' ? p.id : null);      // an added card is known by its product id
    if (id) cards[id] = cardNow(data, p);
  }
  return { ...data, cards };
}

/** The cards of a HIL Connect in a setup: { A..H: card id }. Its own slots first, then those of the ready-made configuration it names. */
export function cardsOf(it, lib) {
  const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
  return Object.fromEntries(SLOTS.map((s) => [s, it.slots?.[s] ?? conf?.slots?.[s] ?? 'blank-panel']));
}

/** Channels one card uses, as text ("32 AO", "16 DI + 16 DO", "no HIL channels"). */
export function cardUse(cardId, data) {
  const c = data.cards[cardId] ?? {};
  const parts = TYPES.filter(t => c[t]).map(t => `${c[t]} ${t}`);
  return parts.length ? parts.join(' + ') : 'no HIL channels';
}

/**
 * Which limits would putting `cardId` into `slot` exceed? -> [{ type, need, limit, slots, taken }], empty when it fits.
 * `slots`: the other slots in the way, and `taken`: the channels they use. Cards that can share channels with this one are not in the way.
 * One entry with `same: true`: there is room, but the cards in `slots` are wired to the very same channels.
 */
export function overLimits(slots, slot, cardId, data) {
  const next = { ...slots, [slot]: cardId }, used = countChannels(next, data);
  const over = TYPES.filter(t => used[t] > data.limits[t]).map(t => {
    const card = (s) => data.cards[next[s]] ?? {}, all = SLOTS.filter(s => card(s)[t]);
    const sum = (list) => list.reduce((n, s) => n + (card(s).shared?.includes(t) ? 0 : card(s)[t]), 0);
    // for outputs only the group that is too big counts: the fixed cards, or the ones with a switch (see the counting rule)
    const groups = INPUTS.includes(t) ? [all] : [all.filter(s => !picks(card(s), t)), all.filter(s => picks(card(s), t))];
    const others = groups.find(g => sum(g) > data.limits[t]).filter(s => s !== slot);
    return { type: t, need: used[t], limit: data.limits[t], slots: others.filter(s => !card(s).shared?.includes(t)), taken: sum(others) };
  });
  const same = over.length ? [] : sameWires(slots, slot, cardId, data);
  return same.length ? [{ same: true, slots: same }] : over;
}

const listed = (list, word) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)}`;

/** What overLimits found, short, for the row of the card: "LIMIT: slot F uses all 32 AO". */
export function overText(over) {
  if (over[0].same) return `LIMIT: uses the same HIL channels as slot ${listed(over[0].slots, 'and')}`;
  return 'LIMIT: ' + over.map(({ type, need, limit, slots, taken }) => !slots.length ? `needs ${need} ${type}, there are ${limit}`
    : `slot${slots.length > 1 ? 's' : ''} ${listed(slots, 'and')} use${slots.length > 1 ? '' : 's'} ${taken === limit ? 'all' : `${taken} of`} ${limit} ${type}`).join(', ');
}

/** The same as a full sentence for the message, or null when the card fits. */
export function checkCard(slots, slot, cardId, cardName, data) {
  const over = overLimits(slots, slot, cardId, data);
  if (!over.length) return null;
  if (over[0].same) return `${cardName} doesn't fit here: it is wired to the same HIL channels as the card in slot ${listed(over[0].slots, 'and')}, and neither can be moved to others. Take that one out first.`;
  const { type: t, need, limit } = over[0], free = over.filter(o => o.slots.length).map(o => `${o.type} channels in slot ${listed(o.slots, 'or')}`);
  return `${cardName} doesn't fit here: this HIL Connect would need ${need} ${TYPE_NAMES[t]} channels (${t}), `
    + `and the backplane carries ${limit}.${free.length ? ` Free up ${free.join(', and ')} first.` : ''}`;
}
