<?php
// POST {email, password} -> {token, email, role}. Admins only; the accounts are in the settings file.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

// Checked when the email is unknown, so a wrong email takes as long as a wrong password.
const NO_ACCOUNT = 'pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

route(['POST'], function (stdClass $b) {
  $email = strtolower(clip($b->email ?? null, 200) ?? '');
  $password = is_string($b->password ?? null) ? substr($b->password, 0, 1000) : '';
  $hash = admins()[$email] ?? null;
  $ok = password_ok($password, is_string($hash) ? $hash : NO_ACCOUNT) && is_string($hash);
  if (!$ok) {
    usleep(500_000);   // slows down password guessing
    throw fail(401, 'Wrong email or password.');
  }
  return ['token' => make_token($email), 'email' => $email, 'role' => 'admin'];
});
