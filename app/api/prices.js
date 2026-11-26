// GET -> {date, list: {id: {EUR, USD, CHF}}, academic: {id: {EUR, USD, CHF}}}. Internal and admin only.
import { route, send, db, requireRole } from './_lib.js';

export default route(['GET'], async (req, res) => {
  requireRole(req, ['internal', 'admin']);
  const rows = await db('hilcfg_prices?select=product_id,list,academic,updated_at');
  const out = { date: null, list: {}, academic: {} };
  for (const r of rows) {
    out.list[r.product_id] = r.list;
    if (r.academic) out.academic[r.product_id] = r.academic;
    if (!out.date || r.updated_at > out.date) out.date = r.updated_at;
  }
  send(res, 200, out);
});
