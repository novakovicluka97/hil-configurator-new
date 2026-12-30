// The ready-made racks: the ones in the dropdown that everybody can open. One of them is the rack the page opens with.
// The app has four of its own, as files in configs/. An admin can change those, hide them, add more, and choose the first one
// (adminracks.js). The server keeps only what differs: [{ id, name, config, visible, start }], where null means "the app's own".
// Pure data, no DOM.

/** The app's own: [file in configs/, name]. The server knows the same ids (api/admin/racks.php). The first one is on the start picture. */
export const READY = [['sample-rack', 'Sample rack'], ['example-microgrid', 'Microgrid'], ['example-e-drive', 'e-Drive'], ['example-bms', 'BMS']];

/** -> [{ id, name, ownName: null for an added one, config: null for the app's own setup, hidden, start }]. Exactly one has `start`, and it is never hidden. */
export function readyList(rows = []) {
  const byId = new Map(rows.map((r) => [r.id, r])), own = new Map(READY);
  const one = (id) => { const r = byId.get(id); return { ...r, id, name: r?.name || own.get(id) || id, ownName: own.get(id) ?? null, config: r?.config ?? null, hidden: r?.visible === false, start: !!r?.start && r.visible !== false }; };
  // An added rack without a setup is one that visitors may not see.
  const all = [...own.keys(), ...rows.filter((r) => !own.has(r.id)).map((r) => r.id)].map(one).filter((r) => r.ownName || r.config);
  const first = all.find((r) => r.start) ?? all[0];
  for (const r of all) r.start = r === first;
  first.hidden = false;
  return all;
}

/** The setup of one of them, as a fresh copy. */
export const rackSetup = async (adapter, r) => structuredClone(r.config ?? await adapter.loadJSON(`configs/${r.id}.json`));
/** Is this the rack on the start picture, unchanged? */
export const isFirst = (r) => r.id === READY[0][0] && !r.config;
