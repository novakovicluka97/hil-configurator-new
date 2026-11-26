// Parts list and price of a rack. Pure data, no three.js, no DOM.
// Only the configurator loads list prices (priced/prices.json); the viewer never
// calls this module. A product without a list price is "on request": it is
// never counted as zero, and the total reads "from X, plus N on request".
//
//   partsList(lib, cfg, layout, cablePlan, prices, currency) ->
//     { groups: [{ name, lines: [line] }], total, onRequest, currency, date }
//   line: { key, part, name, qty, unit, total, note?, made?: [{ part, name }] }
//         unit/total are numbers, or null for "on request"

export const GROUPS = ['HIL devices', 'Interface', 'HIL compatibles', 'Cables and accessories', 'Rack and third-party', 'Software, included'];
export const TIERS = { base: 'HILCore Base', pro: 'HILCore Pro', max: 'HILCore Max' };

/** HILCore tiers a device can take: up to its academic (highest) tier; HIL101 and HIL404 stop at Pro. */
export function tiersFor(lib, deviceProduct, prices) {
  const top = prices?.academic?.items?.[deviceProduct]?.tier;
  return top === 'HILCore Max' ? ['base', 'pro', 'max'] : ['base', 'pro'];
}

const UNIVERSAL_ITEM = (confId) => `hil-connect-${confId}-configuration-with-8-modules`;

export function priceOf(prices, id, currency) {
  const p = id ? prices.prices[id] : null;
  const v = p ? p[currency] : null;
  return typeof v === 'number' ? v : null;
}

/** Catalogue product of a HIL Connect card id (cards.json id), or null (blank panel). */
function cardProduct(lib, cardId) {
  for (const [id, p] of lib.products) if (p.card_id === cardId) return id;
  return null;
}

/** Catalogue product of the rack (its description's price_list_item, e.g. "RSV6/42U-60TH"). */
function rackProduct(lib, rackId) {
  const item = lib.desc(rackId)?.price_list_item;
  if (!item) return { id: null, name: lib.product(rackId)?.name ?? rackId };
  for (const [id, p] of lib.products) if (p.name.endsWith(item)) return { id, name: p.name };
  return { id: null, name: `Server Rack | ${item}` };
}

/**
 * mode.academic: academic prices where the academic list has the product (HIL devices with
 * their highest HILCore tier); otherwise commercial list prices, HILCore Base included and any
 * Pro / Max upgrade (item.hilcore) on request.
 */
