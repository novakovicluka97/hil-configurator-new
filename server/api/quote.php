<?php
// POST a quote request (anyone). It is stored in hilcfg_quotes, and the visitor gets an email with the parts list
// and links that open the setup again and make its PDF (_mail.php). Passing the request on to HubSpot comes later.
// The fields are those of the website's own quote form, and all of them are required there too.
// -> {ok, emailed}. emailed: did the email to the visitor go out?
declare(strict_types=1);
require __DIR__ . '/_lib.php';
require __DIR__ . '/_mail.php';

// The form is open to everyone, so it has limits. They are counted in hilcfg_quotes.
const QUOTES_PER_HOUR_PER_SENDER = 20;   // requests from one internet address; more are refused
const MAILS_PER_DAY_PER_ADDRESS = 5;     // emails to one address; past that the request is stored without an email
const MAILS_PER_DAY = 300;               // emails in all; past that requests are stored without an email

route(['POST'], function (stdClass $b) {
  $first = clip($b->firstname ?? null, 60);
  $last = clip($b->lastname ?? null, 60);
  $email = clip($b->email ?? null, 200);
  $company = clip($b->company ?? null, 200);
  $country = clip($b->country ?? null, 80);
  $job = clip($b->job ?? null, 80);
  $vertical = clip($b->vertical ?? null, 60);
  if (!$first || !$last) throw fail(400, 'Please give your first and last name.');
  if (!$email || !preg_match('/^[^@\s]+@[^@\s]+\.[^@\s]+$/Du', $email)) throw fail(400, 'Please give a valid email.');
  if (!$company) throw fail(400, 'Please give your company name.');
  if (!$country || !$job || !$vertical) throw fail(400, 'Please choose your country, job function and market vertical.');
  if (($b->consent ?? null) !== true) throw fail(400, 'Please tick the box to agree.');
  $parts = to_json($b->parts ?? null);
  $config = to_json($b->config ?? null);
  if (strlen($parts ?? '') + strlen($config ?? '') > 200_000) throw fail(413, 'This configuration is too large to send.');

  // Who is asking: a keyed hash of the internet address, never the address itself. Hashes older than a day are wiped.
  $now = now_utc();
  $hourAgo = db_time($now->modify('-1 hour'));
  $dayAgo = db_time($now->modify('-1 day'));
  $sender = substr(hash_hmac('sha256', (string) ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'] ?? ''), config('HILCFG_SESSION_SECRET')), 0, 16);
  db_run('UPDATE hilcfg_quotes SET sender_hash = NULL WHERE sender_hash IS NOT NULL AND created_at < ?', [$dayAgo]);
  $count = fn (string $where, array $params): int => (int) db_run("SELECT COUNT(*) FROM hilcfg_quotes WHERE $where", $params)->fetchColumn();
  if ($count('sender_hash = ? AND created_at > ?', [$sender, $hourAgo]) >= QUOTES_PER_HOUR_PER_SENDER) {
    throw fail(429, 'Too many requests from this connection. Please try again in an hour.');
  }

  // Will the visitor get an email? null: yes, it is sent below.
  $mail = mail_settings();
  $state = null;
  if (!$mail) $state = 'off';
  elseif (mail_is_test_address($email)) $state = 'skipped';
  elseif ($count("email = ? AND email_state = 'sent' AND created_at > ?", [$email, $dayAgo]) >= MAILS_PER_DAY_PER_ADDRESS
    || $count("email_state = 'sent' AND created_at > ?", [$dayAgo]) >= MAILS_PER_DAY) $state = 'limit';

  db_run(
    'INSERT INTO hilcfg_quotes (created_at, name, email, company, country, vertical, job_function, consent, parts, config, email_state, sender_hash, viewer_role)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)',
    [db_time($now), "$first $last", $email, $company, $country, $vertical, $job, $parts, $config, $state, $sender, viewer()['role']]
  );
  if ($state === null) {
    // The request is stored whatever happens to the email.
    $id = (int) db()->lastInsertId();
    try {
      $text = quote_email(mail_first_name($first), mail_parts($b->parts ?? null), mail_setup_link($b->link ?? null), $vertical === 'Academia');
      $state = send_quote_email($mail, $email, $text, "hilcfg-quote-$id") ? 'sent' : 'failed';
    } catch (Throwable $e) {
      error_log('hilcfg mail: ' . $e->getMessage());
      $state = 'failed';
    }
    db_run('UPDATE hilcfg_quotes SET email_state = ? WHERE id = ?', [$state, $id]);
  }
  return ['ok' => true, 'emailed' => $state === 'sent'];
});
