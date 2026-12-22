<?php
// GET -> [{id, name, description, visible, sku, look}]: admin edits on top of the catalogue. Public (no prices).
// look is set only for a product an admin added: it says how the product is drawn.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], function () {
  $rows = db_run('SELECT id, name, description, visible, sku, look FROM hilcfg_products')->fetchAll();
  foreach ($rows as &$r) { $r['visible'] = (bool) $r['visible']; $r['look'] = from_json($r['look']); }
  return $rows;
});
