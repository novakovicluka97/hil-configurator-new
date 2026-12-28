// Configuration -> layout: where every model goes, in the rack's own frame.
// Pure data, no three.js. Positions are millimetres in the FreeCAD frame of
// the description files: x right (seen from the front), y from the front ear
// plane toward the back, z up from the floor. The assembly converts to glTF.

export const HC_FRONT_TEXT_NODE = 'Panel_front_Label_Front_Model';
const SLOTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/** Model ids whose description files the layout needs (before layoutRack). */
export function descsNeeded(config, lib) {
  const ids = new Set([config.rack, 'HILConnect_chassis']);
  for (const it of config.items) {
    const p = lib.product(it.product);
    if (p?.model) ids.add(p.model);
    const c = it.carries && lib.product(it.carries);
    if (c?.model) ids.add(c.model);
  }
  return [...ids];
}

/** The cards of a HIL Connect in a setup: { A..H: card id }. Its own slots first, then those of the ready-made configuration it names. */
export function cardsOf(it, lib) {
  const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
  return Object.fromEntries(SLOTS.map((s) => [s, it.slots?.[s] ?? conf?.slots?.[s] ?? 'blank-panel']));
}

/**
 * -> { rack: {model, desc, units}, items: [...placed], omitted: [{index, name, reason}] }
 * Each placed item: { index, product, name, unit, units, top, parts: [{model, pos:[x,y,z], hide:[groups]}],
 *                     frontText?: {text, pos}, cards?: {A..H: card id}, configuration? }
 * A HIL Connect item may name a saved configuration (`saved`); main.js resolves it
 * into `slots`, `frontText` and `label` before layout, or sets `savedMissing`.
 */
export function layoutRack(config, lib) {
  // third-party units without a model: one generic box (assembly draws it)
  const generic = (id) => lib.units?.third_party?.[id] ?? null;
  const rackDesc = lib.desc(config.rack);
  if (!rackDesc) throw new Error(`Unknown rack ${config.rack}.`);
  const nU = rackDesc.rack_units, pitch = rackDesc.units.pitch_mm, z1 = rackDesc.units.unit1_lower_z_mm;
  const taken = new Array(nU + 2).fill(null);
  const out = { rack: { model: config.rack, desc: rackDesc, units: nU }, items: [], omitted: [] };

  config.items.forEach((it, index) => {
    const p = lib.product(it.product);
    const desc = p?.model ? lib.desc(p.model) : null;
    const g = p && !desc ? generic(it.product) : null;
    if (g) {
      const item = { index, id: it.id, product: it.product, name: p.name, unit: it.unit, units: g.rack_units, parts: [],
        generic: { units: g.rack_units, colour: lib.units.generic_box.colours[g.colour ?? lib.units.generic_box.default_colour],
          depth: lib.units.generic_box.depth_mm, z0: z1 + (it.unit - 1) * pitch, pitch } };
      item.top = it.unit + item.units - 1;
      if (it.unit < 1 || item.top > nU) { out.omitted.push({ index, name: item.name, reason: `needs U${it.unit}–U${item.top}, the rack has ${nU}U` }); return; }
      for (let u = it.unit; u <= item.top; u++) if (taken[u]) { out.omitted.push({ index, name: item.name, reason: `U${u} is already taken by ${taken[u].name}` }); return; }
      for (let u = it.unit; u <= item.top; u++) taken[u] = item;
      out.items.push(item);
      return;
    }
    if (!p || !desc) {
      out.omitted.push({ index, name: it.product, reason: 'no 3D model yet' });
      return;
    }
    if (it.savedMissing) {
      out.omitted.push({ index, name: `HIL Connect "${it.saved}"`, reason: 'this saved configuration no longer exists' });
      return;
    }
    const z0 = z1 + (it.unit - 1) * pitch;
    const ng = desc.node_groups ?? {};
    const hideInRack = ng.hide_in_rack ?? ng.hide_on_shelf_or_in_rack ?? [];
    const item = { index, id: it.id, product: it.product, name: p.name, unit: it.unit, units: desc.rack_units ?? 1, parts: [] };

    if (p.model === 'HILConnect_chassis') {
      const conf = it.configuration ? lib.hcConfiguration(it.configuration) : null;
      const cards = cardsOf(it, lib);
      item.parts.push({ model: p.model, pos: [0, 0, z0], hide: [...hideInRack, HC_FRONT_TEXT_NODE] });
      const anchors = desc.slots.anchors;
      for (const s of SLOTS) {
        const a = anchors[s];
        item.parts.push({ model: cards[s], pos: [a.x, a.y, z0 + a.z], hide: [] });
      }
      item.cards = cards;
      // `label`: name of a saved or edited configuration; else the ready-made one's name
      if (it.product !== 'hil-connect-chassis') item.name = p.name;
      else item.name = it.label ? `HIL Connect, ${it.label}` : conf ? `HIL Connect, ${conf.name}` : 'HIL Connect';
      item.configuration = it.configuration ?? null;
      item.frontText = {
        text: it.frontText ?? conf?.front_text ?? lib.hc.default_front_text,
        pos: [-175, -0.05, z0 + 244.5],        // left end of the baseline, configurations.json
      };
    } else if (it.carries) {
      const c = lib.product(it.carries);
      const cdesc = c?.model ? lib.desc(c.model) : null;
      if (!cdesc || !desc.anchor) {
        out.omitted.push({ index, name: p.name, reason: `can't carry ${it.carries}` });
        return;
      }
      const a = desc.anchor, foot = cdesc.dimensions_mm.foot_height ?? 0;
      item.units = Math.ceil((a.z + cdesc.dimensions_mm.height_overall) / pitch);
      item.parts.push({ model: p.model, pos: [0, 0, z0], hide: [] });
      // the shelf's anchor rule: the device stands on its feet on the tray
      item.parts.push({ model: c.model, pos: [a.x, a.y, z0 + a.z + foot], hide: [] });
      item.name = `${c.name} on a rack shelf`;
    } else {
      item.parts.push({ model: p.model, pos: [0, 0, z0], hide: hideInRack });
    }

    item.top = it.unit + item.units - 1;
    if (it.unit < 1 || item.top > nU) {
      out.omitted.push({ index, name: item.name, reason: `needs U${it.unit}–U${item.top}, the rack has ${nU}U` });
      return;
    }
    for (let u = it.unit; u <= item.top; u++) {
      if (taken[u]) {
        out.omitted.push({ index, name: item.name, reason: `U${u} is already taken by ${taken[u].name}` });
        return;
      }
    }
    for (let u = it.unit; u <= item.top; u++) taken[u] = item;
    out.items.push(item);
  });
  return out;
}
