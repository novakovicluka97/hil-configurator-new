<?php
// GET -> the latest quote requests. Admin only.
// email_state says what happened to the email for the visitor: sent, failed, limit, skipped (a test address) or off (not set up).
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

route(['GET'], function () {
  require_role(['admin']);
  $rows = db_run('SELECT id, created_at, name, email, company, country, message, vertical, job_function, consent, parts, config, email_state, viewer_role
     FROM hilcfg_quotes ORDER BY created_at DESC, id DESC LIMIT 200')->fetchAll();
  foreach ($rows as &$q) {
    $q['id'] = (int) $q['id'];
    $q['created_at'] = iso_time($q['created_at']);
    $q['parts'] = from_json($q['parts']);
    $q['config'] = from_json($q['config']);
  }
  return $rows;
});
