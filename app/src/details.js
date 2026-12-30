// Description panel for a selected unit or a HIL Connect card: name, part
// number and key data. The catalogue's descriptions are internal notes: only the admin page has them. Data only from the packed files
// (details.json, description files, rules, cards).
import { cardUseMark } from './carduse.js';
import { itemUnits, deviceName, hostOf, genericBox, wholeConnect } from './rackmodel.js';
import { worksWith, parallelNames, chainLimit, ioText, ioOf, ioRowText, controllerOk } from './fits.js';
import { sizeText } from './units.js';
import { hcCode, codeLine } from './hccode.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function dl(pairs) {
  const d = el('dl', 'keydata');
  for (const [k, v] of pairs) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    d.append(el('dt', '', k));
    const dd = el('dd');
    if (v instanceof Node) dd.append(v); else dd.textContent = Array.isArray(v) ? v.join(', ') : String(v);
    d.append(dd);
  }
  return d;
}

/**
 * Details of rack item `it`, shown under its name. `cfg` gives the connections for "IO rows in use".
 */
export function describeItem(lib, cfg, layoutItem, it) {
  const D = lib.details, box = el('div', 'details');
  const p = lib.product(it.product);
  const number = (id) => ['Part number', D.products[id]?.sku];
  const sys = it.system ? D.systems[it.system] : null;

  if (sys) {
    box.append(el('p', 'desc', `Negotiated HIL Compatible® device, built from a HIL Connect in the Universal configuration and the ${sys.manufacturer} controller.`));
    box.append(dl([['Manufacturer', sys.manufacturer], ['Applications', sys.applications], ['Works with', worksWith(lib, it.system)],
      ['Requirements', sys.additional_requirements], ['Made of', ['Universal HIL Connect', sys.controller ? lib.product(sys.controller)?.name : `${sys.manufacturer} controller`]]]));
    return box;
  }
  if (p?.model === 'HILConnect_chassis') {
    const cards = layoutItem?.cards ?? {};
    const list = el('ol', 'cards'), names = new Map([...lib.products.values()].filter((x) => x.card_id).map((x) => [x.card_id, x.name]));
    for (const s of 'ABCDEFGH') {
      const id = cards[s] ?? 'blank-panel', d = lib.desc(id);
      const li = el('li');
      li.append(el('span', 's', s), el('span', '', id === 'blank-panel' ? 'Blank panel' : names.get(id) ?? d?.name ?? id), id === 'blank-panel' ? el('span', 'use') : cardUseMark(id, lib.channels));
      list.append(li);
    }
    const { code } = hcCode(lib, cards);
    // the same part number as in the parts list
    box.append(dl([number(wholeConnect(lib, cards)?.id ?? 'hil-connect-chassis'), ['Height', '6U'], ['Slots', '8, one card each'], ['Connects to', 'one IO row of a HIL device'], ['Works with', worksWith(lib, it.product)]]), el('p', 'label', 'Cards (seen from behind)'), list);
    if (code) box.append(dl([['Code', codeLine(code)]]));
    return box;
  }
  const dev = deviceName(lib, it), host = hostOf(lib, it);
  const used = cfg.connections.filter(k => k.to === it.id).reduce((n, k) => n + (k.rows?.length ?? 1), 0);
  const rows = host ? [['IO rows', `${ioOf(lib, host).rows} (${used} in use)`], ['Channels per IO row', ioRowText(lib, host)]] : [];
  if (dev) {
    const id = it.carries ?? it.product, r = lib.rules.hil_devices[dev], e = lib.entries.get(lib.product(id)?.model);
    box.append(dl([number(id), ['Mounting', r.mounting === 'desk' ? 'desk device (in a rack on a shelf)' : `${itemUnits(lib, it) ?? r.rack_units}U rack device`],
      ...rows, ['Connects with', parallelNames(lib, id)], ['Paralleling link', `${r.hssl}, up to ${chainLimit(lib, [id])} devices in a chain`],
      ['Size', e?.size_mm ? sizeText(e.size_mm.width, e.size_mm.height, e.size_mm.depth) : null]]));
    return box;
  }
  const id = it.carries ?? it.product, c = D.compatibles[id] ?? (lib.product(id)?.kind === 'hil-compatible' ? {} : null);
  const u = itemUnits(lib, it);
  box.append(dl([
    number(id), ['Height', u ? `${u}U` : null], ...rows, ...(host ? [['Connects over', 'the network: two cables to a network switch']] : []),
    ...(c ? [['Manufacturer', c.manufacturer], ['Applications', c.applications], ['Works with', worksWith(lib, id)], ['IO', ioText(lib, id, c.io_requirements)],
      ['Requirements', c.additional_requirements]] : []),
    ...(genericBox(lib, it.product) ? [['Drawn as', 'a generic rack box (no 3D model yet)']] : []),
  ]));
  return box;
}

/** Details of what is selected on the desk. `data`: deskmodel.js, deskData. `id`: the product. `dev`: its number in the stack when it is a HIL device. */
export function describeOnDesk(data, cfg, id, dev = null) {
  const { lib } = data, p = lib.product(id), box = el('div', 'details'), mm = lib.entries.get(p?.model ?? id)?.size_mm, name = (x) => lib.product(x)?.name ?? x;
  const size = ['Size', mm ? sizeText(mm.width, mm.height, mm.depth) : null], number = ['Part number', lib.details.products[id]?.sku];
  if (dev != null) {
    const used = cfg.boards.filter((b) => b.anchor.startsWith(`${dev}:`)).length;
    box.append(dl([number, ['IO rows', `${ioOf(lib, p).rows} (${used} in use)`], ['Channels per IO row', ioRowText(lib, p)], ['Connects with', parallelNames(lib, id)],
      ['Paralleling link', `${lib.rules.hil_devices[p.device].hssl}, up to ${chainLimit(lib, [id])} devices in a chain`], size]));
  } else if (data.boards.includes(id)) {
    box.append(dl([number, ['Works with', worksWith(lib, id)], ['Controllers', data.controllers.filter((c) => controllerOk(lib, lib.products.get(id) ?? { id }, lib.products.get(c) ?? { id: c })).map(name)], size]));
  } else box.append(dl([number, ['Goes with', data.boards.filter((b) => controllerOk(lib, lib.products.get(b) ?? { id: b }, lib.products.get(id) ?? { id })).map(name)], size]));
  return box;
}

/** What opens under the chosen card in the list (cards.json data via its description file). The row above it already has the name and the HIL channels. */
export function describeCard(lib, cardId) {
  const box = el('div', 'details'), d = lib.desc(cardId);
  if (!d || cardId === 'blank-panel') return null;
  let product = null;
  for (const [id, p] of lib.products) if (p.card_id === cardId) product = id;
  const sku = lib.details.products[product]?.sku, numbers = [...new Set([sku, ...[d.part_numbers ?? []].flat()].filter(Boolean).map(String))];
  box.append(dl([[numbers.length > 1 ? 'Part numbers' : 'Part number', numbers], ['IO type', d.io_type], ['Channels', d.channels],
    ['Connectors', [...new Set((d.connectors ?? []).map(c => c.type.replace(/\s*\(.*\)$/, '')))]]]));
  return box;
}
