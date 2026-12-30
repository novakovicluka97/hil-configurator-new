// Shell adapter for the website build (configurator.typhoon-hil.com).
// Same contract as the artifact adapter, plus:
//   - the admin's edits (/api/catalog) are laid over the catalogue: name, part number, type, 3D model, visibility, rules
//   - products an admin added join the catalogue, and 3D models an admin uploaded join the model index
//   - saved racks stay in the viewer's browser; files download normally
//
// What a product carries after that, next to id, name, kind and model:
//   catalogName  its own name, before any edit
//   device       the name the HIL rules know it by ("HIL606"), or null. Rules never look at the name on screen.
//   added        made by an admin
//   box          { units, colour }: drawn as a plain rack box
//   specs        the admin's own rules and sizes, only what differs: { hils, controllers, rows, chain, io, channels, code, needs, never, units, rack, sides } (fits.js, channels.js, hccode.js, rackmodel.js, racks.js)
// The catalogue also carries `pairs`: [['id|id', true or false]], two HIL devices whose rule an admin changed.
import { createArtifactAdapter, gunzip } from './artifact.js';
import { api } from '../session.js';
import { pairKey } from '../fits.js';
import { readyList } from '../readyracks.js';
import { KIND_OF, uploadedDesc } from '../partfit.js';

/** The kind of an uploaded 3D model that stands in a rack, in the model index. An uploaded card, board or controller has the kind of its sort, like the app's own models. */
export const UPLOADED = 'uploaded';
/**
 * The model index row of an uploaded model, from what the server says about it: { id, version, info }, and the name for an admin. `device`: the HIL device it works like.
 * `uploaded` tells every uploaded model from the app's own.
 */
export const uploadedRow = ({ id, name = 'Uploaded 3D model', version, info }) => ({ id, kind: KIND_OF[info.sort] ?? UPLOADED, uploaded: true, name, desc: `uploaded/${id}`, url: `api/models/${id}.${version}.bin`, picture: `api/models/${id}.${version}.webp`,
  size_mm: info.size, triangles: info.triangles, device: info.device ?? null, info });

/** The `model` column of an edit: a model id, 'none', or 'box:<height in units>:<colour>'. Empty: the catalogue's own. */
export function readModel(text) {
  const box = /^box:(\d{1,2}):([a-z]+)$/.exec(text ?? '');
  return box ? { box: { units: Number(box[1]), colour: box[2] } } : !text || text === 'none' ? {} : { model: text };
}
export const boxText = (b) => `box:${b.units}:${b.colour}`;
/** What an edit row says about the model. Rows from before the model column kept it in `look`. */
const rowModel = (r, baseModel) => r.model ?? (r.look?.box ? boxText(r.look.box) : r.look?.base ? baseModel : null);

/** Lay the edits over the catalogue rows. `known`: ids of the 3D models the app has. `uploaded`: rows of the uploaded ones. -> the rows, changed in place */
export function applyEdits(products, edits, known, uploaded = []) {
  const byId = new Map(products.map(p => [p.id, p])), ownModel = new Map(products.map(p => [p.id, p.model])), owner = new Map();
  for (const p of products) {
    p.catalogName = p.name;
    p.device = p.kind === 'hil-device' ? p.name : null;
    if (p.model && !owner.has(p.model)) owner.set(p.model, { id: p.id, kind: p.kind, device: p.device });
  }
  for (const r of edits) {
    let p = byId.get(r.id);
    if (!p) {
      if (!r.look) continue;                                       // an edit of something that left the catalogue
      const base = r.look.base ? byId.get(r.look.base) : null;
      p = { id: r.id, name: r.look.name ?? r.id, kind: base?.kind ?? 'third-party', added: true, device: null };
      p.catalogName = p.name;
      products.push(p);
    }
    if (r.name) p.name = r.name;
    if (r.visible != null) p.hidden = !r.visible;                  // a catalogue product can be hidden from the start (`hidden`); an admin's tick goes before that
    if (r.specs) p.specs = r.specs;
    if (r.id === 'hil-connect-chassis' || p.system) continue;      // both are built around the HIL Connect's one model and its slots
    if (r.kind) p.kind = r.kind;
    const text = rowModel(r, ownModel.get(r.look?.base));
    const m = readModel(text);
    if (text && (!m.model || known.has(m.model))) {
      const before = p.model;
      delete p.model;
      if (m.box) p.box = m.box; else if (m.model) p.model = m.model; else p.noModel = true;
      const o = owner.get(p.model);
      if (o && o.id !== p.id && p.model !== before) p.like = o;     // the product this model belongs to
    }
    if (p.kind !== 'hil-device') p.device = null;
    else p.device ??= p.like?.device ?? uploaded.find((m) => m.id === p.model)?.device ?? null;
  }
  return products;
}

