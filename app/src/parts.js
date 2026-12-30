// Parts list of a rack or desk setup. Pure data, no three.js, no DOM.
// The configurator shows what a setup is made of. It never shows what it costs: Typhoon HIL answers a
// quote request by hand.
//
//   partsList(lib, cfg, layout, cablePlan, academic, mode) -> { groups: [{ name, lines: [line] }], academic, note }      note: a sentence under the list, or null
//   line: { key, part, name, qty, note?, included?, own?, made?: [{ part, name }] }
//   `own`: something the setup needs and the visitor brings: 'only', or 'ours' when we offer one as well. It does not count as an item.
//   `academic` is packed/academic.json: what a HIL device is called for universities, and the software that comes along.

import { rackId as idOf } from './racks.js';
import { missing } from './fits.js';
import { productOf, wholeConnect } from './rackmodel.js';

/**
 * Software and licences in the list: off, because they change too often. true brings them back everywhere: on the page, in the PDF,
 * in the email and in the quote request, for they all read this list. What there is to show stays in packed/academic.json.
 */
const SHOW_SOFTWARE = false;
/** Said under the list while they are off: on the page and in the PDF. The email says the same (server/api/_mail.php). */
const SOFTWARE_NOTE = 'Software and licenses are not listed here. Typhoon HIL will confirm them with your quote.';

export const GROUPS = ['HIL devices', 'Interface', 'HIL Compatible® devices', 'Cables and accessories', 'Rack and extras', 'Software, included'];

/** The line for what the visitor brings, in the rack and on the desk. `own` on a line: it has no number, and nothing counts it. */
export const OWN_SWITCH = { name: 'Network switch, ethernet, USB and power cables are not included', own: true };

const UNIVERSAL = 'hil-connect-universal-configuration-with-8-modules';

/** Catalogue product of a HIL Connect card id (cards.json id), or null (blank panel). */
function cardProduct(lib, cardId) {
  for (const [id, p] of lib.products) if (p.card_id === cardId) return id;
  return null;
}

/** Catalogue product of the rack a setup stands in. */
function rackProduct(lib, rackId) {
  for (const [id, p] of lib.products) if (p.kind === 'rack' && idOf(p) === rackId) return { id, name: p.name };
  return { id: null, name: lib.product(rackId)?.name ?? rackId };
}

