// GET -> the latest quote requests. Admin only.
import { route, send, db, requireRole } from '../_lib.js';

export default route(['GET'], async (req, res) => {
  requireRole(req, ['admin']);
  send(res, 200, await db('hilcfg_quotes?select=*&order=created_at.desc&limit=200'));
});
