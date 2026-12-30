<?php
// Admin only.
// GET  -> {products: [{id, name, description, visible, sku, kind, model, specs, look, updated_at, updated_by}], pairs: [{a, b, allowed}], notes: {id: text}}
// description: internal notes, for admins only. notes: the catalogue's own ones, from _notes.json (not on GitHub, never served as a file).
// POST {id, name?, description?, visible?, sku?, kind?, model?, specs?, pairs?} -> saves one product's edits. A field that is empty keeps the catalogue's own value.
// POST {action: "add", name, kind, model, sku?, description?, visible?, specs?, pairs?} -> a new product. Any type but a rack: a new rack is work for a developer.
// POST {action: "delete", id} -> removes a product that an admin added. Catalogue products can only be hidden.
// model: the id of a 3D model the app has, "none", or "box:<height in rack units>:<colour>" for a plain rack box.
// specs: the product's own rules and sizes, only what differs from the app's: {hils: {id: bool}, controllers: {id: bool}, rows: 0-2, chain: most HIL devices in one chain,
//   io: {rows, AO, AI, DO, DI} of a HIL device, channels: {AO, AI, DO, DI, selectable: the types a switch on the card picks, like ["DO"]} and code: two letters (hccode.js) of a HIL Connect card, needs: {id: bool}, units: height in the rack, rack: {units, width, depth}, sides: false for a rack without side doors}. See app/src/fits.js, rackmodel.js and racks.js.
// pairs: {other HIL device's id: true, false, or null to go back to the app's own rule}. "Connects with" counts for both devices, so a pair is stored once.
// The app leaves out a model id it does not know, so only the form of the id is checked here.
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

const PRODUCT_KINDS = ['hil-device', 'hil-connect', 'hil-compatible', 'hil-interface-board', 'controller', 'accessory', 'third-party', 'rack'];   // KINDS in app/src/admin.js
const BOX_COLOURS = ['graphite', 'steel', 'white'];   // packed/units.json generic_box.colours
const MAX_UNITS = 12;        // the tallest unit: MAX_UNITS in app/src/adminrules.js
const CHAIN_LIMITS = [2, 64];     // CHAIN in app/src/fits.js
const CHANNEL_LIMITS = [0, 128];  // CHANNELS in app/src/fits.js
const CHANNEL_TYPES = ['AO', 'AI', 'DO', 'DI'];
const RACK_LIMITS = ['units' => [6, 52], 'width' => [60, 120], 'depth' => [60, 120]];   // LIMITS in app/src/racks.js
const PRODUCT_ID = '/^[a-z0-9][a-z0-9._-]{0,120}$/Di';

function product_kind(mixed $v): ?string {
  $kind = clip($v, 40);
  if ($kind !== null && !in_array($kind, PRODUCT_KINDS, true)) throw fail(400, 'Unknown product type.');
  return $kind;
}

function product_model(mixed $v): ?string {
  $model = clip($v, 200);
  if ($model === null || $model === 'none') return $model;
  if (str_starts_with($model, 'box:')) {
    [, $units, $colour] = array_pad(explode(':', $model, 3), 3, '');
    if (!ctype_digit($units) || (int) $units < 1 || (int) $units > MAX_UNITS) throw fail(400, 'The height must be 1 to ' . MAX_UNITS . ' rack units.');
    if (!in_array($colour, BOX_COLOURS, true)) throw fail(400, 'Unknown box colour.');
    return 'box:' . (int) $units . ':' . $colour;
  }
  if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,120}$/Di', $model)) throw fail(400, 'Unknown 3D model.');
  return $model;
}

/** A list of switches from the request: product id => on or off. */
function switches(mixed $v): array {
  if (!$v instanceof stdClass) throw fail(400, 'The rules could not be read.');
  $out = get_object_vars($v);
  if (count($out) > 200) throw fail(400, 'Too many rules for one product.');
  foreach ($out as $id => $on) {
    if (!preg_match('/^[a-z0-9][a-z0-9._+-]{0,120}$/Di', (string) $id) || !is_bool($on)) throw fail(400, 'The rules could not be read.');
  }
  return $out;
}

