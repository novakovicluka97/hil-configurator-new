// Who is using the app, and calls to the app's server (/api).
// Two doors:
//   the configurator page: every visitor is "external". It never signs anyone in and never sends a sign-in pass.
//   the admin page (/admin, marked <html data-door="admin">): admins sign in with email and password.
const KEY = 'hilcfg.session';
const ADMIN_DOOR = document.documentElement.dataset.door === 'admin';
export const ROLES = {
  external: { label: 'Customer view', prices: false },
  internal: { label: 'Internal', prices: true },   // the staff view: comes back with prices in version 2
  admin: { label: 'Admin', prices: true },
};

/**
 * What this site offers, decided by the server before anything is drawn.
 * prices: false means no prices for anyone, staff included (version 1). If the server cannot be asked, stay on the safe side.
 * The configurator page asks before this code has even arrived (window.hilBoot, set in index.html), so nothing waits here.
 */
export const site = (await (window.hilBoot?.site ?? fetch('api/site', { headers: { Accept: 'application/json' } })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null))) ?? { prices: false };

function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s?.token && ROLES[s.role]) return s;
  } catch {}
  return null;
}

// Only the admin page reads a saved sign-in. An admin who opens the configurator page is a visitor like anyone else.
const saved = ADMIN_DOOR ? read() : null;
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
  if (r.status === 401 && session.token) { signOut(); }   // the sign-in ran out: back to the sign-in screen
  // Typhoon's firewall (Cloudflare, "leaked credentials" rule) answers 403 with its own page when a request
  // carries a password that is very common or on a list of leaked passwords. The request never reaches our server.
  if (r.status === 403 && !data.error && typeof body?.password === 'string') {
    throw Object.assign(new Error(path === 'login'
      ? "Typhoon's firewall refused this password: it is very common or on a list of leaked passwords. If you mistyped, try again. If it is your password, ask another admin for a new one."
      : "Typhoon's firewall refused this password: it is very common or on a list of leaked passwords. Pick another one."), { status: 403 });
  }
  if (!r.ok) throw Object.assign(new Error(data.error ?? `Request failed (${r.status}).`), { status: r.status });
  return data;
}

export async function signIn(email, password) {
  const s = await api('login', { method: 'POST', body: { email, password } });
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  location.reload();
}

/** Keep a fresh pass from the server (after an admin changes their own password). */
export function keepToken(token) {
  session.token = token;
  try { localStorage.setItem(KEY, JSON.stringify({ token, email: session.email, role: session.role })); } catch {}
}

export function signOut() {
  try { localStorage.removeItem(KEY); } catch {}
  location.reload();
}
