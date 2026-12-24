// Shell adapter for the website build (configurator.typhoon-hil.com).
// Same contract as the artifact adapter, plus:
//   - catalogue names, descriptions and visibility come with the admin's edits (/api/catalog)
//   - products an admin added join the catalogue: a plain rack box of a given height, or a copy of a
//     HIL compatible that uses its 3D model and its connection rules
//   - prices come from the server, and only for roles that may see them (/api/prices)
//   - saved racks stay in the viewer's browser; files download normally
import { createArtifactAdapter } from './artifact.js';
import { api, session } from '../session.js';

export function createWebAdapter(base = './') {
  const inner = createArtifactAdapter(base);
  let overrides = null;
  // The configurator page has already asked for the catalogue edits (window.hilBoot in index.html); that answer is used once.
  const early = () => { const p = window.hilBoot?.catalog; if (!p) return null; window.hilBoot.catalog = null; return p.then((rows) => rows ?? api('catalog')); };
  const getOverrides = () => (overrides ??= (early() ?? api('catalog')).catch((e) => { console.warn('Catalogue edits not loaded:', e.message); return []; }));
  const originals = { names: new Map(), descriptions: new Map() };

  /** Rows of the products an admin added. Their "look" says how they are drawn. */
  const added = async () => (await getOverrides()).filter(r => r.look && (r.look.box || r.look.base));

  async function loadJSON(path) {
    const data = await inner.loadJSON(path);
    if (path === 'packed/catalog.json') {
      for (const p of data.products) originals.names.set(p.id, p.name);
      for (const r of await added()) {
        const base = r.look.base ? data.products.find(p => p.id === r.look.base) : null;
        if (data.products.some(p => p.id === r.id) || (r.look.base && !base?.model)) continue;   // its model left the catalogue: leave it out
        originals.names.set(r.id, r.look.name ?? r.id);
        data.products.push({ id: r.id, name: r.look.name ?? r.id, kind: base ? base.kind : 'third-party', ...(base ? { model: base.model } : {}), added: true });
      }
      const o = new Map((await getOverrides()).map(r => [r.id, r]));
      for (const p of data.products) {
        const r = o.get(p.id);
        if (!r) continue;
        if (r.name) p.name = r.name;
        if (r.visible === false) p.hidden = true;
      }
    } else if (path === 'packed/units.json') {
      for (const r of await added()) {
        if (r.look.box) data.third_party[r.id] = { rack_units: r.look.box.units, colour: r.look.box.colour };
        else if (data.compatibles[r.look.base]) data.compatibles[r.id] = data.compatibles[r.look.base];
      }
    } else if (path === 'packed/details.json') {
      for (const [id, d] of Object.entries(data.products)) originals.descriptions.set(id, d.description ?? '');
      for (const r of await added()) data.products[r.id] = { sku: r.sku ?? null };
      for (const r of await getOverrides()) {
        if (!r.description) continue;
        (data.products[r.id] ??= { sku: null }).description = r.description;
      }
    }
    return data;
  }

  /**
   * The price list in the shape pricing.js reads. Roles without prices get the same shape
   * with no numbers in it, so every line reads "on request" and nothing leaks.
   */
  async function loadPrices() {
    const pub = await inner.loadJSON('packed/pricing-public.json');
    const out = {
      date: pub.date, currencies: pub.currencies, prices: {},
      academic: { items: {}, included_software: pub.academic.included_software },
    };
    for (const [id, it] of Object.entries(pub.academic.items)) out.academic.items[id] = { ...it, price: {} };
    if (!session.seesPrices) return out;
    const p = await api('prices');
    out.prices = p.list;
    for (const [id, price] of Object.entries(p.academic)) if (out.academic.items[id]) out.academic.items[id].price = price;
    if (p.date) out.date = p.date.slice(0, 10);
    return out;
  }

  /** Download a text file. */
  async function saveFile(filename, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'saved';
  }

  return {
    ...inner,
    shell: 'website',
    loadJSON,
    loadModelBytes: (entry) => inner.loadModelBytes.call({ loadJSON: inner.loadJSON }, entry),
    loadPrices,
    saveFile,
    exportText: (filename, text) => saveFile(filename, text),
    originals,
    reloadOverrides() { overrides = null; },
  };
}
