// The configuration code of a HIL Connect: one short text that says what is in the box, the same way Typhoon's own
// "HIL Connect Configurator" (a Power App of the hardware team) writes it. Pasted there, it opens the same HIL Connect.
//
//   N0 JV3 JV2 JU1 JU0 LV0 LU0 KV0 KU0        written without the spaces
//   box  A   B   C   D   E   F   G   H        two letters: the card and its revision. The number: that card's setting.
//
// Nothing is stored: the same cards in the same slots always give the same code.
// The letters hang on the part number, so they follow when an admin gives a card a newer one. For a new card an admin types them
// in the admin panel (the product's `specs.code`). The letters and settings below come from the hardware team's list ("MHC Card Database").
// That list also holds costs and customers' own cards: never copy those here.
//
// The app does not ask the visitor for the settings. It picks ones that do not clash:
//   channel groups   every card gets channels of its own, counted from slot H to slot A
//   CAN and network  every card gets an address of its own, counted from slot A to slot H. A cell emulator takes four, from 1 on.
//   the rest         0, the list's first choice: voltage for analog cards, 24 V for the digital output
// This gives Typhoon's own code for Universal, and the settings of its BMS example.
import { SLOTS, cardNow } from './channels.js';

const channels = (pool, size) => ({ pool, size });
const can = (ids = 1) => ({ can: ids }), network = { network: true };
/** Part number -> [letters, how its setting is chosen]. */
const CARDS = {
  23270: ['JU', channels('AO', 8)],      // Current Output
  25178: ['MV', channels('AO', 4)],      // Current Output (5Arms) 1.2
  25677: ['NO', channels('AO', 4)],      // Current Output (5Arms) 1.3
  23272: ['JV', channels('AO', 8)],      // High Voltage Output
  24526: ['LR', channels('AO', 4)],      // 130V RMS AO
  24836: ['MB', channels('AO', 8)],      // Current Sensor Emulator
  24034: ['KI'],                         // PSU 0.5A
  23880: ['KL', channels('AO', 2)],      // PSU 2.5A
  23841: ['KK'],                         // PSU 5A
  24569: ['LU'], 26301: ['NJ'],          // Analog Output 2.4, 2.5
  25371: ['MW'],                         // 24V Analog Output
  24572: ['LV'], 26304: ['NI'],          // Analog Input 2.5, 2.6
  24028: ['KV'], 26311: ['NK'],          // Digital Input 2.6, 2.7
  24025: ['KU'], 26314: ['NL'],          // Digital Output 2.6, 2.7
  23569: ['KA'],                         // BMS Analog Output
  23571: ['KB', { fixed: { DI: [17, 16], DO: [17, 16] } }],   // BMS Digital: no setting, wired to channels 17 to 32 (hardware manual, pinout): [first, how many]
  24681: ['LZ', channels('DI', 16)],     // Fiber Optic Input
  24678: ['MA', channels('DO', 16)],     // Fiber Optic Output
  25379: ['MX'],                         // Dual Resolver
  26097: ['NH'],                         // Shunt Emulator
  24579: ['LW', can()],                  // CAN Relay Output
  24642: ['LX', can()],                  // CAN Resistor Emulator
  25241: ['MP', can()],                  // HV CAN Resistor Emulator
  25244: ['MO', can()],                  // HV CAN Isolation Resistance
  25542: ['ND', can(4)], 26109: ['NM', can(4)],   // Smart Cell Emulator 3.0, 3.1
  25689: ['NA', network],                // Automotive Communications Extender
  23934: ['XX'],                         // Blank panel
};
/** Cards that are no product of their own in the catalogue. */
const PART_OF = { 'blank-panel': '23934' };
// The box: N, and always 0, because the list has no settings for it. Their app writes 0 then too; only their stored BMS example says N1.
const CHASSIS = 'N0', POOL = 32;

/** The catalogue product of a card id. (A card an admin added is known by its product id.) */
function productOf(lib, cardId) {
  for (const p of lib.products.values()) if ((p.card_id ?? p.id) === cardId) return p;
  return null;
}

