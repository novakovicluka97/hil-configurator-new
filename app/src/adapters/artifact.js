// Shell adapter for the Claude artifact. Everything that differs between the
// three shells (artifact, website, desktop) lives behind this interface; see
// app/README.md "Shell adapter" for the contract the other shells implement.
//
// Artifacts serve only standard web file types, so models arrive as base64
// GLB inside JSON files (written by tools/pack_models.py).
//
// The packed website copy (see ../pack.js) answers from memory instead: data files come out of the code
// itself, and a model is one gzip-squeezed GLB file with a fingerprint in its name.
import { PACK } from '../pack.js';

/** Unsqueeze a gzip answer. Browsers from 2023 on do it themselves; older ones load a small helper. */
export async function gunzip(res) {
  if (typeof DecompressionStream === 'function') return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const { gunzipSync } = await import('fflate');
  return gunzipSync(new Uint8Array(await res.arrayBuffer())).buffer;
}

function decodeBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const STORE_KEY = 'hil-visualizer.configurations';
const COLLECTION = 'hilconnect';          // shared storage: one document per saved configuration

function readStore(collection) {
  try { return JSON.parse(localStorage.getItem(`${STORE_KEY}.${collection}`) || '{}'); } catch { return {}; }
}
function writeStore(collection, all) {
  try { localStorage.setItem(`${STORE_KEY}.${collection}`, JSON.stringify(all)); return true; } catch { return false; }
}

/** Document id for a name: lower case, letters, digits and hyphens. */
export function slug(name) {
  return name.trim().toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'unnamed';
}

let dbPromise = null;
/** The artifact's shared storage, or null (signed out, local server, not granted). */
function sharedDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      try { return window.claude?.use ? await window.claude.use('db') : null; } catch { return null; }
    })();
  }
  return dbPromise;
}

const RACKS = 'racks', DESKS = 'desks';

async function save(collection, name, config) {
  const doc = { ...config, name: name.trim(), savedAt: new Date().toISOString() };
  const db = await sharedDb();
  if (!db) {
    const all = readStore(collection); all[slug(name)] = doc;
    return writeStore(collection, all) ? { ok: true } : { ok: false, reason: "This browser doesn't allow saving." };
  }
  try { await db.collection(collection).doc(slug(name)).set(doc); return { ok: true }; }
  catch (e) { return { ok: false, reason: SAVE_REFUSED[e?.code] ?? `Saving failed (${e?.message ?? e}).` }; }
}

async function load(collection, name) {
  const db = await sharedDb();
  if (!db) return readStore(collection)[slug(name)] ?? null;
  try { const s = await db.collection(collection).doc(slug(name)).get(); return s.exists ? s.data() : null; }
  catch { return null; }
}

async function list(collection) {
  const db = await sharedDb();
  let all;
  if (!db) all = Object.values(readStore(collection));
  else {
    try { all = (await db.collection(collection).limit(200).get()).docs.map(d => d.data()); }
    catch { all = []; }
  }
  return all.filter(c => c && typeof c.name === 'string').sort((a, b) => a.name.localeCompare(b.name));
}

/** Remove a saved entry. -> {ok} or {ok: false, reason} */
async function remove(collection, name) {
  const db = await sharedDb();
  if (!db) {
    const all = readStore(collection); delete all[slug(name)];
    return writeStore(collection, all) ? { ok: true } : { ok: false, reason: "This browser doesn't allow changes." };
  }
  try { await db.collection(collection).doc(slug(name)).delete(); return { ok: true }; }
  catch (e) { return { ok: false, reason: SAVE_REFUSED[e?.code] ?? `Deleting failed (${e?.message ?? e}).` }; }
}