/** Channel numbers from the request: {AO?, AI?, DO?, DI?}. */
function channel_numbers(mixed $v): array {
  if (!$v instanceof stdClass) throw fail(400, 'The channels could not be read.');
  [$min, $max] = CHANNEL_LIMITS;
  $out = [];
  foreach (CHANNEL_TYPES as $t) if (isset($v->$t)) {
    if (!is_int($v->$t) || $v->$t < $min || $v->$t > $max) throw fail(400, "The number of channels must be $min to $max.");
    $out[$t] = $v->$t;
  }
  return $out;
}

/** The specs column as JSON text, or null when nothing differs from the app's own rules. */
function product_specs(mixed $v): ?string {
  if ($v === null) return null;
  if (!$v instanceof stdClass) throw fail(400, 'The rules could not be read.');
  $out = [];
  foreach (['hils', 'controllers', 'needs'] as $k) if (isset($v->$k) && ($list = switches($v->$k))) $out[$k] = $list;
  if (isset($v->rows)) {
    if (!in_array($v->rows, [0, 1, 2], true)) throw fail(400, 'A device takes no, one or two IO rows.');
    $out['rows'] = $v->rows;
  }
  if (isset($v->chain)) {
    [$min, $max] = CHAIN_LIMITS;
    if (!is_int($v->chain) || $v->chain < $min || $v->chain > $max) throw fail(400, "A chain has $min to $max devices.");
    $out['chain'] = $v->chain;
  }
  if (isset($v->io)) {
    $io = channel_numbers($v->io);
    if (isset($v->io->rows)) {
      if (!in_array($v->io->rows, [1, 2], true)) throw fail(400, 'A HIL device has one or two IO rows.');
      $io['rows'] = $v->io->rows;
    }
    if ($io) $out['io'] = $io;
  }
  if (isset($v->channels)) {
    $channels = channel_numbers($v->channels);
    if (isset($v->channels->selectable)) {
      $list = $v->channels->selectable;
      if (!is_array($list) || array_filter($list, fn($t) => !in_array($t, CHANNEL_TYPES, true))) throw fail(400, 'The channels could not be read.');
      $channels['selectable'] = array_values(array_unique($list));
    }
    if ($channels) $out['channels'] = $channels;
  }
  if (isset($v->code)) {
    if (!is_string($v->code) || !preg_match('/^[A-Z]{2}$/D', $v->code)) throw fail(400, 'The code letters are two capital letters.');
    $out['code'] = $v->code;
  }
  // The server does not know the 3D models. A height below the model's own is ignored by the app.
  if (isset($v->units)) {
    if (!is_int($v->units) || $v->units < 1 || $v->units > MAX_UNITS) throw fail(400, 'The height must be 1 to ' . MAX_UNITS . ' rack units.');
    $out['units'] = $v->units;
  }
  if (isset($v->rack)) {
    foreach (RACK_LIMITS as $k => [$min, $max]) {
      $n = $v->rack->$k ?? null;
      if (!is_int($n) || $n < $min || $n > $max) {
        throw fail(400, $k === 'units' ? "A rack is $min to $max rack units high." : "The $k of a rack is $min to $max cm.");
      }
      $out['rack'][$k] = $n;
    }
  }
  if (isset($v->sides)) {
    if (!is_bool($v->sides)) throw fail(400, 'Side doors are on or off.');
    $out['sides'] = $v->sides;
  }
  return $out ? to_json($out) : null;
}

/** Store the "Connects with" switches of one HIL device. */
function save_pairs(string $id, array $pairs, DateTimeImmutable $now, string $by): void {
  foreach ($pairs as $other => $on) {
    $ab = [$id, (string) $other];
    sort($ab, SORT_STRING);
    if ($on === null) db_run('DELETE FROM hilcfg_hil_pairs WHERE first_id = ? AND second_id = ?', $ab);
    else db_run('INSERT INTO hilcfg_hil_pairs (first_id, second_id, allowed, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE allowed = VALUES(allowed), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)', [...$ab, $on ? 1 : 0, db_time($now), $by]);
  }
}

