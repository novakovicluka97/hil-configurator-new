<?php
// POST a quote request (anyone). Stored in hilcfg_quotes; in production it also goes to HubSpot.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['POST'], function (stdClass $b) {
  $name = clip($b->name ?? null, 120);
  $email = clip($b->email ?? null, 200);
  if (!$name) throw fail(400, 'Please give your name.');
  if (!$email || !preg_match('/^[^@\s]+@[^@\s]+\.[^@\s]+$/Du', $email)) throw fail(400, 'Please give a valid email.');
  $parts = to_json($b->parts ?? null);
  $config = to_json($b->config ?? null);
  if (strlen($parts ?? '') + strlen($config ?? '') > 200_000) throw fail(413, 'This configuration is too large to send.');
  db_run(
    'INSERT INTO hilcfg_quotes (created_at, name, email, company, country, message, vertical, pricing, currency, parts, config, viewer_role)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [db_time(now_utc()), $name, $email, clip($b->company ?? null, 200), clip($b->country ?? null, 80), clip($b->message ?? null, 4000),
      clip($b->vertical ?? null, 60), ($b->pricing ?? null) === 'academic' ? 'academic' : 'commercial', clip($b->currency ?? null, 3),
      $parts, $config, viewer()['role']]
  );
  return ['ok' => true];
});
