<?php
// The ready-made racks, for admins.
// GET  -> {racks: [{id, name, config, visible, start, updated_at, updated_by}]}: only what differs from the app's own racks
// POST {action: 'add', name, config} -> {id}
// POST {action: 'start', id}: the page opens with this rack
// POST {action: 'delete', id}: only a rack an admin added
// POST {id, name?, config?, visible?}: change one. A field that is not named stays as it is; an empty name or config goes back to the app's own.
declare(strict_types=1);
require __DIR__ . '/../_lib.php';

const OWN_RACKS = ['sample-rack', 'example-microgrid', 'example-e-drive', 'example-bms'];   // READY in app/src/readyracks.js
const MAX_RACKS = 40;            // every visitor's page loads them all
const MAX_ITEMS = 60;
const MAX_CONFIG = 60_000;       // characters

/** A setup as JSON text. Checked only for its rough shape: the app checks the rest each time it opens one. */
function rack_config(mixed $v): ?string {
  if ($v === null) return null;
  $items = $v instanceof stdClass ? ($v->items ?? null) : null;
  if (!is_array($items) || !is_string($v->rack ?? null) || count($items) > MAX_ITEMS) throw fail(400, 'This rack could not be read.');
  if (!$items) throw fail(400, 'The rack is empty. Add at least one product.');
  foreach ($items as $i) if (!$i instanceof stdClass || !is_string($i->product ?? null) || !is_int($i->unit ?? null)) throw fail(400, 'This rack could not be read.');
  $text = to_json($v);
  if (strlen($text) > MAX_CONFIG) throw fail(413, 'This rack is too large to save.');
  return $text;
}

/** The id of a rack that exists: one of the app's own, or a row. */
function rack_id(mixed $v): string {
  $id = clip($v, 121) ?? '';
  if (!in_array($id, OWN_RACKS, true) && !db_run('SELECT 1 FROM hilcfg_racks WHERE id = ?', [$id])->fetch()) throw fail(404, 'This rack does not exist any more.');
  return $id;
}

/** Which rack does the page open with? */
function start_rack(): string { return (string) (db_run('SELECT id FROM hilcfg_racks WHERE is_start = 1')->fetchColumn() ?: OWN_RACKS[0]); }

/** A row of the app's own rack that says nothing any more goes. */
function forget_unchanged(): void { db_run("DELETE FROM hilcfg_racks WHERE id NOT LIKE 'added-%' AND name IS NULL AND config IS NULL AND visible = 1 AND is_start = 0"); }

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);
  if ($method === 'GET') return ['racks' => ready_racks(true)];

  $now = now_utc();
  $stamp = ['updated_at' => db_time($now), 'updated_by' => $me['email']];
  $done = ['ok' => true, 'updated_at' => iso_time($now), 'updated_by' => $me['email']];
  $action = $b->action ?? null;

  if ($action === 'add') {
    $name = clip($b->name ?? null, 60) ?? throw fail(400, 'Give the rack a name.');
    $config = rack_config($b->config ?? null) ?? throw fail(400, 'This rack could not be read.');
    if ((int) db_run('SELECT COUNT(*) FROM hilcfg_racks')->fetchColumn() >= MAX_RACKS) throw fail(409, 'There are ' . MAX_RACKS . ' racks already. Delete one first.');
    $id = 'added-' . bin2hex(random_bytes(6));
    db_upsert('hilcfg_racks', ['id' => $id, 'name' => $name, 'config' => $config, ...$stamp]);
    return [...$done, 'id' => $id];
  }
  if ($action === 'start') {
    $id = rack_id($b->id ?? null);
    if (db_run('SELECT 1 FROM hilcfg_racks WHERE id = ? AND visible = 0', [$id])->fetch()) throw fail(409, 'Visitors cannot see this rack. Make it visible first.');
    if ($id !== OWN_RACKS[0]) db_upsert('hilcfg_racks', ['id' => $id, 'is_start' => 1, ...$stamp]);     // the first one needs no mark
    db_run('UPDATE hilcfg_racks SET is_start = 0 WHERE id <> ? OR id = ?', [$id, OWN_RACKS[0]]);
    forget_unchanged();
    return $done;
  }
  if ($action === 'delete') {
    $id = rack_id($b->id ?? null);
    if (in_array($id, OWN_RACKS, true)) throw fail(409, 'This rack belongs to the app. Hide it instead.');
    if ($id === start_rack()) throw fail(409, 'The page opens with this rack. Choose another one for that first.');
    db_run('DELETE FROM hilcfg_racks WHERE id = ?', [$id]);
    return $done;
  }
  if ($action !== null) throw fail(400, 'Unknown action.');

  $id = rack_id($b->id ?? null);
  $own = in_array($id, OWN_RACKS, true);
  $set = [];
  if (property_exists($b, 'name')) $set['name'] = clip($b->name, 60) ?? ($own ? null : throw fail(400, 'Give the rack a name.'));
  if (property_exists($b, 'config')) $set['config'] = rack_config($b->config) ?? ($own ? null : throw fail(400, 'This rack could not be read.'));
  if (property_exists($b, 'visible')) {
    if (!is_bool($b->visible)) throw fail(400, 'Visible is on or off.');
    if (!$b->visible && $id === start_rack()) throw fail(409, 'The page opens with this rack. Choose another one for that first.');
    $set['visible'] = $b->visible ? 1 : 0;
  }
  db_upsert('hilcfg_racks', ['id' => $id, ...$set, ...$stamp]);
  forget_unchanged();
  return $done;
});
