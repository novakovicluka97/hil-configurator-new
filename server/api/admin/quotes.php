<?php
// GET -> the latest quote requests. Admin only.
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

route(['GET'], function () {
  require_role(['admin']);
  $rows = db_run('SELECT * FROM hilcfg_quotes ORDER BY created_at DESC, id DESC LIMIT 200')->fetchAll();
  foreach ($rows as &$q) {
    $q['id'] = (int) $q['id'];
    $q['created_at'] = iso_time($q['created_at']);
    $q['parts'] = from_json($q['parts']);
    $q['config'] = from_json($q['config']);
  }
  return $rows;
});
