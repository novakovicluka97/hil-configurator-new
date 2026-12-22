<?php
// POST {email, password} -> {token, email, role}. Admins only; the accounts are in the settings file and the Team tab's table.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

// Checked when the email is unknown, so a wrong email takes as long as a wrong password.
const NO_ACCOUNT = 'pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

route(['POST'], function (stdClass $b) {
  $email = strtolower(clip($b->email ?? null, 200) ?? '');
  $password = is_string($b->password ?? null) ? substr($b->password, 0, 1000) : '';
  $hash = admin_hash($email);
  $ok = password_ok($password, $hash ?? NO_ACCOUNT) && $hash !== null;
  if (!$ok) {
    usleep(500_000);   // slows down password guessing
    throw fail(401, 'Wrong email or password.');
  }
  // The Team tab shows the last sign-in. Accounts from the settings file have no row, so this changes nothing for them.
  try { db_run('UPDATE hilcfg_admins SET last_seen = ? WHERE email = ?', [db_time(now_utc()), $email]); } catch (HttpError) {}
  return ['token' => make_token($email, $hash), 'email' => $email, 'role' => 'admin'];
});
