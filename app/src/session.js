// Who is using the configurator, and calls to the app's server (/api).
// A visitor who has not signed in is "external": the customer view, no prices.
const KEY = 'hilcfg.session';
export const ROLES = {
  external: { label: 'Customer view', prices: false },
  internal: { label: 'Internal', prices: true },
  admin: { label: 'Admin', prices: true },
};

/**
 * What this site offers, decided by the server before anything is drawn.
 * prices: false means no prices for anyone, staff included (version 1). If the server cannot be asked, stay on the safe side.
 */
export const site = (await fetch('api/site', { headers: { Accept: 'application/json' } })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null)) ?? { prices: false };

function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s?.token && ROLES[s.role]) return s;
  } catch {}
  return null;
}

const saved = read();
export const session = {
  token: saved?.token ?? null,
  email: saved?.email ?? null,
  role: saved?.role ?? 'external',
  get signedIn() { return !!this.token; },
  get seesPrices() { return site.prices === true && ROLES[this.role].prices; },
  get isAdmin() { return this.role === 'admin'; },
};

/** JSON call to the app's server. Throws Error(message) with .status on failure. */
export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let r;
  try { r = await fetch(`api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw Object.assign(new Error("Can't reach the server. Check your connection."), { status: 0 }); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && session.token) { signOut(false); }   // token expired: back to the customer view
  if (!r.ok) throw Object.assign(new Error(data.error ?? `Request failed (${r.status}).`), { status: r.status });
  return data;
}

export async function signIn(email) {
  const s = await api('login', { method: 'POST', body: { email } });
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  location.reload();
}

export function signOut(reload = true) {
  try { localStorage.removeItem(KEY); } catch {}
  if (reload) location.reload();
}

/** Tell the page around us (the Typhoon website) who is signed in. */
export function announce() {
  if (parent === window || !document.referrer) return;
  // only to the page that embeds us (production: www.typhoon-hil.com)
  parent.postMessage({ type: 'hilcfg:session', role: session.role, email: session.email }, new URL(document.referrer).origin);
}
