// Packs app/ into dist/, the copy that is uploaded. Run: node scripts/pack.mjs
//
// Why: working from app/ the page asks for about 130 files, one wave after another. The packed copy asks for a handful, at once.
//   - the code and the 3D library become a few files (esbuild)
//   - every small data file travels inside the code (src/pack.js is swapped for a filled-in one)
//   - the shapes inside a model are stored in a tighter form (meshopt), about half the size; the app unfolds them in a blink
//   - a model is one gzip-squeezed GLB file; the page starts fetching the first scene's models before the code has arrived
//   - pictures are re-saved as WebP: the ones inside models without any loss, photos (the monitor screens) a little smaller
//   - fonts, pictures, models and code get a fingerprint of their content in their name and live in dist/a/.
//     A changed file gets a new name, so browsers and Cloudflare may keep everything in a/ for a year (server/.htaccess).
//     File types are chosen from the list Cloudflare keeps without a special rule (js, css, bin, jpg, png, webp, svg, woff2, ttf).
// app/ stays the working copy: plain files, no pack needed for the local preview.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { ROOT } from './env.mjs';
import { render, fresh } from './render.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tool = createRequire(path.join(HERE, 'package.json'));
const esbuild = tool('esbuild'), sharp = tool('sharp');
const { MeshoptEncoder } = await import(pathToFileURL(path.join(HERE, 'node_modules', 'meshoptimizer', 'index.js')).href);
const APP = path.join(ROOT, 'app'), DIST = path.join(ROOT, 'dist'), A = 'a';
const QUIET = process.argv.includes('--quiet');
const say = (...a) => { if (!QUIET) console.log(...a); };

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (file) => path.relative(APP, file).split(path.sep).join('/');
const print = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

/** Write a file into dist/a/ under a name that carries the fingerprint of its content. -> its address from the page. */
function keep(name, ext, buf) {
  const file = `${name.replace(/[^A-Za-z0-9_-]+/g, '-')}.${print(buf)}.${ext}`;
  fs.writeFileSync(path.join(DIST, A, file), buf);
  return `${A}/${file}`;
}

/** A picture as WebP. PNG (drawings, print, see-through art): exactly the same pixels. JPG (photos): at most 1280 wide, good quality. */
async function webp(buf, isPhoto) {
  const out = isPhoto ? await sharp(buf).resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 80, effort: 6 }).toBuffer()
    : await sharp(buf).webp({ lossless: true, effort: 6 }).toBuffer();
  return out.length < buf.length ? out : null;   // null: no gain, keep the original
}

const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, PARTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
/**
 * The shapes of a model in the tighter meshopt form (EXT_meshopt_compression, a standard glTF extension). Nothing is lost:
 * corners and triangles only change their order. -> Map: number of the buffer view -> { data, count, stride, mode }.
 * Only pieces that share no data with another piece are done; the others stay as they are.
 */
function meshopt(doc, views) {
  const uses = new Map(), out = new Map(), one = (list) => list.every((a) => uses.get(a) === 1 && uses.get('v' + doc.accessors[a].bufferView) === 1);
  const prims = doc.meshes.flatMap((m) => m.primitives), all = (p) => [...Object.values(p.attributes), ...(p.indices != null ? [p.indices] : [])];
  const count = (k) => uses.set(k, (uses.get(k) ?? 0) + 1);
  for (const p of prims) all(p).forEach(count);
  doc.accessors.forEach((a) => count('v' + a.bufferView));
  for (const p of prims) {
    if (p.indices == null || (p.mode ?? 4) !== 4 || p.targets || !one(all(p)) || all(p).some((a) => doc.accessors[a].sparse)) continue;
    const I = doc.accessors[p.indices], wide = I.componentType === 5125, src = views[I.bufferView], from = I.byteOffset ?? 0;
    if (I.count % 3 || I.componentType === 5121) continue;
    const idx = Uint32Array.from({ length: I.count }, (_, i) => (wide ? src.readUInt32LE(from + i * 4) : src.readUInt16LE(from + i * 2)));
    const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, true);
    for (const a of Object.values(p.attributes)) {
      const A = doc.accessors[a], v = doc.bufferViews[A.bufferView], tight = BYTES[A.componentType] * PARTS[A.type], step = v.byteStride ?? tight, stride = Math.ceil(tight / 4) * 4;
      const data = Buffer.alloc(unique * stride), at = A.byteOffset ?? 0;
      for (let i = 0; i < A.count; i++) if (remap[i] !== 0xffffffff) views[A.bufferView].copy(data, remap[i] * stride, at + i * step, at + i * step + tight);
      A.count = unique; delete A.byteOffset;
      out.set(A.bufferView, { data: Buffer.from(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(data), unique, stride, 'ATTRIBUTES')), count: unique, stride, mode: 'ATTRIBUTES' });
    }
    const list = wide ? idx : Uint16Array.from(idx), stride = wide ? 4 : 2;
    delete I.byteOffset;
    out.set(I.bufferView, { data: Buffer.from(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(list.buffer), I.count, stride, 'TRIANGLES')), count: I.count, stride, mode: 'TRIANGLES' });
  }
  return out;
}

