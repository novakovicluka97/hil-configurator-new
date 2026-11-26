// HIL channel count of one HIL Connect against its backplane limits.
// Pure data, no three.js. `data` is packed/hilconnect-channels.json:
// { limits: {AO, AI, DO, DI}, cards: {cardId: {AO?, AI?, DO?, DI?, selectable?}} }.
//
// Counting rule (decided 2026-11-18, see the file's counting_rule): per type,
// fixed cards add up; selectable cards (they pick their driving channels with
// switches) add up among themselves but may share channels with the fixed
// cards. Used = max(fixed, selectable). Cards without channels don't count.

export const TYPES = ['AO', 'AI', 'DO', 'DI'];
export const SLOTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TYPE_NAMES = { AO: 'analog output', AI: 'analog input', DO: 'digital output', DI: 'digital input' };

/** Channels used by a set of slots -> {AO, AI, DO, DI}. */
export function countChannels(slots, data) {
  const fixed = {}, sel = {}, used = {};
  for (const t of TYPES) { fixed[t] = 0; sel[t] = 0; }
  for (const s of SLOTS) {
    const c = data.cards[slots[s]];
    if (!c) continue;
    for (const t of TYPES) if (c[t]) (c.selectable ? sel : fixed)[t] += c[t];
  }
  for (const t of TYPES) used[t] = Math.max(fixed[t], sel[t]);
  return used;
}

/** Channels one card uses, as text ("32 AO", "16 DI + 16 DO", "no HIL channels"). */
export function cardUse(cardId, data) {
  const c = data.cards[cardId] ?? {};
  const parts = TYPES.filter(t => c[t]).map(t => `${c[t]} ${t}`);
  return parts.length ? parts.join(' + ') : 'no HIL channels';
}

/**
 * Would putting `cardId` into `slot` exceed a limit? -> null, or a plain reason.
 * `cardName` is used in the message.
 */
export function checkCard(slots, slot, cardId, cardName, data) {
  const next = { ...slots, [slot]: cardId };
  const used = countChannels(next, data);
  const over = TYPES.filter(t => used[t] > data.limits[t]);
  if (!over.length) return null;
  const t = over[0];
  return `${cardName} doesn't fit here: this HIL Connect would need ${used[t]} ${TYPE_NAMES[t]} channels (${t}), `
    + `and the backplane carries ${data.limits[t]}. Free up ${t} channels in another slot first.`;
}