export function partsList(lib, cfg, layout, cablePlan, prices, currency, mode = {}) {
  const A = mode.academic ? prices.academic?.items ?? {} : {};
  const D = lib.details, sku = (id) => (id ? D.products[id]?.sku ?? '' : '');
  const groups = new Map(GROUPS.map(g => [g, new Map()]));
  const add = (group, key, line, qty = 1) => {
    const g = groups.get(group), e = g.get(key);
    if (e) { e.qty += qty; return; }
    g.set(key, { key, qty, ...line });
  };
  const product = (group, id, qty = 1, extra = {}) => A[id]
    ? add(group, id, { part: A[id].sku ?? sku(id), name: A[id].name, unit: A[id].price[currency] ?? null, note: 'academic price', ...extra }, qty)
    : add(group, id, { part: sku(id), name: lib.product(id)?.name ?? id, unit: priceOf(prices, id, currency), ...extra }, qty);
  const included = (key, name, qty = 1) => add('Software, included', key, { part: '', name, unit: 0, included: true }, qty);
  let devices = 0;
  /** HIL device: its price, and in commercial mode the included Base tier and any upgrade on request. */
  const device = (id, it) => {
    product('HIL devices', id);
    devices++;
    if (mode.academic && A[id]) return;
    included('hilcore-base', 'HILCore Base, with each HIL device');
    const tier = it.hilcore && it.hilcore !== 'base' && tiersFor(lib, id, prices).includes(it.hilcore) ? it.hilcore : null;
    if (tier) add('HIL devices', `tier:${id}:${tier}`, { part: '', name: `${TIERS[tier]} for ${lib.product(id)?.name ?? id}`, unit: null, note: 'needs consultation with sales' });
  };

  const byId = new Map(cfg.items.map(i => [i.id, i]));
  for (const li of layout.items) {
    const it = byId.get(li.id), p = lib.product(it.product);
    if (!p) continue;
    if (it.system && D.systems[it.system]) {
      // negotiated HIL compatible: what it is made of, the whole system on request
      const s = D.systems[it.system], uni = UNIVERSAL_ITEM('universal');
      const made = [{ part: sku(uni), name: lib.product(uni)?.name ?? 'HIL Connect, Universal configuration' }];
      made.push(s.controller ? { part: sku(s.controller), name: lib.product(s.controller)?.name ?? s.controller }
        : { part: '', name: `${s.manufacturer} controller (third-party)` });
      add('HIL compatibles', `sys:${it.system}`, { part: '', name: `${s.name} (negotiated)`, unit: null, made });
    } else if (p.model === 'HILConnect_chassis') {
      const cards = li.cards ?? {};
      const conf = lib.hc.configurations.find(c => Object.keys(c.slots).every(s => c.slots[s] === cards[s]));
      const confItem = conf && lib.product(UNIVERSAL_ITEM(conf.id)) ? UNIVERSAL_ITEM(conf.id) : null;
      if (confItem) product('Interface', confItem, 1, { note: `cards match the ${conf.name} configuration` });
      else {
        product('Interface', 'hil-connect-chassis');
        for (const cardId of Object.values(cards)) {
          const cp = cardProduct(lib, cardId);
          if (cp) product('Interface', cp);              // blank panels are not catalogue items
        }
      }
    } else if (it.carries) {
      device(it.carries, it);
      add('Cables and accessories', 'shelf', { part: '', name: 'Rack shelf, 1U', unit: priceOf(prices, it.product, currency) });
    } else if (p.kind === 'hil-device') device(it.product, it);
    else if (p.kind === 'hil-compatible') product('HIL compatibles', it.product);
    else product('Rack and third-party', it.product);
  }
  // desk mode: boards, controllers and cables on the desk (pricing of the desk's HIL device is above)
  for (const x of mode.extra ?? []) {
    if (x.unlisted) { add(x.group, `u:${x.name}`, { part: '', name: x.name, unit: null, unlisted: true, note: x.note }, x.qty ?? 1); continue; }
    const bundle = x.bundle && mode.academic && devices ? `${x.id}-academic-bundle` : null;
    const bp = bundle ? priceOf(prices, bundle, currency) : null;
    if (bp == null && lib.product(x.id)?.kind === 'third-party' && priceOf(prices, x.id, currency) == null) {
      add(x.group, x.id, { part: '', name: lib.product(x.id).name, unit: null, unlisted: true, note: 'third-party, bought separately' }, x.qty ?? 1);
      continue;
    }
    if (bp != null) add(x.group, x.id, { part: sku(bundle) || sku(x.id), name: lib.product(x.id)?.name ?? x.id, unit: bp, note: 'academic bundle price, with a HIL device' }, x.qty ?? 1);
    else product(x.group, x.id, x.qty ?? 1);
  }
  for (const c of cablePlan?.items ?? []) {
    const custom = c.product === 'hil-io-cable-set';
    add('Cables and accessories', `${c.product}@${c.lengthM}`, { part: sku(c.product), name: c.name, unit: custom ? null : priceOf(prices, c.product, currency),
      note: custom ? `${c.lengthM.toFixed(1)} m, longer than the standard sets` : undefined }, c.qty);
  }
  // switch port rule: note it on the switch line(s)
  const net = cablePlan?.network;
  if (net?.overflow?.length) {
    for (const l of groups.get('Rack and third-party').values()) {
      if (lib.units.third_party[l.key]?.network_ports) l.note = `${net.needed} ports needed, ${net.available} available: add another switch`;
    }
  }
  const rack = cfg.rack ? rackProduct(lib, cfg.rack) : null;
  if (rack) add('Rack and third-party', `rack:${rack.id ?? rack.name}`, { part: sku(rack.id), name: rack.name, unit: priceOf(prices, rack.id, currency) });

  // software included with every HIL system (typhoon-hil.com configurator; academic quote catalogue)
  if (devices) {
    const S = prices.academic?.included_software;
    for (const s of S?.both ?? []) included(`sw:${s.name}`, s.name);
    if (mode.academic) for (const s of S?.academic ?? []) included(`sw:${s.name}`, s.name);
  }

  let total = 0, onRequest = 0;
  const out = [];
  for (const [name, m] of groups) {
    const lines = [...m.values()].map(l => ({ ...l, total: l.unit == null ? null : l.unit * l.qty }));
    for (const l of lines) { if (l.included || l.unlisted) continue; if (l.total == null) onRequest += l.qty; else total += l.total; }
    if (lines.length) out.push({ name, lines });
  }
  return { groups: out, total, onRequest, currency, date: prices.date, academic: !!mode.academic };
}

