// Local preview of the production setup, no dependencies:
//   http://localhost:8080  -> wp-mock/  (stands in for www.typhoon-hil.com, the WordPress site)
//   http://localhost:8765  -> app/      (stands in for configurator.typhoon-hil.com on Vercel)
// Requests to /api/* on the app run the same handler files Vercel runs (app/api/**.js).
// Run: node scripts/dev.mjs
import './env.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './env.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary' };

function serveStatic(dir, req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dir, p);
  if (!file.startsWith(dir + path.sep) || path.basename(file).startsWith('.') || p === '/package.json') { res.writeHead(404).end('Not found'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

async function serveApi(dir, req, res) {
  const name = new URL(req.url, 'http://x').pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const file = path.join(dir, 'api', `${name}.js`);
  if (!/^[a-z0-9/-]+$/i.test(name) || name.split('/').some(s => s.startsWith('_')) || !fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"No such route."}');
    return;
  }
  const mod = await import(pathToFileURL(file).href);
  await mod.default(req, res);
}

function site(dir, port, label, withApi) {
  http.createServer((req, res) => {
    const isApi = req.url.startsWith('/api/');
    if (isApi && withApi) serveApi(dir, req, res).catch((e) => { console.error(e); res.writeHead(500).end(); });
    else if (isApi) res.writeHead(404).end('Not found');
    else serveStatic(dir, req, res);
  }).listen(port, () => console.log(`${label.padEnd(34)} http://localhost:${port}`));
}

site(path.join(ROOT, 'wp-mock'), 8080, 'Typhoon HIL website (mock)', false);
site(path.join(ROOT, 'app'), 8765, 'Configurator app ("subdomain")', true);
