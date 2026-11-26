// GET -> [{id, name, description, visible}]: admin edits on top of the catalogue. Public (no prices).
import { route, send, db } from './_lib.js';

export default route(['GET'], async (_req, res) => {
  send(res, 200, await db('hilcfg_products?select=id,name,description,visible'));
});