/** Price of one HIL Connect draft (configurator panel): {name, unit|null, parts:[...]} */
export function hilConnectPrice(lib, slots, prices, currency) {
  const conf = lib.hc.configurations.find(c => Object.keys(c.slots).every(s => c.slots[s] === slots[s]));
  const confItem = conf && lib.product(UNIVERSAL_ITEM(conf.id)) ? UNIVERSAL_ITEM(conf.id) : null;
  if (confItem) return { name: lib.product(confItem).name, unit: priceOf(prices, confItem, currency) };
  let sum = priceOf(prices, 'hil-connect-chassis', currency), open = sum == null ? 1 : 0;
  for (const cardId of Object.values(slots)) {
    const cp = cardProduct(lib, cardId);
    if (!cp) continue;
    const v = priceOf(prices, cp, currency);
    if (v == null) open++; else sum += v;
  }
  return { name: 'HIL Connect chassis plus cards', unit: open ? null : sum, from: sum, open };
}

// ---------- formatting and export ----------

export function money(n, currency) { return `${Math.round(n).toLocaleString('en-US')} ${currency}`; }

export function totalText(list) {
  const t = money(list.total, list.currency);
  return list.onRequest ? `from ${t}, plus ${list.onRequest} item${list.onRequest > 1 ? 's' : ''} on request` : t;
}

/** Rows for the clipboard / CSV: header, group titles, lines, made-of lines, total. */
function rows(list) {
  const cur = list.currency, out = [['Part number', 'Name', 'Quantity', `Unit price (${cur})`, `Line total (${cur})`]];
  for (const g of list.groups) {
    out.push(['', g.name, '', '', '']);
    for (const l of g.lines) {
      const cell = (v) => (l.included ? 'included' : l.unlisted ? 'not in the price list' : v == null ? 'on request' : String(v));
      out.push([l.part ?? '', l.name + (l.note ? ` (${l.note})` : ''), String(l.qty), cell(l.unit), cell(l.total)]);
      for (const m of l.made ?? []) out.push([m.part ?? '', `   made of: ${m.name}`, '', '', '']);
    }
  }
  out.push(['', list.onRequest ? `Total of listed items, plus ${list.onRequest} on request` : 'Total', '', '', String(list.total)]);
  out.push(['', `${list.academic ? 'Academic list prices' : 'List prices'} of ${list.date}. Internal. Not an offer.`, '', '', '']);
  return out;
}

/** Tab-separated text: pastes into Excel as columns, numbers as numbers. */
export function toTSV(list) {
  return rows(list).map(r => r.map(c => String(c).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\r\n');
}

export function toCSV(list) {
  const q = (c) => /[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c;
  return rows(list).map(r => r.map(c => q(String(c))).join(',')).join('\r\n');
}
