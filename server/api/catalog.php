<?php
// GET -> [{id, name, description, visible}]: admin edits on top of the catalogue. Public (no prices).
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], function () {
  $rows = db_run('SELECT id, name, description, visible FROM hilcfg_products')->fetchAll();
  foreach ($rows as &$r) $r['visible'] = (bool) $r['visible'];
  return $rows;
});
