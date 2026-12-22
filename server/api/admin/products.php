<?php
// Admin only.
// GET  -> {products: [{id, name, description, visible, sku, look, updated_at, updated_by}], prices: [{product_id, list, academic, ...}]}
// POST {id, name?, description?, visible?, sku?, list?, academic?} -> saves one product's edits and prices.
// POST {action: "add", name, sku?, description?, visible?, look} -> a new product. look says how it is drawn:
//      {box: {units, colour}} a plain rack box, or {base: id} the 3D model and connection rules of a HIL compatible.
// POST {action: "delete", id} -> removes a product that an admin added. Catalogue products can only be hidden.
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

/** {EUR, USD, CHF} with numbers >= 0; blank currencies are left out ("on request"). null stays null. */
function money(mixed $v, string $what): ?array {
  $out = [];
  foreach (['EUR', 'USD', 'CHF'] as $c) {
    $x = $v instanceof stdClass ? ($v->$c ?? null) : null;
    if (is_string($x)) $x = trim($x);
    if ($x === null || $x === '') continue;
    $n = is_int($x) || is_float($x) || (is_string($x) && is_numeric($x)) ? (float) $x : NAN;
    if (!is_finite($n) || $n < 0) throw fail(400, "$what $c must be a number of 0 or more.");
    $n = round($n * 100) / 100;
    $out[$c] = $n == floor($n) && $n < 1e15 ? (int) $n : $n;   // 2000, not 2000.0
  }
  return $out ?: null;
}

const BOX_COLOURS = ['graphite', 'steel', 'white'];   // packed/units.json generic_box.colours
const BOX_MAX_UNITS = 12;

/** The checked "look" of a new product, as it is stored. */
function new_look(mixed $v, string $name): array {
  $box = $v instanceof stdClass ? ($v->box ?? null) : null;
  $base = $v instanceof stdClass ? ($v->base ?? null) : null;
  if ($box instanceof stdClass) {
    $units = $box->units ?? null;
    if (!is_int($units) || $units < 1 || $units > BOX_MAX_UNITS) throw fail(400, 'The height must be 1 to ' . BOX_MAX_UNITS . ' rack units.');
    $colour = $box->colour ?? '';
    if (!in_array($colour, BOX_COLOURS, true)) throw fail(400, 'Unknown box colour.');
    return ['name' => $name, 'box' => ['units' => $units, 'colour' => $colour]];
  }
  if (is_string($base) && preg_match('/^[a-z0-9][a-z0-9._-]{0,120}$/Di', $base)) {
    // The catalogue is a file of the app, one folder up from the server part.
    $catalog = json_decode((string) @file_get_contents(dirname(__DIR__, 2) . '/packed/catalog.json'), true);
    foreach (is_array($catalog) ? ($catalog['products'] ?? []) : [] as $p) {
      if (($p['id'] ?? null) === $base && ($p['kind'] ?? null) === 'hil-compatible' && !empty($p['model'])) return ['name' => $name, 'base' => $base];
    }
    throw fail(400, 'Pick a HIL compatible that has a 3D model.');
  }
  throw fail(400, 'Pick how the product looks.');
}

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);

  if ($method === 'GET') {
    $products = db_run('SELECT id, name, description, visible, sku, look, updated_at, updated_by FROM hilcfg_products')->fetchAll();
    foreach ($products as &$p) {
      $p['visible'] = (bool) $p['visible'];
      $p['look'] = from_json($p['look']);
      $p['updated_at'] = iso_time($p['updated_at']);
    }
    $prices = prices_on() ? db_run('SELECT product_id, `list`, academic, updated_at, updated_by FROM hilcfg_prices')->fetchAll() : [];
    foreach ($prices as &$r) {
      $r['list'] = from_json($r['list']);
      $r['academic'] = from_json($r['academic']);
      $r['updated_at'] = iso_time($r['updated_at']);
    }
    return ['products' => $products, 'prices' => $prices];
  }

  $action = $b->action ?? null;
  if ($action === 'add') {
    $name = clip($b->name ?? null, 200) ?? throw fail(400, 'Give the product a name.');
    $look = new_look($b->look ?? null, $name);
    // The id is made from the name. "added-" keeps it apart from every catalogue id.
    $slug = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($name)) ?? '', '-');
    $slug = 'added-' . (substr($slug, 0, 80) ?: bin2hex(random_bytes(4)));
    $id = $slug;
    for ($n = 2; db_run('SELECT 1 FROM hilcfg_products WHERE id = ?', [$id])->fetch(); $n++) {
      if ($n > 50) throw fail(409, 'Too many products with this name. Pick another name.');
      $id = "$slug-$n";
    }
    $now = now_utc();
    db_run('INSERT INTO hilcfg_products (id, name, description, sku, look, visible, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [$id, $name, clip($b->description ?? null, 4000), clip($b->sku ?? null, 60), to_json($look), ($b->visible ?? null) !== false ? 1 : 0, db_time($now), $me['email']]);
    return ['ok' => true, 'id' => $id, 'look' => $look, 'updated_at' => iso_time($now), 'updated_by' => $me['email']];
  }
  if ($action === 'delete') {
    $id = clip($b->id ?? null, 200) ?? '';
    $pdo = db();
    $pdo->beginTransaction();
    try {
      $gone = db_run('DELETE FROM hilcfg_products WHERE id = ? AND look IS NOT NULL', [$id])->rowCount();
      if ($gone) db_run('DELETE FROM hilcfg_prices WHERE product_id = ?', [$id]);
      $pdo->commit();
    } catch (Throwable $e) {
      $pdo->rollBack();
      throw $e;
    }
    if (!$gone) throw fail(404, 'Only a product that an admin added can be deleted. Hide the others instead.');
    return ['ok' => true];
  }
  if ($action !== null) throw fail(400, 'Unknown action.');

  // Check everything first, then save both tables together or not at all.
  $id = clip($b->id ?? null, 200) ?? '';
  if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,120}$/Di', $id)) throw fail(400, 'Unknown product id.');
  $withPrices = prices_on() && (property_exists($b, 'list') || property_exists($b, 'academic'));
  $list = $withPrices ? money($b->list ?? null, 'List price') : null;
  $academic = $withPrices ? money($b->academic ?? null, 'Academic price') : null;
  $now = now_utc();

  $pdo = db();
  $pdo->beginTransaction();
  try {
    db_upsert('hilcfg_products', [
      'id' => $id, 'name' => clip($b->name ?? null, 4000), 'description' => clip($b->description ?? null, 4000),
      'visible' => ($b->visible ?? null) !== false ? 1 : 0, 'updated_at' => db_time($now), 'updated_by' => $me['email'],
      ...(property_exists($b, 'sku') ? ['sku' => clip($b->sku, 60)] : []),   // the part number of an added product
    ]);
    if ($withPrices) {
      db_upsert('hilcfg_prices', [
        'product_id' => $id, 'list' => to_json($list ?? new stdClass), 'academic' => to_json($academic),
        'updated_at' => db_time($now), 'updated_by' => $me['email'],
      ]);
    }
    $pdo->commit();
  } catch (Throwable $e) {
    $pdo->rollBack();
    throw $e;
  }
  return ['ok' => true, 'updated_at' => iso_time($now), 'updated_by' => $me['email']];
});
