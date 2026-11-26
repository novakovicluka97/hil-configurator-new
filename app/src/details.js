// Description panel for a selected unit or a HIL Connect card: name, part
// number, catalogue description and key data. Data only from the packed files
// (details.json, description files, rules, cards); prices only when the
// configurator passes them in.
import { cardUse } from './channels.js';
import { priceOf, money, hilConnectPrice } from './pricing.js';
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

function priceLine(price, currency, extra = '') {
  if (!price) return null;
  return el('p', 'price-line', price.unit == null ? `List price: on request${extra}` : `List price: ${money(price.unit, currency)}${extra}`);
}

/**
 * Panel for rack item `it`. `pricing` = {prices, currency} in the configurator, else null.
 * `cfg` gives the connections for "IO rows in use".
 */
/** Only the price line(s) of a panel, or null: used when the info panel shows the rest. */
function priceOnly(box) {
  const keep = [...box.querySelectorAll('.price-line')];
  if (!keep.length) return null;
  box.replaceChildren(...keep);
  return box;
}

/** `compact`: the info panel is showing the description and key data, so return the price only. */
export function describeItem(lib, cfg, layoutItem, it, pricing, compact = false) {
  const box = describeItemFull(lib, cfg, layoutItem, it, pricing);
  return compact ? priceOnly(box) : box;
}

export function describeCard(lib, cardId, pricing, compact = false) {
  const box = describeCardFull(lib, cardId, pricing);
  return compact ? priceOnly(box) : box;
}

function describeItemFull(lib, cfg, layoutItem, it, pricing) {
  const D = lib.details, box = el('div', 'details');
  const p = lib.product(it.product);
  const head = (id, name) => {
    box.append(el('h3', '', name));
    const sku = D.products[id]?.sku;
    if (sku) box.append(el('p', 'sku', `Part number ${sku}`));
    const text = D.products[id]?.description;
    if (text) box.append(el('p', 'desc', text));
  };
  const price = (id) => {
    if (!pricing) return null;
    const a = pricing.academic ? pricing.prices.academic?.items?.[id] : null;
    return { unit: a ? a.price[pricing.currency] ?? null : priceOf(pricing.prices, id, pricing.currency), academic: !!a };
  };
  const sys = it.system ? D.systems[it.system] : null;

  if (sys) {
    box.append(el('h3', '', sys.name), el('p', 'desc', `Negotiated HIL compatible, built from a HIL Connect in the Universal configuration and the ${sys.manufacturer} controller.`));
    box.append(dl([['Manufacturer', sys.manufacturer], ['Applications', sys.applications], ['Works with', sys.hil_devices],
      ['Requirements', sys.additional_requirements], ['Made of', ['HIL Connect, Universal configuration', sys.controller ? lib.product(sys.controller)?.name : `${sys.manufacturer} controller`]],
      ['Web page', sys.web_page ? link(sys.web_page) : null]]));
    if (pricing) box.append(el('p', 'price-line', 'Price: on request (negotiated).'));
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
    if (pricing) {
      const hp = hilConnectPrice(lib, cards, pricing.prices, pricing.currency);
      box.append(el('p', 'price-line', hp.unit != null ? `List price: ${money(hp.unit, pricing.currency)} (${hp.name})`
        : `List price: from ${money(hp.from, pricing.currency)}, plus ${hp.open} card${hp.open > 1 ? 's' : ''} on request`));
    }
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
    const pr = price(id);
    const pl = priceLine(pr, pricing?.currency, pr?.academic ? ' (academic, with its HILCore tier)' : pricing ? ' (HILCore Base included)' : '');
    if (pl) box.append(pl);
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
  const pl = priceLine(price(it.product), pricing?.currency, c?.negotiated ? ' (negotiated)' : '');
  if (pl) box.append(pl);
  return box;
}

/** Panel for one HIL Connect card (cards.json data via its description file). */
function describeCardFull(lib, cardId, pricing) {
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
  if (pricing && product) {
    const v = priceOf(pricing.prices, product, pricing.currency);
    box.append(el('p', 'price-line', v == null ? 'List price: on request' : `List price: ${money(v, pricing.currency)}`));
  }
  return box;
}
