// POST a quote request (anyone). Stored in hilcfg_quotes; in production it also goes to HubSpot.
import { route, send, fail, db, viewer } from './_lib.js';

const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

export default route(['POST'], async (req, res) => {
  const b = req.body ?? {};
  const name = clip(b.name, 120), email = clip(b.email, 200);
  if (!name) throw fail(400, 'Please give your name.');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail(400, 'Please give a valid email.');
  const parts = JSON.stringify(b.parts ?? null), config = JSON.stringify(b.config ?? null);
  if (parts.length + config.length > 200_000) throw fail(413, 'This configuration is too large to send.');
  await db('hilcfg_quotes', { method: 'POST', body: {
    name, email, company: clip(b.company, 200), country: clip(b.country, 80), message: clip(b.message, 4000), vertical: clip(b.vertical, 60),
    pricing: b.pricing === 'academic' ? 'academic' : 'commercial', currency: clip(b.currency, 3),
    parts: b.parts ?? null, config: b.config ?? null, viewer_role: viewer(req).role,
  } });
  send(res, 200, { ok: true });
});
