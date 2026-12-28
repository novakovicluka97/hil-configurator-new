<?php
// GET -> {products: [{id, name, visible, sku, kind, model, specs, look}], pairs: [{a, b, allowed}]}: admin edits on top of the catalogue. Public.
// An empty field keeps the catalogue's own value. look is set only for a product an admin added.
// The description column holds internal notes, so it is never given out here.
// pairs: two HIL devices whose "Connects with" rule an admin changed.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], function () {
  $rows = db_run('SELECT id, name, visible, sku, kind, model, specs, look FROM hilcfg_products')->fetchAll();
  foreach ($rows as &$r) { $r['visible'] = (bool) $r['visible']; $r['look'] = from_json($r['look']); $r['specs'] = from_json($r['specs']); }
  return ['products' => $rows, 'pairs' => hil_pairs()];
});
