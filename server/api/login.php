<?php
// POST {email} -> {token, email, role}. Mockup: password is ignored, only three emails are accepted.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['POST'], function (stdClass $b) {
  $email = strtolower(clip($b->email ?? null, 200) ?? '');
  $role = USERS[$email] ?? null;
  if (!$role) throw fail(401, 'This email has no access. Use your Typhoon HIL account.');
  return ['token' => make_token($email, $role), 'email' => $email, 'role' => $role];
});