/** Rename a saved entry: saved under the new name, then the old one removed. Refuses a name already in use. */
async function rename(collection, from, to, what) {
  to = to.trim();
  if (!to) return { ok: false, reason: 'Give it a name.' };
  const doc = await load(collection, from);
  if (!doc) return { ok: false, reason: `“${from}” no longer exists.` };
  if (slug(to) !== slug(from) && await load(collection, to)) return { ok: false, reason: `There is already a ${what} called “${to}”.` };
  const { name: _n, savedAt: _s, ...body } = doc;
  const r = await save(collection, to, body);
  if (!r.ok) return r;
  return slug(to) === slug(from) ? { ok: true } : remove(collection, from);
}

const SAVE_REFUSED = {
  not_granted: "You can open saved racks and configurations but not change them. Ask the owner of this page for edit access.",
  quota_exceeded: 'The shared storage is full.',
  resource_exhausted: 'Too many saves at once. Try again in a moment.',
  unavailable: "The shared storage can't be reached right now. Try again in a moment.",
};

export function createArtifactAdapter(base = './') {
  return {
    shell: 'artifact',

    /** JSON data file published next to the page. */
    async loadJSON(path) {
      if (PACK && path in PACK.json) return structuredClone(PACK.json[path]);   // a fresh copy: callers change what they get
      const r = await fetch(base + path);
      if (!r.ok) throw new Error(`Could not load ${path} (HTTP ${r.status}).`);
      return r.json();
    },

    /** GLB bytes of one model; `entry` is its row in packed/models.index.json. */
    async loadModelBytes(entry) {
      const file = PACK?.models[entry.src ?? entry.id];
      if (file) {
        const r = await fetch(base + file);
        if (!r.ok) throw new Error(`Could not load the model ${entry.id} (HTTP ${r.status}).`);
        return gunzip(r);
      }
      const packed = await this.loadJSON('packed/' + entry.file);
      if (packed.format !== 'glb-base64') throw new Error(`${entry.id}: unknown model format ${packed.format}`);
      return decodeBase64(packed.data).buffer;
    },

    /** URL for an image or other asset published next to the page. */
    assetURL(path) { return base + (PACK?.urls[path] ?? path); },

    /** The ready-made racks, the app's own. */
    async readyRacks() { return readyList(); },

    // Saved configurations: the artifact's shared storage (db capability), so
    // everyone with the link sees them. Outside the artifact (local server) or
    // when it isn't available, the viewer's own browser.

    /** 'shared' or 'browser': where saveConfiguration writes. */
    async storageKind() { return (await sharedDb()) ? 'shared' : 'browser'; },

    /** -> {ok: true} or {ok: false, reason}. Same name = same entry (replaced). */
    saveConfiguration(name, config) { return save(COLLECTION, name, config); },
    /** Saved HIL Connect configuration by name, or null. */
    loadConfiguration(name) { return load(COLLECTION, name); },
    /** All saved HIL Connect configurations, sorted by name: [{name, savedAt, slots, ...}]. */
    async listConfigurations() { return (await list(COLLECTION)).filter(c => c.slots); },

    /** Saved racks (whole configurations), same storage, collection `racks`. */
    saveRack(name, config) { return save(RACKS, name, config); },
    loadRack(name) { return load(RACKS, name); },
    deleteRack(name) { return remove(RACKS, name); },
    renameRack(from, to) { return rename(RACKS, from, to, 'saved rack'); },
    /** Saved desk setups, collection `desks`. */
    saveDesk(name, config) { return save(DESKS, name, config); },
    loadDesk(name) { return load(DESKS, name); },
    deleteDesk(name) { return remove(DESKS, name); },
    renameDesk(from, to) { return rename(DESKS, from, to, 'saved desk setup'); },
    async listDesks() { return (await list(DESKS)).filter(c => Array.isArray(c.devices)); },
    deleteConfiguration(name) { return remove(COLLECTION, name); },
    renameConfiguration(from, to) { return rename(COLLECTION, from, to, 'saved HIL Connect'); },
    async listRacks() { return (await list(RACKS)).filter(c => Array.isArray(c.items)); },

    /** Hand text to the user. Artifacts can't download files, so this copies it. */
    async exportText(_filename, text) {
      try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return 'failed'; }
    },
  };
}
