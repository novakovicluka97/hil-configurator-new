// Admin only.
// GET  -> {products: [{id, name, description, visible, updated_at, updated_by}], prices: [{product_id, list, academic, ...}]}
// POST {id, name?, description?, visible?, list?, academic?} -> saves one product's edits and prices.
import { route, send, fail, db, requireRole } from '../_lib.js';

const CUR = ['EUR', 'USD', 'CHF'];
/** {EUR, USD, CHF} with numbers >= 0; blank currencies are left out ("on request"). null stays null. */
function money(v, what) {
  if (v == null) return null;
  const out = {};
  for (const c of CUR) {
    const x = v[c];
    if (x === '' || x == null) continue;
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0) throw fail(400, `${what} ${c} must be a number of 0 or more.`);
    out[c] = Math.round(n * 100) / 100;
  }
  return Object.keys(out).length ? out : null;
}

export default route(['GET', 'POST'], async (req, res) => {
  const me = requireRole(req, ['admin']);
  if (req.method === 'GET') {
    const [products, prices] = await Promise.all([
      db('hilcfg_products?select=*'),
      db('hilcfg_prices?select=*'),
    ]);
    return send(res, 200, { products, prices });
  }
  const b = req.body ?? {};
  const id = String(b.id ?? '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,120}$/i.test(id)) throw fail(400, 'Unknown product id.');
  const now = new Date().toISOString();
  const text = (v) => (v == null ? null : String(v).trim().slice(0, 4000) || null);
  await db('hilcfg_products?on_conflict=id', { method: 'POST', prefer: 'resolution=merge-duplicates',
    body: { id, name: text(b.name), description: text(b.description), visible: b.visible !== false, updated_at: now, updated_by: me.email } });
  if ('list' in b || 'academic' in b) {
    await db('hilcfg_prices?on_conflict=product_id', { method: 'POST', prefer: 'resolution=merge-duplicates',
      body: { product_id: id, list: money(b.list, 'List price') ?? {}, academic: money(b.academic, 'Academic price'), updated_at: now, updated_by: me.email } });
  }
  send(res, 200, { ok: true, updated_at: now, updated_by: me.email });
});
