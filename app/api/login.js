// POST {email} -> {token, email, role}. Mockup: password is ignored, only three emails are accepted.
import { route, send, fail, USERS, makeToken } from './_lib.js';

export default route(['POST'], async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const role = USERS[email];
  if (!role) throw fail(401, 'This email has no access. Use your Typhoon HIL account.');
  send(res, 200, { token: makeToken(email, role), email, role });
});