/**
 * The pictures inside a GLB model (PNG) re-saved as WebP without loss, about half the size. The 3D loader reads them through
 * the standard EXT_texture_webp extension. The shapes go into the meshopt form. The model's binary part is laid out again after that.
 */
async function slimGlb(glb) {
  const jsonLen = glb.readUInt32LE(12), doc = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
  const bin = glb.subarray(20 + jsonLen + 8);
  if (doc.buffers?.length !== 1) return glb;
  const views = doc.bufferViews.map((v) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
  let changed = false;
  for (const [i, img] of (doc.images ?? []).entries()) {
    if (img.bufferView == null || img.mimeType !== 'image/png') continue;
    const small = await webp(views[img.bufferView], false);
    if (!small) continue;
    views[img.bufferView] = small;
    img.mimeType = 'image/webp';
    for (const t of doc.textures ?? []) if (t.source === i) { delete t.source; t.extensions = { ...t.extensions, EXT_texture_webp: { source: i } }; }
    changed = true;
  }
  const needs = (name) => { for (const k of ['extensionsUsed', 'extensionsRequired']) doc[k] = [...new Set([...(doc[k] ?? []), name])]; };
  if (changed) needs('EXT_texture_webp');
  const packed = meshopt(doc, views);
  if (packed.size) needs('EXT_meshopt_compression');
  let loose = 0;                     // the unfolded data's place in the made-up second buffer
  const parts = [];
  let at = 0;
  doc.bufferViews.forEach((v, i) => {
    const pad = (4 - (at % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); at += pad; }
    const m = packed.get(i), data = m?.data ?? views[i];
    if (m) {
      const byteLength = m.count * m.stride;
      v.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: at, byteLength: data.length, byteStride: m.stride, count: m.count, mode: m.mode } };
      v.buffer = 1; v.byteOffset = loose; v.byteLength = byteLength;
      if (m.mode === 'ATTRIBUTES') v.byteStride = m.stride; else delete v.byteStride;
      loose += Math.ceil(byteLength / 4) * 4;
    } else { v.byteOffset = at; v.byteLength = data.length; }
    parts.push(data); at += data.length;
  });
  if (at % 4) { parts.push(Buffer.alloc(4 - (at % 4))); at += 4 - (at % 4); }
  doc.buffers[0].byteLength = at;
  if (packed.size) doc.buffers.push({ byteLength: loose, extensions: { EXT_meshopt_compression: { fallback: true } } });
  let json = Buffer.from(JSON.stringify(doc), 'utf8');
  if (json.length % 4) json = Buffer.concat([json, Buffer.alloc(4 - (json.length % 4), 0x20)]);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + at, 8);
  jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(at, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, json, bh, ...parts]);
}

/** The text between <!-- pack:NAME ... --> and <!-- /pack:NAME --> is replaced. */
function slot(html, name, text) {
  const re = new RegExp(`<!-- pack:${name}\\b[^>]*-->[\\s\\S]*?<!-- /pack:${name} -->\\n?`);
  if (!re.test(html)) throw new Error(`The page has no "pack:${name}" slot.`);
  return html.replace(re, () => text);
}

