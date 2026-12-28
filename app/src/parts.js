// Parts list of a rack or desk setup. Pure data, no three.js, no DOM.
// The configurator shows what a setup is made of. It never shows what it costs: Typhoon HIL answers a
// quote request by hand.
//
//   partsList(lib, cfg, layout, cablePlan, academic, mode) -> { groups: [{ name, lines: [line] }], academic }
//   line: { key, part, name, qty, note?, included?, made?: [{ part, name }] }
//   `academic` is packed/academic.json: what a HIL device is called for universities, and the software that comes along.

export const GROUPS = ['HIL devices', 'Interface', 'HIL Compatible® devices', 'Cables and accessories', 'Rack and third-party', 'Software, included'];
export const TIERS = { base: 'HILCore Base', pro: 'HILCore Pro', max: 'HILCore Max' };

/** HILCore tiers a device can take: up to its highest tier (the one universities get); HIL101 and HIL404 stop at Pro. */
export function tiersFor(deviceProduct, academic) {
  const top = academic?.items?.[deviceProduct]?.tier;
  return top === 'HILCore Max' ? ['base', 'pro', 'max'] : ['base', 'pro'];
}

const UNIVERSAL_ITEM = (confId) => `hil-connect-${confId}-configuration-with-8-modules`;

/** Catalogue product of a HIL Connect card id (cards.json id), or null (blank panel). */
function cardProduct(lib, cardId) {
  for (const [id, p] of lib.products) if (p.card_id === cardId) return id;
  return null;
}

/** Catalogue product of the rack. Its description names it in `price_list_item` (e.g. "RSV6/42U-60TH"), a field of the hardware team's files. */
function rackProduct(lib, rackId) {
  const item = lib.desc(rackId)?.price_list_item;
  if (!item) return { id: null, name: lib.product(rackId)?.name ?? rackId };
  for (const [id, p] of lib.products) if (p.name.endsWith(item)) return { id, name: p.name };
  return { id: null, name: `Server Rack | ${item}` };
}

/**
 * mode.academic: a university setup. A HIL device is then listed under its academic name and part number,
 * which carry its highest HILCore tier. Otherwise HILCore Base comes with the device, and a Pro or Max
 * upgrade (item.hilcore) is its own line for sales to look at.
 * mode.extra: desk mode's boards, controllers and cables.
 */
export function partsList(lib, cfg, layout, cablePlan, academic, mode = {}) {
  const A = mode.academic ? academic?.items ?? {} : {};
  const D = lib.details, sku = (id) => (id ? D.products[id]?.sku ?? '' : '');
  const groups = new Map(GROUPS.map(g => [g, new Map()]));
  const add = (group, key, line, qty = 1) => {
    const g = groups.get(group), e = g.get(key);
    if (e) { e.qty += qty; return; }
    g.set(key, { key, qty, ...line });
  };
  const product = (group, id, qty = 1, extra = {}) => A[id]
    ? add(group, id, { part: A[id].sku ?? sku(id), name: A[id].name, ...extra }, qty)
    : add(group, id, { part: sku(id), name: lib.product(id)?.name ?? id, ...extra }, qty);
  const included = (key, name, qty = 1) => add('Software, included', key, { part: '', name, included: true }, qty);
  let devices = 0;
  /** HIL device, and for a commercial setup the Base tier that comes with it and any upgrade asked for. */
  const device = (id, it) => {
    product('HIL devices', id);
    devices++;
    if (mode.academic && A[id]) return;
    included('hilcore-base', 'HILCore Base, with each HIL device');
    const tier = it.hilcore && it.hilcore !== 'base' && tiersFor(id, academic).includes(it.hilcore) ? it.hilcore : null;
    if (tier) add('HIL devices', `tier:${id}:${tier}`, { part: '', name: `${TIERS[tier]} for ${lib.product(id)?.name ?? id}`, note: 'needs consultation with sales' });
  };

  const byId = new Map(cfg.items.map(i => [i.id, i]));
  for (const li of layout.items) {
    const it = byId.get(li.id), p = lib.product(it.product);
    if (!p) continue;
    if (it.system && D.systems[it.system]) {
      // negotiated HIL compatible: what it is made of
      const s = D.systems[it.system], uni = UNIVERSAL_ITEM('universal');
      const made = [{ part: sku(uni), name: lib.product(uni)?.name ?? 'HIL Connect, Universal configuration' }];
      made.push(s.controller ? { part: sku(s.controller), name: lib.product(s.controller)?.name ?? s.controller }
        : { part: '', name: `${s.manufacturer} controller (third-party)` });
      add('HIL Compatible® devices', `sys:${it.system}`, { part: '', name: `${s.name} (negotiated)`, made });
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
      add('Cables and accessories', 'shelf', { part: '', name: 'Rack shelf, 1U' });
    } else if (p.kind === 'hil-device') device(it.product, it);
    else if (p.kind === 'hil-compatible') product('HIL Compatible® devices', it.product);
    else product('Rack and third-party', it.product);
  }
  // desk mode: boards, controllers and cables on the desk (the desk's HIL devices are listed above)
  for (const x of mode.extra ?? []) {
    if (!x.id) add(x.group, `u:${x.name}`, { part: '', name: x.name, note: x.note }, x.qty ?? 1);   // a plain line, not a catalogue product
    else if (lib.product(x.id)?.kind === 'third-party') add(x.group, x.id, { part: '', name: lib.product(x.id).name, note: 'third-party, bought separately' }, x.qty ?? 1);
    else product(x.group, x.id, x.qty ?? 1);
  }
  for (const c of cablePlan?.items ?? []) {
    const custom = c.product === 'hil-io-cable-set';
    add('Cables and accessories', `${c.product}@${c.lengthM}`, { part: sku(c.product), name: c.name,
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
  if (rack) add('Rack and third-party', `rack:${rack.id ?? rack.name}`, { part: sku(rack.id), name: rack.name });

  // software that comes with every HIL system
  if (devices) {
    const S = academic?.included_software;
    for (const s of S?.both ?? []) included(`sw:${s.name}`, s.name);
    if (mode.academic) for (const s of S?.academic ?? []) included(`sw:${s.name}`, s.name);
  }

  const out = [];
  for (const [name, m] of groups) if (m.size) out.push({ name, lines: [...m.values()] });
  return { groups: out, academic: !!mode.academic };
}
