// Uploads the configurator to Typhoon's test server and checks that it answers.
//   /public      <- app/ (the page, src/, packed/, configs/) and server/.htaccess
//   /public/api  <- server/api/ plus a settings file made from .env
// Run: node scripts/deploy-typhoon.mjs
// It adds and replaces files. It never deletes anything on the server.
import './env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './env.mjs';

const HOST = 'typhoon-cfg';                                   // SSH alias in ~/.ssh/config
const SITE = 'https://configurator-test.typhoon-hil.com/';
const WEB_ROOT = '/public';

const need = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`.env is missing ${k}.`); process.exit(1); }
  return v;
};
/** The settings the PHP routes read. Prices stay off unless .env says HILCFG_PRICES=on. */
const settings = {
  HILCFG_SESSION_SECRET: need('HILCFG_TYPHOON_SESSION_SECRET'),
  HILCFG_DB_HOST: process.env.HILCFG_DB_HOST || 'localhost',
  HILCFG_DB_NAME: need('HILCFG_DB_NAME'),
  HILCFG_DB_USER: need('HILCFG_DB_USER'),
  HILCFG_DB_PASSWORD: need('HILCFG_DB_PASSWORD'),
  HILCFG_PRICES: process.env.HILCFG_PRICES === 'on' ? 'on' : 'off',
};

function run(cmd, args, { cwd, input } = {}) {
  return new Promise((ok, bad) => {
    const p = spawn(cmd, args, { cwd, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', bad);
    p.on('close', (code) => (code === 0 ? ok(out) : bad(new Error(`${cmd} ended with code ${code}`))));
    if (input) input.pipe(p.stdin);
  });
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'hilcfg-deploy-'));
try {
  // 1. The app. Its server part comes from server/api/ in the next step.
  const app = path.join(ROOT, 'app');
  const skip = new Set(['api', 'package.json']);
  for (const name of fs.readdirSync(app)) {
    if (skip.has(name) || name.startsWith('.')) continue;
    fs.cpSync(path.join(app, name), path.join(stage, name), { recursive: true });
  }
  // 2. The PHP server side and the site-wide Apache rules.
  fs.cpSync(path.join(ROOT, 'server', 'api'), path.join(stage, 'api'), { recursive: true, filter: (src) => path.basename(src) !== '_config.php' });
  fs.copyFileSync(path.join(ROOT, 'server', '.htaccess'), path.join(stage, '.htaccess'));
  // 3. The settings file. It exists only in the temp folder and on the server.
  const php = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  fs.writeFileSync(path.join(stage, 'api', '_config.php'),
    `<?php\n// Made by scripts/deploy-typhoon.mjs from .env. Do not edit here.\nreturn [\n${Object.entries(settings).map(([k, v]) => `  ${php(k)} => ${php(v)},`).join('\n')}\n];\n`);

  // 4. Pack the named items (never the folder itself, so /public keeps its own rights), send, unpack.
  //    Unpacking with -m stamps every file with the upload time. Browsers ask "changed since my copy?",
  //    and a file that kept an older date than the one it replaces would wrongly answer "no".
  const items = fs.readdirSync(stage);
  const count = fs.readdirSync(stage, { recursive: true }).length;
  console.log(`Uploading ${count} files and folders to ${HOST}:${WEB_ROOT} …`);
  const tar = spawn('tar', ['-cf', '-', ...items], { cwd: stage, stdio: ['ignore', 'pipe', 'inherit'] });
  const tarDone = new Promise((ok, bad) => { tar.on('error', bad); tar.on('close', (c) => (c === 0 ? ok() : bad(new Error(`tar ended with code ${c}`)))); });
  const targets = items.map((n) => `${WEB_ROOT}/${n}`).join(' ');
  await Promise.all([tarDone, run('ssh', ['-C', '-o', 'BatchMode=yes', HOST,
    `tar -xmf - -C ${WEB_ROOT} && chmod -R u=rwX,go=rX ${targets} && echo unpacked`], { input: tar.stdout })]);
  console.log('Upload done.');
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

// 5. Does the site answer as it should?
const checks = [
  ['', 200, 'the page'],
  ['src/main.js', 200, 'the app code'],
  ['api/site', 200, 'server part answers'],
  ['api/catalog', 200, 'database reachable'],
  ['api/_config.php', 403, 'settings file is blocked'],
  ['api/_lib.php', 403, 'helper file is blocked'],
];
let bad = 0;
for (const [p, want, what] of checks) {
  let got = 0;
  try { got = (await fetch(SITE + p, { cache: 'no-store', redirect: 'manual' })).status; } catch { /* stays 0 */ }
  if (got !== want) bad++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${what}: ${SITE}${p} -> ${got || 'no answer'}${got === want ? '' : ` (expected ${want})`}`);
}
console.log(bad ? `\n${bad} check(s) failed.` : `\nAll checks passed. Open ${SITE}`);
process.exit(bad ? 1 : 0);