/**
 * mode.academic: a university setup. A HIL device is then listed under its academic name and part number,
 * which carry its highest HILCore tier. Otherwise HILCore Base comes with the device; a higher tier is something
 * to talk about with sales, so the app does not ask for it. Without SHOW_SOFTWARE no HILCore tier is named at all.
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
  const academicName = (id) => (SHOW_SOFTWARE ? A[id].name : A[id].name.replace(/ with HILCore \w+/, ''));
  const product = (group, id, qty = 1, extra = {}) => A[id]
    ? add(group, id, { part: A[id].sku ?? sku(id), name: academicName(id), ...extra }, qty)
    : add(group, id, { part: sku(id), name: lib.product(id)?.name ?? id, ...extra }, qty);
  const included = (key, name, qty = 1) => SHOW_SOFTWARE && add('Software, included', key, { part: '', name, included: true }, qty);
  let devices = 0;
  /** HIL device, and for a commercial setup the Base tier that comes with it. */
  const device = (id) => {
    product('HIL devices', id);
    devices++;
    if (mode.academic && A[id]) return;
    included('hilcore-base', 'HILCore Base, with each HIL device');
  };

  const byId = new Map(cfg.items.map(i => [i.id, i]));
  for (const li of layout.items) {
    const it = byId.get(li.id), p = lib.product(it.product);
    if (!p) continue;
    if (it.system && D.systems[it.system]) {
      // negotiated HIL compatible: what it is made of
      const s = D.systems[it.system], uni = UNIVERSAL;
      const made = [{ part: sku(uni), name: lib.product(uni)?.name ?? 'Universal HIL Connect' }];
      made.push(s.controller ? { part: sku(s.controller), name: lib.product(s.controller)?.name ?? s.controller }
        : { part: '', name: `${s.manufacturer} controller (third-party)` });
      add('HIL Compatible® devices', `sys:${it.system}`, { part: sku(it.system), name: `${s.name} (negotiated)`, made });
    } else if (it.product === 'hil-connect-chassis') {
      const cards = li.cards ?? {};
      const whole = wholeConnect(lib, cards);
      if (whole) product('Interface', whole.id, 1, { note: `cards match the ${whole.name} configuration` });
      else {
        product('Interface', 'hil-connect-chassis');
        for (const cardId of Object.values(cards)) {
          const cp = cardProduct(lib, cardId);
          if (cp) product('Interface', cp);              // blank panels are not catalogue items
        }
      }
    } else if (it.carries) {
      if (lib.product(it.carries)?.kind === 'hil-device') device(it.carries);
      else product(lib.product(it.carries)?.kind === 'hil-compatible' ? 'HIL Compatible® devices' : 'Rack and extras', it.carries);
      add('Cables and accessories', 'shelf', { part: '', name: 'Rack shelf, 1U' });
    } else if (p.kind === 'hil-device') device(it.product);
    else if (p.kind === 'hil-compatible') product('HIL Compatible® devices', it.product);
    else if (p.kind === 'hil-connect') product('Interface', it.product);
    else product(p.kind === 'accessory' ? 'Cables and accessories' : 'Rack and extras', it.product);
  }
  // desk mode: boards, controllers and cables on the desk (the desk's HIL devices are listed above)
  for (const x of mode.extra ?? []) {
    if (!x.id) add(x.group, `u:${x.name}`, { part: '', name: x.name, note: x.note, ...(x.own ? { own: true } : {}) }, x.qty ?? 1);   // a plain line, not a catalogue product
    else if (['third-party', 'controller'].includes(lib.product(x.id)?.kind)) add(x.group, x.id, { part: '', name: lib.product(x.id).name, note: 'third-party, bought separately' }, x.qty ?? 1);
    else product(x.group, x.id, x.qty ?? 1);
  }
  for (const c of cablePlan?.items ?? []) {
    const custom = c.product === 'hil-io-cable-set';
    add('Cables and accessories', `${c.product}@${c.lengthM}`, { part: sku(c.product), name: c.name,
      note: custom ? `${c.lengthM.toFixed(1)} m, longer than the standard sets` : undefined }, c.qty);
  }
  // the visitor's own network switch: said here, so nobody finds out too late that there is none in the box
  const net = cablePlan?.network;
  // also for one HIL device alone: it needs no switch, but its cables are not in the box either. With a switch in the rack the line would be wrong
  if (net && !net.switches && net.needed) add('Cables and accessories', 'own-switch', { part: '', ...OWN_SWITCH });
  // switch port rule: note it on the switch line(s)
  if (net?.overflow?.length) {
    for (const l of groups.get('Rack and extras').values()) {
      if (lib.units.third_party[l.key]?.network_ports) l.note = `${net.needed} ports needed, ${net.available} available: add another switch`;
    }
  }
  // "Needs this too": the line says what is not here yet, so the people who answer the request see it as well
  const lines = [...groups.values()].flatMap(g => [...g.entries()]), want = new Map();
  for (const m of missing(lib, [...cfg.items.map(productOf), ...(mode.extra ?? []).map(x => x.id).filter(Boolean)])) want.set(m.id, [...want.get(m.id) ?? [], lib.product(m.needs)?.name ?? m.needs]);
  for (const [id, names] of want) for (const [key, l] of lines) if (key === id || key === `sys:${id}`) l.note = [l.note, `also needs ${names.join(', ')}: not in this setup`].filter(Boolean).join('; ');
  const rack = cfg.rack ? rackProduct(lib, cfg.rack) : null;
  if (rack) add('Rack and extras', `rack:${rack.id ?? rack.name}`, { part: sku(rack.id), name: rack.name });

  // software that comes with every HIL system
  if (devices) {
    const S = academic?.included_software;
    for (const s of S?.both ?? []) included(`sw:${s.name}`, s.name);
    if (mode.academic) for (const s of S?.academic ?? []) included(`sw:${s.name}`, s.name);
  }

  const out = [];
  for (const [name, m] of groups) if (m.size) out.push({ name, lines: [...m.values()] });
  return { groups: out, academic: !!mode.academic, note: SHOW_SOFTWARE ? null : SOFTWARE_NOTE };
}
