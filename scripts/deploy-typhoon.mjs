// Uploads the configurator to Typhoon's test server and checks that it answers.
//   /public      <- app/ (the page, src/, packed/, configs/) and server/.htaccess
//   /public/api  <- server/api/ plus a settings file made from .env
// Run: node scripts/deploy-typhoon.mjs
// It adds and replaces files. It deletes only the files named in GONE below.
import './env.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './env.mjs';

const HOST = 'typhoon-cfg';                                   // SSH alias in ~/.ssh/config
const SITE = 'https://configurator-test.typhoon-hil.com/';
const WEB_ROOT = '/public';
/** Files that left the project. They are removed from the server so old code does not stay readable there. */
const GONE = ['src/account.js'];

const need = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`.env is missing ${k}.`); process.exit(1); }
  return v;
};

/**
 * The admin accounts, from .env:  HILCFG_ADMINS=email:password, email:password
 * Only a hash of each password goes to the server (PBKDF2, checked by password_ok() in _lib.php).
 * The salt comes from the secret and the email, so the hash stays the same from upload to upload
 * and admins stay signed in. A new password gives a new hash, which signs that admin out.
 */
function adminAccounts(secret) {
  const out = {};
  for (const part of need('HILCFG_ADMINS').split(',')) {
    const [email, password] = part.trim().split(/:(.*)/s).map((x) => (x ?? '').trim());
    if (!/^[^@\s:]+@[^@\s:]+\.[^@\s:]+$/.test(email)) { console.error(`.env HILCFG_ADMINS: "${email}" is not an email.`); process.exit(1); }
    if (password.length < 12) { console.error(`.env HILCFG_ADMINS: the password of ${email} needs 12 characters or more.`); process.exit(1); }
    const rounds = 600000;
    const salt = crypto.createHmac('sha256', secret).update('admin-salt:' + email.toLowerCase()).digest().subarray(0, 16);
    const hash = crypto.pbkdf2Sync(password, salt, rounds, 32, 'sha256');
    out[email.toLowerCase()] = `pbkdf2-sha256$${rounds}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
  }
  return out;
}

/** The settings the PHP routes read. Prices stay off unless .env says HILCFG_PRICES=on. */
const SECRET = need('HILCFG_TYPHOON_SESSION_SECRET');
const settings = {
  HILCFG_SESSION_SECRET: SECRET,
  HILCFG_ADMINS: adminAccounts(SECRET),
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
  const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const php = (v) => (typeof v === 'object' ? `[${Object.entries(v).map(([k, x]) => `${str(k)} => ${php(x)}`).join(', ')}]` : str(v));
  fs.writeFileSync(path.join(stage, 'api', '_config.php'),
    `<?php\n// Made by scripts/deploy-typhoon.mjs from .env. Do not edit here.\nreturn [\n${Object.entries(settings).map(([k, v]) => `  ${str(k)} => ${php(v)},`).join('\n')}\n];\n`);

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
    `tar -xmf - -C ${WEB_ROOT} && chmod -R u=rwX,go=rX ${targets} && rm -f ${GONE.map((n) => `${WEB_ROOT}/${n}`).join(' ')} && echo unpacked`], { input: tar.stdout })]);
  console.log('Upload done.');
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

// 5. Does the site answer as it should?
// The wrong password is random on purpose: Cloudflare answers 403 itself when it sees a well-known weak password
// (such as "wrong"), and the request then never reaches the server.
const login = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com', password: crypto.randomUUID() }) };
const checks = [
  ['', 200, 'the page'],
  ['src/main.js', 200, 'the app code'],
  ['admin/', 200, 'the admin page'],
  ['api/login', 401, 'sign-in refuses a wrong password', login],
  ['api/admin/quotes', 401, 'admin data needs sign-in'],
  ['api/admin/team', 401, 'the team list needs sign-in'],
  ...GONE.map((p) => [p, 404, 'removed file is gone']),
  ['api/site', 200, 'server part answers'],
  ['api/catalog', 200, 'database reachable'],
  ['api/_config.php', 403, 'settings file is blocked'],
  ['api/_lib.php', 403, 'helper file is blocked'],
];
let bad = 0;
for (const [p, want, what, opts] of checks) {
  let got = 0;
  try { got = (await fetch(SITE + p, { cache: 'no-store', redirect: 'manual', ...opts })).status; } catch { /* stays 0 */ }
  if (got !== want) bad++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${what}: ${SITE}${p} -> ${got || 'no answer'}${got === want ? '' : ` (expected ${want})`}`);
}
console.log(bad ? `\n${bad} check(s) failed.` : `\nAll checks passed. Open ${SITE}`);
process.exit(bad ? 1 : 0);
