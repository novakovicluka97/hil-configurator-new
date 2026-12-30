<?php
// GET -> {products: [{id, name, visible, sku, kind, model, specs, look}], pairs: [{a, b, allowed}], racks: [{id, name, config, visible, start}], models: [{id, version, info}]}: admin edits on top of the catalogue. Public.
// An empty field keeps the catalogue's own value. look is set only for a product an admin added.
// The description column holds internal notes, so it is never given out here.
// pairs: two HIL devices whose "Connects with" rule an admin changed.
// racks: the ready-made racks an admin changed or added (app/src/readyracks.js).
// models: the 3D models an admin uploaded. Their files come from /api/models/<id>.<version>.bin (model.php). Their names stay with the admins.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], function () {
  $rows = db_run('SELECT id, name, visible, sku, kind, model, specs, look FROM hilcfg_products')->fetchAll();
  foreach ($rows as &$r) { $r['visible'] = (bool) $r['visible']; $r['look'] = from_json($r['look']); $r['specs'] = from_json($r['specs']); }
  return ['products' => $rows, 'pairs' => hil_pairs(), 'racks' => ready_racks(false), 'models' => uploaded_models()];
});
