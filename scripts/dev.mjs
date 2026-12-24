// Local preview, no dependencies:
//   http://localhost:8080  -> wp-mock/  (stands in for www.typhoon-hil.com, the WordPress site)
//   http://localhost:8765  -> app/      (the configurator, straight from this PC)
// This PC cannot run PHP. So requests to /api/* are passed on to the test server, where the PHP
// side runs. Signing in and sending a quote here therefore use the test server's database.
// Run: node scripts/dev.mjs            the app straight from app/ (plain files, nothing packed)
//      node scripts/dev.mjs --packed   packs first, then serves dist/ the way the server does. Use it to check a pack before upload.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.mjs';

const API_HOST = 'https://configurator-test.typhoon-hil.com';
const PACKED = process.argv.includes('--packed');
if (PACKED) await (await import('./pack.mjs')).pack();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8', '.bin': 'application/octet-stream' };

function serveStatic(dir, req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dir, p);
  if (!file.startsWith(dir + path.sep) || path.basename(file).startsWith('.') || p === '/package.json') { res.writeHead(404).end('Not found'); return; }
  fs.readFile(file, (err, buf) => {
    if (err?.code === 'EISDIR') { res.writeHead(301, { Location: p + '/' }).end(); return; }   // /admin -> /admin/, as Apache does
    if (err) { res.writeHead(404).end('Not found'); return; }
    // the packed copy: fingerprinted files in a/ are kept for a year, as server/.htaccess tells browsers
    const keep = PACKED && p.startsWith('/a/');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': keep ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(buf);
  });
}

/** Pass an /api/* request on to the test server and hand its answer back. */
async function passToServer(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = { Accept: 'application/json' };
  for (const h of ['content-type', 'authorization']) if (req.headers[h]) headers[h] = req.headers[h];
  const r = await fetch(API_HOST + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
  res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

function site(dir, port, label, withApi) {
  const server = http.createServer((req, res) => {
    const isApi = req.url.startsWith('/api/');
    if (isApi && withApi) {
      passToServer(req, res).catch((e) => {
        console.error(`Test server not reachable: ${e.message}`);
        res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"error":"The test server did not answer."}');
      });
    } else if (isApi) res.writeHead(404).end('Not found');
    else serveStatic(dir, req, res);
  });
  server.keepAliveTimeout = 120000;   // the tests reuse a connection after a long pause; the default 5 s would drop it under them
  server.listen(port, () => console.log(`${label.padEnd(34)} http://localhost:${port}`));
}

site(path.join(ROOT, 'wp-mock'), 8080, 'Typhoon HIL website (mock)', false);
site(path.join(ROOT, PACKED ? 'dist' : 'app'), 8765, PACKED ? 'Configurator app (packed copy)' : 'Configurator app', true);
console.log(`Server part (/api)                 ${API_HOST}`);
