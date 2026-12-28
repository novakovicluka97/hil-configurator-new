// Description panel for a selected unit or a HIL Connect card: name, part
// number, catalogue description and key data. Data only from the packed files
// (details.json, description files, rules, cards).
import { cardUse } from './channels.js';
import { itemName, itemUnits, deviceName } from './rackmodel.js';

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

function link(url) {
  const a = el('a', '', url.replace(/^https?:\/\//, '').replace(/\/$/, ''));
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  return a;
}

/**
 * Panel for rack item `it`. `cfg` gives the connections for "IO rows in use".
 * `compact`: the info panel is showing the description and key data already, so nothing is repeated here (null).
 */
export function describeItem(lib, cfg, layoutItem, it, compact = false) {
  return compact ? null : describeItemFull(lib, cfg, layoutItem, it);
}

export function describeCard(lib, cardId, compact = false) {
  return compact ? null : describeCardFull(lib, cardId);
}

function describeItemFull(lib, cfg, layoutItem, it) {
  const D = lib.details, box = el('div', 'details');
  const p = lib.product(it.product);
  const head = (id, name) => {
    box.append(el('h3', '', name));
    const sku = D.products[id]?.sku;
    if (sku) box.append(el('p', 'sku', `Part number ${sku}`));
    const text = D.products[id]?.description;
    if (text) box.append(el('p', 'desc', text));
  };
  const sys = it.system ? D.systems[it.system] : null;

  if (sys) {
    box.append(el('h3', '', sys.name), el('p', 'desc', `Negotiated HIL Compatible® device, built from a HIL Connect in the Universal configuration and the ${sys.manufacturer} controller.`));
    box.append(dl([['Manufacturer', sys.manufacturer], ['Applications', sys.applications], ['Works with', sys.hil_devices],
      ['Requirements', sys.additional_requirements], ['Made of', ['HIL Connect, Universal configuration', sys.controller ? lib.product(sys.controller)?.name : `${sys.manufacturer} controller`]],
      ['Web page', sys.web_page ? link(sys.web_page) : null]]));
    return box;
  }
  if (p?.model === 'HILConnect_chassis') {
    head('hil-connect-chassis', itemName(lib, it));
    const cards = layoutItem?.cards ?? {};
    const list = el('ol', 'cards');
    for (const s of 'ABCDEFGH') {
      const id = cards[s] ?? 'blank-panel', d = lib.desc(id);
      const li = el('li');
      li.append(el('span', 's', s), el('span', '', id === 'blank-panel' ? 'Blank panel' : d?.name ?? id), el('span', 'use', id === 'blank-panel' ? '' : cardUse(id, lib.channels)));
      list.append(li);
    }
    box.append(dl([['Height', '6U'], ['Slots', '8, one card each'], ['Connects to', 'one IO row of a HIL device']]), el('p', 'label', 'Cards (seen from behind)'), list);
    return box;
  }
  const dev = deviceName(lib, it);
  if (dev) {
    const id = it.carries ?? it.product, r = lib.rules.hil_devices[dev], e = lib.entries.get(lib.product(id)?.model);
    head(id, dev + (it.carries ? ' on a rack shelf' : ''));
    const used = cfg.connections.filter(k => k.to === it.id).reduce((n, k) => n + (k.rows?.length ?? 1), 0);
    box.append(dl([['Mounting', r.mounting === 'desk' ? 'desk device (in a rack on a shelf)' : `${r.rack_units}U rack device`],
      ['IO rows', `${r.io_rows} (${used} in use)`], ['Paralleling link', `${r.hssl}, up to ${r.max_in_chain} devices in a chain`],
      ['Size', e?.size_mm ? `${Math.round(e.size_mm.width)} × ${Math.round(e.size_mm.height)} × ${Math.round(e.size_mm.depth)} mm` : null]]));
    return box;
  }
  head(it.product, p?.name ?? it.product);
  const c = D.compatibles[it.product];
  const u = itemUnits(lib, it);
  box.append(dl([
    ['Height', u ? `${u}U` : null],
    ...(c ? [['Manufacturer', c.manufacturer], ['Applications', c.applications], ['Works with', c.hil_devices], ['IO', c.io_requirements],
      ['Requirements', c.additional_requirements], ['Web page', c.web_page ? link(c.web_page) : null]] : []),
    ...(lib.units.third_party[it.product] ? [['Drawn as', 'a generic rack box (no 3D model yet)']] : []),
  ]));
  return box;
}

/** Panel for one HIL Connect card (cards.json data via its description file). */
function describeCardFull(lib, cardId) {
  const box = el('div', 'details'), d = lib.desc(cardId);
  if (!d || cardId === 'blank-panel') { box.append(el('p', 'desc', 'Blank panel: an empty slot.')); return box; }
  let product = null;
  for (const [id, p] of lib.products) if (p.card_id === cardId) product = id;
  box.append(el('h3', '', lib.product(product)?.name ?? d.name));
  const sku = lib.details.products[product]?.sku;
  if (sku) box.append(el('p', 'sku', `Part number ${sku}`));
  const text = lib.details.products[product]?.description;
  if (text) box.append(el('p', 'desc', text));
  box.append(dl([['IO type', d.io_type], ['Channels', d.channels], ['HIL channels', cardUse(cardId, lib.channels)],
    ['Connectors', [...new Set((d.connectors ?? []).map(c => c.type.replace(/\s*\(.*\)$/, '')))]], ['Part numbers', d.part_numbers]]));
  return box;
}