const rowOf = (part) => (Object.hasOwn(CARDS, part ?? '') ? CARDS[part] : null);
const partOf = (lib, p, id) => (p && lib.details.products[p.id]?.sku) || (Object.hasOwn(PART_OF, id) ? PART_OF[id] : null);
/** The letters the list has for the part number of a card, or null. */
export const listLetters = (lib, p) => rowOf(partOf(lib, p, p.card_id ?? p.id))?.[0] ?? null;
/** Who has these letters already, in words, or null. `mine`: the id of the product that wants them. */
export function lettersTaken(lib, letters, mine) {
  const other = [...lib.products.values()].find((p) => p.id !== mine && p.kind === 'hil-connect' && (p.specs?.code ?? listLetters(lib, p)) === letters);
  const me = lib.products.get(mine);
  return other ? `the ${other.name}` : Object.values(CARDS).some((c) => c[0] === letters) && !(me && listLetters(lib, me) === letters) ? 'another card on the hardware team\'s list' : null;
}
/** The setting of a card that is not on the list: with a switch for one type of channels it takes a group of its own, else it stays 0. */
function ruleFor(lib, p) {
  const c = cardNow(lib.channels, p), own = ['AO', 'AI', 'DO', 'DI'].filter((t) => c[t] && c.selectable?.includes(t));
  return own.length === 1 && own[0] !== 'AI' && POOL % c[own[0]] === 0 ? channels(own[0], c[own[0]]) : {};
}

/** -> { code, why }: the code, or null and the reason in plain words. `slots`: { A..H: card id }. */
export function hcCode(lib, slots) {
  const cards = [];
  for (const s of SLOTS) {
    const id = slots?.[s] ?? 'blank-panel', p = productOf(lib, id);
    const part = partOf(lib, p, id), row = rowOf(part), letters = p?.specs?.code ?? row?.[0];
    if (!letters) return { code: null, why: `No code: ${p?.name ?? id} ${part ? `(part number ${part}) is not in the code list` : 'has no part number'}.${p ? ' You can give it code letters on its product.' : ''}` };
    cards.push({ letters, rule: row ? row[1] ?? {} : ruleFor(lib, p), setting: 0 });
  }

  const used = { AO: new Set(), DI: new Set(), DO: new Set() }, fixed = { AO: new Set(), DI: new Set(), DO: new Set() };
  const take = (into, pool, from, n) => { for (let i = 0; i < n; i++) into[pool].add(from + i); };
  for (const c of cards) for (const [pool, [first, n]] of Object.entries(c.rule.fixed ?? {})) take(fixed, pool, first - 1, n);
  for (const c of [...cards].reverse()) {
    const { pool, size } = c.rule;
    if (!pool) continue;
    const groups = Array.from({ length: POOL / size }, (_, g) => g), free = (...sets) => groups.find((g) => !sets.some((s) => Array.from({ length: size }, (_, i) => g * size + i).some((ch) => s[pool].has(ch))));
    // an output channel can drive a fixed card and one with a switch, so that is the way out when no group is left (channels.js counts the same way)
    const g = free(used, fixed) ?? (pool === 'DI' ? undefined : free(used));
    if (g === undefined) return { code: null, why: `No code: the cards need more than ${POOL} ${pool} channels.` };
    take(used, pool, g * size, size);
    c.setting = g;
  }

  let address = 0, net = 0;
  for (const c of cards) if (c.rule.can === 1) c.setting = address++;
  address = Math.max(1, address);
  for (const c of cards) if (c.rule.can > 1) { c.setting = address; address += c.rule.can; }
  for (const c of cards) if (c.rule.network) c.setting = net++;

  return { code: CHASSIS + cards.map((c) => c.letters + c.setting).join(''), why: null };
}

/** The code with a small Copy button. Where copying is blocked (the website around the app can do that), it selects the code instead. */
export function codeLine(code) {
  const line = document.createElement('span'), text = document.createElement('span'), b = document.createElement('button');
  line.className = 'hc-code'; text.className = 'hc-code-text'; text.textContent = code;
  b.type = 'button'; b.className = 'hc-copy'; b.textContent = 'Copy'; b.setAttribute('aria-label', `Copy the code ${code}`);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); b.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(text); b.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 2500);
  });
  line.append(text, b);
  return line;
}
