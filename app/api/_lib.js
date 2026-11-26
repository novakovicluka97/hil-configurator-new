// Shared helpers for the server functions. Files starting with "_" are not routes on Vercel.
//
// Mockup login: three fixed emails, no password. The server signs a short token with
// HILCFG_SESSION_SECRET; every protected route checks it. In production this is replaced
// by company sign-in (Microsoft / Google) through Supabase Auth.
import crypto from 'node:crypto';

export const USERS = {
  'luka.admin@typhoon-hil.com': 'admin',
  'luka.internal@typhoon-hil.com': 'internal',
  'luka.external@typhoon-hil.com': 'external',
};
export const SEES_PRICES = new Set(['internal', 'admin']);
const TOKEN_HOURS = 12;

const env = (k) => {
  const v = process.env[k];
  if (!v) throw Object.assign(new Error(`Server is missing ${k}.`), { status: 500 });
  return v;
};
const SUPABASE_URL = () => process.env.SUPABASE_URL || env('NEXT_PUBLIC_SUPABASE_URL');

// ---------- responses ----------

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Wrap a handler: allowed methods, JSON body, errors as {error}. */
export function route(methods, fn) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) return send(res, 405, { error: 'Method not allowed.' });
      if (req.method !== 'GET' && req.body === undefined) req.body = await readJSON(req);
      if (typeof req.body === 'string') req.body = req.body ? JSON.parse(req.body) : {};
      await fn(req, res);
    } catch (e) {
      send(res, e.status ?? 500, { error: e.status ? e.message : 'Something went wrong on the server.' });
      if (!e.status) console.error(e);
    }
  };
}

function readJSON(req) {
  return new Promise((ok, bad) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e6) bad(Object.assign(new Error('Request too large.'), { status: 413 })); });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(Object.assign(new Error('Bad JSON.'), { status: 400 })); } });
    req.on('error', bad);
  });
}

export const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- tokens ----------

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', env('HILCFG_SESSION_SECRET')).update(data).digest('base64url');

export function makeToken(email, role) {
  const body = b64(JSON.stringify({ email, role, exp: Date.now() + TOKEN_HOURS * 3600e3 }));
  return `${body}.${sign(body)}`;
}

/** The signed-in viewer, or {role: 'external'} for a visitor without a (valid) token. */
export function viewer(req) {
  const h = req.headers.authorization ?? '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [body, sig] = t.split('.');
  if (!body || !sig) return { role: 'external', email: null };
  const want = sign(body);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return { role: 'external', email: null };
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp < Date.now() || USERS[p.email] !== p.role) return { role: 'external', email: null };
    return { role: p.role, email: p.email };
  } catch { return { role: 'external', email: null }; }
}

export function requireRole(req, roles) {
  const v = viewer(req);
  if (!roles.includes(v.role)) throw fail(v.email ? 403 : 401, v.email ? 'Your role cannot do this.' : 'Please sign in.');
  return v;
}

// ---------- Supabase (REST, service role) ----------

export async function db(path, { method = 'GET', body, prefer } = {}) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${SUPABASE_URL()}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) { console.error('Supabase', r.status, text); throw fail(502, 'The database refused the request.'); }
  return text ? JSON.parse(text) : null;
}