export function createWebAdapter(base = './') {
  const inner = createArtifactAdapter(base);
  let overrides = null, catalog = null;
  // The configurator page has already asked for the catalogue edits (window.hilBoot in index.html); that answer is used once.
  const early = () => { const p = window.hilBoot?.catalog; if (!p) return null; window.hilBoot.catalog = null; return p.then((rows) => rows ?? api('catalog')); };
  /** -> { products: [edit rows], pairs: [{ a, b, allowed }], racks: [see readyracks.js] } */
  const getEdits = () => (overrides ??= (early() ?? api('catalog')).catch((e) => { console.warn('Catalogue edits not loaded:', e.message); return []; })
    .then((r) => (Array.isArray(r) ? { products: r, pairs: [] } : r)));
  const getOverrides = async () => (await getEdits()).products;
  /** The uploaded 3D models: id -> model index row. */
  const uploaded = new Map(), pictures = new Map();       // pictures: id of a product (or its card id) with an uploaded model -> address of its small picture
  const getUploaded = async () => { for (const m of (await getEdits()).models ?? []) uploaded.set(m.id, uploadedRow(m)); return [...uploaded.values()]; };
  /** The catalogue as it was before any edit, for the admin page: product id -> { name, kind, model }, and its texts. */
  const originals = { products: new Map(), details: new Map() };

  const getCatalog = () => (catalog ??= (async () => {
    const [data, index, edits] = await Promise.all([inner.loadJSON('packed/catalog.json'), loadJSON('packed/models.index.json'), getOverrides()]);
    for (const p of data.products) originals.products.set(p.id, { name: p.name, kind: p.kind, model: p.model ?? null });
    applyEdits(data.products, edits, new Set(index.models.map(m => m.id)), [...uploaded.values()]);
    pictures.clear();
    for (const p of data.products) if (uploaded.has(p.model)) for (const id of [p.id, p.card_id]) if (id) pictures.set(id, uploaded.get(p.model).picture);
    data.pairs = (await getEdits()).pairs.map((x) => [pairKey(x.a, x.b), x.allowed]);
    return data;
  })());

  async function loadJSON(path) {
    if (path === 'packed/catalog.json') return structuredClone(await getCatalog());
    if (path.startsWith('packed/uploaded/')) { const m = uploaded.get(path.slice(16)); return uploadedDesc(m.name, m.info); }
    const data = await inner.loadJSON(path);
    if (path === 'packed/models.index.json') data.models.push(...structuredClone(await getUploaded()));
    else if (path === 'packed/units.json') {
      for (const p of (await getCatalog()).products) {
        if (p.box) data.third_party[p.id] = { ...data.third_party[p.id], rack_units: p.box.units, colour: p.box.colour };
        else if (p.noModel) delete data.third_party[p.id];
        else if (p.like) {
          // with the model of another product come the facts that belong to that model: how it connects, its network sockets
          const c = data.compatibles[p.like.id], t = data.third_party[p.like.id];
          if (c && !data.compatibles[p.id] && p.kind === p.like.kind) data.compatibles[p.id] = c;
          if (t) data.third_party[p.id] = t;
        }
      }
    } else if (path === 'packed/details.json') {
      for (const [id, d] of Object.entries(data.products)) originals.details.set(id, { sku: d.sku ?? '' });
      for (const r of await getOverrides()) {
        const d = data.products[r.id] ??= { sku: null };
        if (r.sku) d.sku = r.sku;
      }
    }
    return data;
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
    async loadModelBytes(entry) {
      if (!entry.url) return inner.loadModelBytes.call({ loadJSON: inner.loadJSON }, entry);
      const r = await fetch(base + entry.url);
      if (!r.ok) throw new Error(`Could not load the model ${entry.name} (HTTP ${r.status}).`);
      return gunzip(r);
    },
    /** The small picture of an uploaded model, by its id or by the id of a product that uses it. Else null. */
    pictureOf(id) { const p = uploaded.get(id)?.picture ?? pictures.get(id); return p ? base + p : null; },
    /** For the admin page: a model was uploaded or changed (`m`: the server's words about it), or is gone (`m`: its id). */
    keepUploaded(m) { if (typeof m === 'string') uploaded.delete(m); else uploaded.set(m.id, uploadedRow(m)); this.reloadOverrides(); return uploaded.get(m.id) ?? null; },
    saveFile,
    exportText: (filename, text) => saveFile(filename, text),
    originals,
    /** The ready-made racks, with what an admin changed. */
    readyRacks: async () => readyList((await getEdits()).racks),
    reloadOverrides() { overrides = null; catalog = null; },
  };
}