/** The `pairs` of a request, checked before anything is stored. */
function product_pairs(stdClass $b): array {
  $v = $b->pairs ?? null;
  if ($v === null) return [];
  if (!$v instanceof stdClass || count(get_object_vars($v)) > 200) throw fail(400, 'The rules could not be read.');
  $out = get_object_vars($v);
  foreach ($out as $id => $on) if (!preg_match(PRODUCT_ID, (string) $id) || !($on === null || is_bool($on))) throw fail(400, 'The rules could not be read.');
  return $out;
}

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);

  if ($method === 'GET') {
    $products = db_run('SELECT id, name, description, visible, sku, kind, model, specs, look, updated_at, updated_by FROM hilcfg_products')->fetchAll();
    foreach ($products as &$p) {
      $p['visible'] = (bool) $p['visible'];
      $p['look'] = from_json($p['look']);
      $p['specs'] = from_json($p['specs']);
      $p['updated_at'] = iso_time($p['updated_at']);
    }
    $notes = is_file(__DIR__ . '/_notes.json') ? json_decode((string) file_get_contents(__DIR__ . '/_notes.json')) : null;
    return ['products' => $products, 'pairs' => hil_pairs(), 'notes' => $notes ?? new stdClass()];
  }

  $action = $b->action ?? null;
  if ($action === 'add') {
    $name = clip($b->name ?? null, 200) ?? throw fail(400, 'Give the product a name.');
    $kind = product_kind($b->kind ?? null) ?? throw fail(400, 'Pick a type.');
    if ($kind === 'rack') throw fail(400, 'A rack cannot be added here. Change one of the racks that are there.');
    $model = product_model($b->model ?? null) ?? throw fail(400, 'Pick how the product looks.');
    $specs = product_specs($b->specs ?? null);
    $pairs = product_pairs($b);
    // The id is made from the name. "added-" keeps it apart from every catalogue id.
    $slug = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($name)) ?? '', '-');
    $slug = 'added-' . (substr($slug, 0, 80) ?: bin2hex(random_bytes(4)));
    $id = $slug;
    for ($n = 2; db_run('SELECT 1 FROM hilcfg_products WHERE id = ?', [$id])->fetch(); $n++) {
      if ($n > 50) throw fail(409, 'Too many products with this name. Pick another name.');
      $id = "$slug-$n";
    }
    $now = now_utc();
    db_run('INSERT INTO hilcfg_products (id, name, description, sku, kind, model, specs, look, visible, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [$id, $name, clip($b->description ?? null, 4000), clip($b->sku ?? null, 60), $kind, $model, $specs, to_json(['name' => $name]), ($b->visible ?? null) !== false ? 1 : 0, db_time($now), $me['email']]);
    // "self" stands for the new product, whose id the panel could not know
    if (array_key_exists('self', $pairs)) { $pairs[$id] = $pairs['self']; unset($pairs['self']); }
    save_pairs($id, $pairs, $now, $me['email']);
    return ['ok' => true, 'id' => $id, 'updated_at' => iso_time($now), 'updated_by' => $me['email']];
  }
  if ($action === 'delete') {
    $id = clip($b->id ?? null, 200) ?? '';
    $gone = db_run('DELETE FROM hilcfg_products WHERE id = ? AND look IS NOT NULL', [$id])->rowCount();
    if (!$gone) throw fail(404, 'Only a product that an admin added can be deleted. Hide the others instead.');
    db_run('DELETE FROM hilcfg_hil_pairs WHERE first_id = ? OR second_id = ?', [$id, $id]);
    return ['ok' => true];
  }
  if ($action !== null) throw fail(400, 'Unknown action.');

  $id = clip($b->id ?? null, 200) ?? '';
  if (!preg_match(PRODUCT_ID, $id)) throw fail(400, 'Unknown product id.');
  $pairs = product_pairs($b);
  $now = now_utc();
  db_upsert('hilcfg_products', [
    'id' => $id, 'name' => clip($b->name ?? null, 200), 'description' => clip($b->description ?? null, 4000),
    'visible' => ($b->visible ?? null) !== false ? 1 : 0, 'updated_at' => db_time($now), 'updated_by' => $me['email'],
    // left alone when the request does not name them
    ...(property_exists($b, 'sku') ? ['sku' => clip($b->sku, 60)] : []),
    ...(property_exists($b, 'kind') ? ['kind' => product_kind($b->kind)] : []),
    ...(property_exists($b, 'model') ? ['model' => product_model($b->model)] : []),
    ...(property_exists($b, 'specs') ? ['specs' => product_specs($b->specs)] : []),
  ]);
  save_pairs($id, $pairs, $now, $me['email']);
  return ['ok' => true, 'updated_at' => iso_time($now), 'updated_by' => $me['email']];
});
