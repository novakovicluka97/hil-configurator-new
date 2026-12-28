// Packs the configurator, uploads it to Typhoon's test server and checks that it answers.
//   /public      <- dist/ (the packed copy of app/, made here by scripts/pack.mjs) and server/.htaccess
//   /public/api  <- server/api/ plus a settings file made from .env
// Run: node scripts/deploy-typhoon.mjs
// It adds and replaces files. It deletes only: files the app no longer has (OLD below),
// and fingerprinted files in /public/a that no page points to any more and that are a few days old.
import './env.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './env.mjs';
import { pack } from './pack.mjs';

const HOST = 'typhoon-cfg';                                   // SSH alias in ~/.ssh/config
const SITE = 'https://configurator-test.typhoon-hil.com/';
const WEB_ROOT = '/public';
/**
 * What the app no longer has: the loose files the page used before it was packed, and the two routes of the time
 * when prices were planned. They are removed so old code does not stay readable, or callable, on the server.
 */
const OLD = ['src', 'configs', 'admin/admin.css', 'api/prices.php', 'api/site.php'];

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

/**
 * The settings the PHP routes read.
 * Email to the visitor after a quote request (server/api/_mail.php) is on when .env has both
 * HILCFG_RESEND_KEY and HILCFG_MAIL_FROM. Without them requests are stored and no email goes out.
 */
const SECRET = need('HILCFG_TYPHOON_SESSION_SECRET');
const settings = {
  HILCFG_SESSION_SECRET: SECRET,
  HILCFG_ADMINS: adminAccounts(SECRET),
  HILCFG_DB_HOST: process.env.HILCFG_DB_HOST || 'localhost',
  HILCFG_DB_NAME: need('HILCFG_DB_NAME'),
  HILCFG_DB_USER: need('HILCFG_DB_USER'),
  HILCFG_DB_PASSWORD: need('HILCFG_DB_PASSWORD'),
  HILCFG_RESEND_KEY: process.env.HILCFG_RESEND_KEY || '',
  HILCFG_MAIL_FROM: process.env.HILCFG_MAIL_FROM || '',
  HILCFG_MAIL_REPLY_TO: process.env.HILCFG_MAIL_REPLY_TO || '',
  HILCFG_MAIL_COPY_TO: process.env.HILCFG_MAIL_COPY_TO || '',
  HILCFG_SITE_URL: SITE,
};
const MAIL_ON = !!(settings.HILCFG_RESEND_KEY && settings.HILCFG_MAIL_FROM);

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
  // 1. The app, packed. Its server part comes from server/api/ in the next step.
  await pack();
  const dist = path.join(ROOT, 'dist');
  for (const name of fs.readdirSync(dist)) fs.cpSync(path.join(dist, name), path.join(stage, name), { recursive: true });
  // the names of today's fingerprinted files: what the clean-up on the server must leave alone
  fs.writeFileSync(path.join(stage, 'a', '.keep'), fs.readdirSync(path.join(stage, 'a')).join('\n') + '\n');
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
  // After unpacking: remove the old loose files (packed/ keeps only catalog.json), then the
  // fingerprinted files that are not in today's pack and are older than a few days. Pages opened before this upload
  // may still ask for yesterday's files, so those stay for a while.
  // (The server's shell has no find or xargs, so this is plain bash.)
  const cleanup = [
    `rm -rf ${OLD.map((n) => `${WEB_ROOT}/${n}`).join(' ')}`,
    `(cd ${WEB_ROOT}/packed && for f in *; do [ "$f" = catalog.json ] || rm -rf -- "$f"; done)`,
    `(cd ${WEB_ROOT}/a && touch -d '3 days ago' .old && for f in *; do grep -qxF -- "$f" .keep || { [ "$f" -ot .old ] && rm -f -- "$f"; }; done; rm -f .old)`,
  ].join(' ; ');
  await Promise.all([tarDone, run('ssh', ['-C', '-o', 'BatchMode=yes', HOST,
    `tar -xmf - -C ${WEB_ROOT} && chmod -R u=rwX,go=rX ${targets} && { ${cleanup} ; true ; } && echo unpacked`], { input: tar.stdout })]);
  console.log('Upload done.');
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

// 5. Does the site answer as it should?
// The wrong password is random on purpose: Cloudflare answers 403 itself when it sees a well-known weak password
// (such as "wrong"), and the request then never reaches the server.
const login = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com', password: crypto.randomUUID() }) };
const code = /src="(a\/main\.[^"]+\.js)"/.exec(fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8'))?.[1] ?? 'a/missing.js';
const checks = [
  ['', 200, 'the page'],
  [code, 200, 'the app code'],
  ['src/main.js', 404, 'the old loose code is gone'],
  ['packed/catalog.json', 200, 'the catalogue as a plain file'],
  ['admin/', 200, 'the admin page'],
  ['api/login', 401, 'sign-in refuses a wrong password', login],
  ['api/admin/quotes', 401, 'admin data needs sign-in'],
  ['api/admin/team', 401, 'the team list needs sign-in'],
  ['api/catalog', 200, 'server part answers, database reachable'],
  ['api/prices', 404, 'the old price route is gone'],
  ['api/site', 404, 'the old site route is gone'],
  ['api/_config.php', 403, 'settings file is blocked'],
  ['api/_lib.php', 403, 'helper file is blocked'],
  ['api/_mail.php', 403, 'mail helper is blocked'],
  ['api/admin/_notes.json', 403, 'internal product notes are blocked'],
];
let bad = 0;
for (const [p, want, what, opts] of checks) {
  let got = 0;
  try { got = (await fetch(SITE + p, { cache: 'no-store', redirect: 'manual', ...opts })).status; } catch { /* stays 0 */ }
  if (got !== want) bad++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${what}: ${SITE}${p} -> ${got || 'no answer'}${got === want ? '' : ` (expected ${want})`}`);
}
// Fingerprinted files must be kept for a year, the page must be asked for every time.
for (const [p, want, what] of [[code, 'immutable', 'the app code may be kept for a year'], ['', 'no-cache', 'the page is asked for every time']]) {
  let got = '';
  try { got = (await fetch(SITE + p, { cache: 'no-store' })).headers.get('cache-control') ?? ''; } catch { /* stays empty */ }
  const ok = got.includes(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: Cache-Control "${got}"${ok ? '' : ` (expected "${want}")`}`);
}
console.log(MAIL_ON ? `\nEmail after a quote request: on, sent as ${settings.HILCFG_MAIL_FROM}`
  : '\nEmail after a quote request: OFF. .env needs HILCFG_RESEND_KEY and HILCFG_MAIL_FROM.');
console.log(bad ? `\n${bad} check(s) failed.` : `\nAll checks passed. Open ${SITE}`);
process.exit(bad ? 1 : 0);
