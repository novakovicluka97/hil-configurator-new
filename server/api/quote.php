<?php
// POST a quote request (anyone). Stored in hilcfg_quotes; in production it also goes to HubSpot.
// The fields are those of the website's own quote form, and all of them are required there too.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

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
  db_run(
    'INSERT INTO hilcfg_quotes (created_at, name, email, company, country, vertical, job_function, consent, pricing, currency, parts, config, viewer_role)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)',
    [db_time(now_utc()), "$first $last", $email, $company, $country, $vertical, $job,
      ($b->pricing ?? null) === 'academic' ? 'academic' : 'commercial', clip($b->currency ?? null, 3),
      $parts, $config, viewer()['role']]
  );
  return ['ok' => true];
});
