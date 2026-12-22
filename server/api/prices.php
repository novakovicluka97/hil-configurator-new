<?php
// GET -> {date, list: {id: {EUR, USD, CHF}}, academic: {id: {EUR, USD, CHF}}}. Internal and admin only.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], function () {
  if (!prices_on()) throw fail(404, 'Prices are not part of this version.');
  require_role(['internal', 'admin']);
  $date = null;
  $list = new stdClass;
  $academic = new stdClass;
  foreach (db_run('SELECT product_id, `list`, academic, updated_at FROM hilcfg_prices') as $r) {
    $id = $r['product_id'];
    $list->$id = from_json($r['list']);
    if ($r['academic'] !== null) $academic->$id = from_json($r['academic']);
    if ($date === null || $r['updated_at'] > $date) $date = $r['updated_at'];
  }
  return ['date' => iso_time($date), 'list' => $list, 'academic' => $academic];
});
