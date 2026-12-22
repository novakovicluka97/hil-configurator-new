<?php
// Admin only.
// GET  -> {products: [{id, name, description, visible, updated_at, updated_by}], prices: [{product_id, list, academic, ...}]}
// POST {id, name?, description?, visible?, list?, academic?} -> saves one product's edits and prices.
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

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);

  if ($method === 'GET') {
    $products = db_run('SELECT id, name, description, visible, updated_at, updated_by FROM hilcfg_products')->fetchAll();
    foreach ($products as &$p) {
      $p['visible'] = (bool) $p['visible'];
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
