// The configuration code of a HIL Connect: one short text that says what is in the box, the same way Typhoon's own
// "HIL Connect Configurator" (a Power App of the hardware team) writes it. Pasted there, it opens the same HIL Connect.
//
//   N0 JV3 JV2 JU1 JU0 LV0 LU0 KV0 KU0        written without the spaces
//   box  A   B   C   D   E   F   G   H        two letters: the card and its revision. The number: that card's setting.
//
// Nothing is stored: the same cards in the same slots always give the same code.
// The letters hang on the part number, so they follow when an admin gives a card a newer one. A new card of Typhoon's
// needs one new row in CARDS. The letters and settings come from the hardware team's list ("MHC Card Database").
// That list also holds costs and customers' own cards: never copy those here.
//
// The app does not ask the visitor for the settings. It picks ones that do not clash:
//   channel groups   every card gets channels of its own, counted from slot H to slot A
//   CAN and network  every card gets an address of its own, counted from slot A to slot H. A cell emulator takes four, from 1 on.
//   the rest         0, the list's first choice: voltage for analog cards, 24 V for the digital output
// This gives Typhoon's own code for Universal, and the settings of its BMS example.
import { SLOTS } from './channels.js';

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
  23571: ['KB', { fixed: { DI: 16, DO: 16 } }],   // BMS Digital: no setting, so taken to sit on the first 16 channels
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
const PART_OF = { 'blank-panel': '23934', 'hv-can-resistor-emulator': '25241' };
// The box: N, and always 0, because the list has no settings for it. Their app writes 0 then too; only their stored BMS example says N1.
const CHASSIS = 'N0', POOL = 32;

/** The catalogue product of a card id. (A card an admin added is known by its product id.) */
function productOf(lib, cardId) {
  for (const p of lib.products.values()) if ((p.card_id ?? p.id) === cardId) return p;
  return null;
}

/** -> { code, why }: the code, or null and the reason in plain words. `slots`: { A..H: card id }. */
export function hcCode(lib, slots) {
  const cards = [];
  for (const s of SLOTS) {
    const id = slots?.[s] ?? 'blank-panel', p = productOf(lib, id);
    const part = (p && lib.details.products[p.id]?.sku) || (Object.hasOwn(PART_OF, id) ? PART_OF[id] : null), row = Object.hasOwn(CARDS, part ?? '') ? CARDS[part] : null;
    if (!row) return { code: null, why: `No code: ${p?.name ?? id} ${part ? `(part number ${part}) is not in the code list` : 'has no part number'}.` };
    cards.push({ letters: row[0], rule: row[1] ?? {}, setting: 0 });
  }

  const used = { AO: new Set(), DI: new Set(), DO: new Set() };
  const take = (pool, from, n) => { for (let i = 0; i < n; i++) used[pool].add(from + i); };
  for (const c of cards) for (const [pool, n] of Object.entries(c.rule.fixed ?? {})) take(pool, used[pool].size, n);
  for (const c of [...cards].reverse()) {
    const { pool, size } = c.rule;
    if (!pool) continue;
    let g = 0;
    while (g * size < POOL && Array.from({ length: size }, (_, i) => g * size + i).some((ch) => used[pool].has(ch))) g++;
    if (g * size >= POOL) return { code: null, why: `No code: the cards need more than ${POOL} ${pool} channels.` };
    take(pool, g * size, size);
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
