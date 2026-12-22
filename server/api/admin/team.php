<?php
// Admin only. The people who may sign in to the admin panel.
// GET  -> {me, people: [{email, source, added_by, added_at, last_seen}]}
//         source "setup": an account from the settings file (made at upload, changed only there).
//         source "panel": an account added here (table hilcfg_admins).
// POST {action: "add", email, password}        -> a new admin
// POST {action: "password", email?, password}  -> a new password for a panel account (default: your own).
//                                                 Changing your own answers with a fresh {token}.
// POST {action: "remove", email}               -> removes a panel account. Never your own.
// Passwords are stored only as a hash. In production company sign-in (SSO) replaces them.
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

const PASSWORD_MIN = 12;
const TEAM_DOMAIN = 'typhoon-hil.com';

function team_password(mixed $v): string {
  if (!is_string($v) || mb_strlen($v) < PASSWORD_MIN) throw fail(400, 'The password needs ' . PASSWORD_MIN . ' characters or more.');
  if (strlen($v) > 1000) throw fail(400, 'The password is too long.');
  return $v;
}

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);
  $setup = admins();

  if ($method === 'GET') {
    $people = [];
    foreach (array_keys($setup) as $e) {
      $people[] = ['email' => (string) $e, 'source' => 'setup', 'added_by' => null, 'added_at' => null, 'last_seen' => null];
    }
    foreach (db_run('SELECT email, added_by, added_at, last_seen FROM hilcfg_admins ORDER BY added_at, email')->fetchAll() as $r) {
      if (isset($setup[$r['email']])) continue;   // the settings file wins
      $people[] = ['email' => $r['email'], 'source' => 'panel', 'added_by' => $r['added_by'],
        'added_at' => iso_time($r['added_at']), 'last_seen' => iso_time($r['last_seen'])];
    }
    return ['me' => $me['email'], 'people' => $people];
  }

  $action = $b->action ?? null;
  $email = strtolower(clip($b->email ?? null, 200) ?? '');
  $inPanel = fn (string $e): bool => (bool) db_run('SELECT 1 FROM hilcfg_admins WHERE email = ?', [$e])->fetch();

  if ($action === 'add') {
    if (!preg_match('/^[a-z0-9._%+-]+@' . preg_quote(TEAM_DOMAIN, '/') . '$/D', $email)) throw fail(400, 'Use a company address ending in @' . TEAM_DOMAIN . '.');
    $password = team_password($b->password ?? null);
    if (isset($setup[$email]) || $inPanel($email)) throw fail(409, "$email is already an admin.");
    $now = now_utc();
    db_run('INSERT INTO hilcfg_admins (email, pass_hash, added_by, added_at) VALUES (?, ?, ?, ?)', [$email, password_hash_new($password), $me['email'], db_time($now)]);
    return ['ok' => true, 'person' => ['email' => $email, 'source' => 'panel', 'added_by' => $me['email'], 'added_at' => iso_time($now), 'last_seen' => null]];
  }

  if ($action === 'password') {
    if ($email === '') $email = $me['email'];
    $password = team_password($b->password ?? null);
    if (isset($setup[$email])) throw fail(400, 'This account was set up with the site. Its password is changed by the site owner.');
    if (!$inPanel($email)) throw fail(404, 'No such admin.');
    $hash = password_hash_new($password);
    db_run('UPDATE hilcfg_admins SET pass_hash = ? WHERE email = ?', [$hash, $email]);
    // A new password ends that person's sign-in everywhere. You stay signed in with a fresh token.
    return $email === $me['email'] ? ['ok' => true, 'token' => make_token($email, $hash)] : ['ok' => true];
  }

  if ($action === 'remove') {
    if ($email === $me['email']) throw fail(400, 'You cannot remove yourself.');
    if (isset($setup[$email])) throw fail(400, 'This account was set up with the site. It is removed by the site owner.');
    if (!db_run('DELETE FROM hilcfg_admins WHERE email = ?', [$email])->rowCount()) throw fail(404, 'No such admin.');
    return ['ok' => true];
  }

  throw fail(400, 'Unknown action.');
});