/**
 * The page without its comments and spacing. The server is far from some visitors, and its first burst carries about 14 KB:
 * a page that fits in it arrives one round trip sooner. Browsers never keep the page, so this counts on every visit.
 */
async function tight(html) {
  const put = async (re, loader) => {
    const found = [...html.matchAll(re)], small = await Promise.all(found.map((m) => esbuild.transform(m[2], { loader, minify: true })));
    let i = 0;
    html = html.replace(re, (_, open) => `${open}${small[i++].code.trim()}`);
  };
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  await put(/(<style>)([\s\S]*?)(?=<\/style>)/g, 'css');
  await put(/(<script>)([\s\S]*?)(?=<\/script>)/g, 'js');
  return html.replace(/\n\s*/g, '\n');
}

export async function pack() {
  const started = Date.now();
  await MeshoptEncoder.ready;
  // 0. The start picture and the product pictures are drawn from the app itself. Draw them again if the app changed.
  if (!fresh()) {
    say('The app changed since its pictures were drawn. Drawing them again…');
    try { await render({ quiet: QUIET }); }
    catch (e) { console.warn(`Pictures not redrawn, the old ones are used: ${e.message ?? e}`); }
  }
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, A), { recursive: true });

  // 1. Data files -> one object inside the code. Pictures -> fingerprinted files.
  const json = {}, urls = {}, models = {};
  for (const file of [...walk(path.join(APP, 'packed')), ...walk(path.join(APP, 'configs'))]) {
    const p = rel(file);
    if (p.startsWith('packed/models/')) continue;
    if (p.endsWith('.json')) { json[p] = JSON.parse(fs.readFileSync(file, 'utf8')); continue; }
    const ext = path.extname(p).slice(1).toLowerCase(), buf = fs.readFileSync(file);
    const small = ['png', 'jpg', 'jpeg'].includes(ext) ? await webp(buf, ext !== 'png') : null;
    urls[p] = keep(path.basename(p, path.extname(p)), small ? 'webp' : ext, small ?? buf);
  }

  // The quote PDF carries the brand's font inside, which needs the ttf form (src/quotepdf.js asks for it).
  for (const f of fs.readdirSync(path.join(APP, 'fonts')).filter((n) => n.endsWith('.ttf'))) urls['fonts/' + f] = keep(path.basename(f, '.ttf'), 'ttf', fs.readFileSync(path.join(APP, 'fonts', f)));

  // 2. Models: the GLB out of its text wrapper, gzip-squeezed. The app unsqueezes it itself (src/adapters/artifact.js),
  //    so the size on the wire does not depend on how the server or Cloudflare is set up.
  let modelBytes = 0;
  for (const m of json['packed/models.index.json'].models) {
    if (m.src) continue;                                   // drawn with another row's model
    const wrapped = JSON.parse(fs.readFileSync(path.join(APP, 'packed', m.file), 'utf8'));
    if (wrapped.format !== 'glb-base64') throw new Error(`${m.id}: unknown model format ${wrapped.format}`);
    const gz = zlib.gzipSync(await slimGlb(Buffer.from(wrapped.data, 'base64')), { level: 9 });
    models[m.id] = keep(m.id, 'bin', gz);
    modelBytes += gz.length;
  }

  // 3. Fonts: the files get fingerprints; their rules go into the page itself (one request fewer, and nothing waits for it).
  let fontCss = fs.readFileSync(path.join(APP, 'fonts', 'fonts.css'), 'utf8').replace(/\/\*[\s\S]*?\*\/\s*/g, '');
  const fontUrl = {}, missing = new Set();
  // git does not carry the brand's font files (see fonts.css): without them the page falls back to Helvetica or Arial
  fontCss = fontCss.replace(/@font-face\{[^}]*url\(([^)]+\.woff2)\)[^}]*\}\s*/g, (rule, f) => (fs.existsSync(path.join(APP, 'fonts', f)) ? rule : (missing.add(f), '')));
  if (missing.size) console.warn(`Not in app/fonts: ${[...missing].join(', ')}. The page will show Helvetica or Arial instead of the brand's font.`);
  fontCss = fontCss.replace(/url\(([^)]+\.woff2)\)/g, (_, f) => `url(${(fontUrl[f] ??= keep(path.basename(f, '.woff2'), 'woff2', fs.readFileSync(path.join(APP, 'fonts', f))))})`).trim();

  // 4. The first scene: which models does the sample rack need? The page starts fetching them at once,
  //    and the app unpacks them while it waits for the server (src/early.js).
  const { layoutRack } = await import(pathToFileURL(path.join(APP, 'src', 'layout.js')).href);
  const index = new Map(json['packed/models.index.json'].models.map((m) => [m.id, m])), products = new Map(json['packed/catalog.json'].products.map((p) => [p.id, p]));
  const hc = json['packed/hilconnect-configurations.json'];
  const lib = {
    units: json['packed/units.json'], hc, entries: index,
    product(id) { const p = products.get(id), e = index.get(id); return p ? { id, name: p.name, kind: p.kind, model: p.model ?? null } : e ? { id, name: e.name, kind: e.kind, model: id } : null; },
    desc(id) { const e = index.get(id); return e?.desc ? json['packed/' + e.desc] : null; },
    hcConfiguration(id) { return hc.configurations.find((c) => c.id === id) ?? null; },
  };
  const sample = json['configs/sample-rack.json'], first = layoutRack(sample, lib);
  const plugs = sample.connections?.length ? ['io-cable-plug'] : [];      // the plug on the IO cables (PLUG in src/main.js)
  const firstModels = [...new Set([first.rack.model, ...first.items.flatMap((i) => i.parts.map((p) => p.model)), ...plugs])].filter((id) => models[id]);

  // 5. Code. src/pack.js is swapped for the filled-in pack. Shared and rarely used parts become their own files.
  const packSource = `export const PACK = JSON.parse(${JSON.stringify(JSON.stringify({ json, urls, models, first: firstModels }))});`;
  const result = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: { main: 'app/src/main.js', admin: 'app/src/adminpage.js' },
    outdir: path.join('dist', A),
    entryNames: '[name].[hash]', chunkNames: 'part.[hash]',
    bundle: true, splitting: true, format: 'esm', target: 'es2022', minify: true, sourcemap: true, legalComments: 'eof',
    nodePaths: [path.join(HERE, 'node_modules')],
    metafile: true, logLevel: 'warning',
    plugins: [{ name: 'hil-pack', setup(b) { b.onLoad({ filter: /[\\/]app[\\/]src[\\/]pack\.js$/ }, () => ({ contents: packSource, loader: 'js' })); } }],
  });
  const outs = result.metafile.outputs;
  const entryOf = (src) => Object.keys(outs).find((o) => outs[o].entryPoint === src);
  /** The files an entry needs right away (not the ones it loads later on demand). */
  const needs = (out, seen = new Set()) => {
    for (const i of outs[out].imports) if (i.kind === 'import-statement' && !i.external && !seen.has(i.path)) { seen.add(i.path); needs(i.path, seen); }
    return [...seen];
  };
  const web = (out) => out.split(path.sep).join('/').replace(/^dist\//, '');
  const main = entryOf('app/src/main.js'), admin = entryOf('app/src/adminpage.js');

  const screens = json['packed/scenery/screens/screens.json'];
  const firstPictures = [['packed/scenery/screens/' + screens.left_monitor, true], ['packed/scenery/screens/' + screens.right_monitor, true]].filter(([p]) => urls[p]);

  // 6. The pages.
  const preloadFonts = ['helvetica-neue-400.woff2', 'helvetica-neue-500.woff2', 'helvetica-neue-700.woff2'].filter((f) => fontUrl[f]);
  // the start picture's two versions: the page picks one by screen shape (see index.html)
  const posters = Object.fromEntries(Object.entries(urls).filter(([p]) => p.startsWith('packed/poster/')).map(([p, u]) => [path.basename(p, path.extname(p)), u]));
  const head = [
    `<style>${fontCss}</style>`,
    `<script>window.hilPosters=${JSON.stringify(posters)}</script>`,
    ...[web(main), ...needs(main).map(web)].map((u) => `<link rel="modulepreload" href="${u}">`),
    ...preloadFonts.map((f) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${fontUrl[f]}">`),
    // models and scenery pictures start at once too, but behind the code, the fonts and the start picture:
    // those are needed first, and on a slow line they would otherwise share the line with a megabyte of models
    ...firstModels.map((id) => `<link rel="preload" as="fetch" crossorigin fetchpriority="low" href="${models[id]}">`),
    ...firstPictures.map(([p, cors]) => `<link rel="preload" as="image"${cors ? ' crossorigin' : ''} fetchpriority="low" href="${urls[p]}">`),
  ].join('\n') + '\n';
  let page = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  page = slot(page, 'fonts', head);
  page = slot(page, 'importmap', '');
  page = slot(page, 'entry', `<script type="module" src="${web(main)}"></script>\n`);
  page = await tight(page);
  fs.writeFileSync(path.join(DIST, 'index.html'), page);

  fs.mkdirSync(path.join(DIST, 'admin'));
  let adminPage = fs.readFileSync(path.join(APP, 'admin', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  adminPage = slot(adminPage, 'fonts', `<style>${fontCss}</style>\n`);
  adminPage = slot(adminPage, 'css', `<link rel="stylesheet" href="${keep('admin', 'css', fs.readFileSync(path.join(APP, 'admin', 'admin.css')))}">\n`);
  adminPage = slot(adminPage, 'importmap', '');
  adminPage = slot(adminPage, 'entry', `${[web(admin), ...needs(admin).map(web)].map((u) => `<link rel="modulepreload" href="${u}">`).join('\n')}\n<script type="module" src="${web(admin)}"></script>\n`);
  fs.writeFileSync(path.join(DIST, 'admin', 'index.html'), adminPage);
  fs.copyFileSync(path.join(APP, 'admin', '.htaccess'), path.join(DIST, 'admin', '.htaccess'));
  // Everything in a/ may be kept for a year: a changed file gets a new name. This rule sits in the folder itself and
  // replaces the "ask every time" rule of server/.htaccess for these files only.
  fs.writeFileSync(path.join(DIST, A, '.htaccess'), '# Made by scripts/pack.mjs. Files here carry a fingerprint of their content in their name, so they never change.\n<IfModule mod_headers.c>\n  Header set Cache-Control "public, max-age=31536000, immutable"\n</IfModule>\n');

  // 7. The catalogue also stays readable as a plain file (the upload checks that it is there).
  fs.mkdirSync(path.join(DIST, 'packed'));
  fs.copyFileSync(path.join(APP, 'packed', 'catalog.json'), path.join(DIST, 'packed', 'catalog.json'));

  // What the first picture costs on the wire (brotli, as Cloudflare sends text; models and pictures as they are).
  const br = (f) => zlib.brotliCompressSync(fs.readFileSync(path.join(DIST, f))).length;
  const size = (f) => fs.statSync(path.join(DIST, f)).size;
  const code = [web(main), ...needs(main).map(web)];
  const report = {
    files: walk(DIST).length,
    firstPicture: {
      requests: 1 + code.length + firstModels.length + firstPictures.length + preloadFonts.length + 2,
      pageKB: Math.round(br('index.html') / 1024), codeKB: Math.round(code.reduce((n, f) => n + br(f), 0) / 1024),
      modelsKB: Math.round(firstModels.reduce((n, id) => n + size(models[id]), 0) / 1024),
      picturesKB: Math.round(firstPictures.reduce((n, [p]) => n + size(urls[p]), 0) / 1024),
    },
    allModelsKB: Math.round(modelBytes / 1024),
  };
  const f = report.firstPicture;
  say(`Packed app/ into dist/ in ${((Date.now() - started) / 1000).toFixed(1)} s: ${report.files} files.`);
  say(`First picture: ${f.requests} requests in one wave after the page. Page ${f.pageKB} KB, code ${f.codeKB} KB, ${firstModels.length} models ${f.modelsKB} KB, pictures ${f.picturesKB} KB.`);
  say(`All ${Object.keys(models).length} models together: ${kb(modelBytes)}.`);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  pack().catch((e) => { console.error(e.message ?? e); process.exit(1); });
}
