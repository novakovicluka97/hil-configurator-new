<?php
// Admin only. The 3D models an admin uploads (app/src/modelupload.js). Visitors get the list with /api/catalog and the files from /api/models/….
// GET -> {names: {id: name}}: what admins called them. Never in the public list: a name may say more than visitors should know.
// POST {action: "add", name, info, file, picture} -> {model}: file is the gzip-squeezed GLB and picture a WebP, both as base64
// POST {action: "change", id, name, info, file, picture} -> {model}: the same, over a model that is there. Its id stays, so products and saved racks keep it. It stays the same sort of model.
// POST {action: "delete", id}: only a model that no product uses.
// info of a model that stands in a rack: {size: {width, height, depth}, triangles, mount: "ears" | "shelf", units (ears only), depth_body, width_body, front, device?: a HIL device's name in rules.json, io_rows: 0-2, ports: [{name, face, x, y, z}]}, in mm.
// info of a HIL Connect card, an interface board or a controller: {sort: "card" | "board" | "controller", size, triangles, box, ...}. What each one holds: app/src/partfit.js.
declare(strict_types=1);
require dirname(__DIR__) . '/_lib.php';

const MAX_REQUEST = 9_000_000;
const MAX_GLB = 5 * 1024 * 1024;      // LIMITS in app/src/glbfile.js
const MAX_TRIANGLES = 60_000;         // the same
const MAX_PICTURE = 200_000;
const MAX_MODELS = 200;
const DEVICES = ['HIL101' => 1, 'HIL404' => 1, 'HIL506+' => 1, 'HIL606' => 2];     // IO rows, as in app/packed/rules.json
const PORTS = ['Conn_Analog', 'Conn_Digital', 'Conn_Analog_Lower', 'Conn_Digital_Lower', 'Conn_Analog_Upper', 'Conn_Digital_Upper', 'Conn_Analog_IO', 'Conn_Digital_IO', 'Port_HSSL', 'Port_Ethernet'];
const CABLE_TYPES = ['BNC', 'Sub-D 9', 'Sub-D 15', 'Sub-D 25', 'Sub-D 37', 'Sub-D 50'];     // CABLE_TYPES in app/src/partfit.js
const MOST_SEATS = 4;                 // the same file
const MOST_PORTS = 64;                // the same file
const MODEL_ID = '/^[a-z0-9][a-z0-9._-]{0,120}$/Di';

function whole(mixed $v, int $min, int $max): int {
  if (!is_int($v) || $v < $min || $v > $max) throw fail(400, 'The facts about this 3D model could not be read.');
  return $v;
}
function mm(mixed $v, float $min, float $max): float {
  if ((!is_int($v) && !is_float($v)) || $v < $min || $v > $max) throw fail(400, 'The sizes of this 3D model could not be read.');
  return round((float) $v, 1);
}

/** A point on a model: {x, y, z}. */
function point(mixed $v): array {
  if (!$v instanceof stdClass) throw fail(400, 'The connectors could not be read.');
  return ['x' => mm($v->x ?? null, -800, 800), 'y' => mm($v->y ?? null, -800, 800), 'z' => mm($v->z ?? null, -800, 800)];
}
/** A box: {lo: [x, y, z], hi: [x, y, z]}. */
function box(mixed $v): array {
  $out = [];
  foreach (['lo', 'hi'] as $k) {
    $p = $v instanceof stdClass ? ($v->$k ?? null) : null;
    if (!is_array($p) || !array_is_list($p) || count($p) !== 3) throw fail(400, 'The sizes of this 3D model could not be read.');
    $out[$k] = array_map(fn($n) => mm($n, -800, 800), $p);
  }
  foreach ([0, 1, 2] as $i) if ($out['lo'][$i] > $out['hi'][$i]) throw fail(400, 'The sizes of this 3D model could not be read.');
  return $out;
}
/** A list with at most $most entries. */
function entries(mixed $v, int $most): array {
  if (!is_array($v) || !array_is_list($v) || count($v) > $most) throw fail(400, 'The connectors could not be read.');
  return $v;
}
/** The analog and the digital connector of a board, in this order. */
function two_plugs(mixed $v): array {
  $p = array_map(point(...), entries($v, 2));
  if (count($p) !== 2 || $p[0]['x'] >= $p[1]['x']) throw fail(400, 'A board has one analog and one digital connector, analog on the left.');
  return $p;
}
/** The connectors for cables between a board and a unit beside the HIL devices. All look the same way. */
function cable_ports(mixed $v): array {
  $out = [];
  foreach (entries($v, MOST_PORTS) as $p) {
    if (!$p instanceof stdClass || !in_array($p->type ?? null, CABLE_TYPES, true) || !in_array($p->face ?? null, ['top', 'front'], true)) throw fail(400, 'The connectors could not be read.');
    $out[] = ['type' => $p->type, 'face' => $p->face, ...point($p)];
  }
  if (count(array_unique(array_column($out, 'face'))) > 1) throw fail(400, 'All connectors for cables have to look the same way.');
  return $out;
}
function model_id(mixed $v): string {
  if (!is_string($v) || !preg_match(MODEL_ID, $v)) throw fail(400, 'Unknown controller.');
  return $v;
}

/** The facts about a HIL Connect card, an interface board or a controller. */
function part_info(stdClass $v, array $out): array {
  $out = ['sort' => $v->sort, ...$out, 'box' => box($v->box ?? null)];
  if ($v->sort === 'card') return $out;
  if ($v->sort === 'controller') {
    if (!in_array($v->stands ?? null, ['board', 'beside'], true)) throw fail(400, 'Say where the controller stands.');
    $out['stands'] = $v->stands;
    if (isset($v->like)) $out['like'] = model_id($v->like);
    $out['ports'] = cable_ports($v->ports ?? null);
    return $out;
  }
  if (!in_array($v->face ?? null, ['back', 'top'], true)) throw fail(400, 'Say where the HIL connectors of the board are.');
  $out = [...$out, 'rest' => box($v->rest ?? null), 'face' => $v->face, 'plugs' => two_plugs($v->plugs ?? null)];
  if (isset($v->front)) $out['front'] = two_plugs($v->front);
  $out['seats'] = [];
  foreach (entries($v->seats ?? null, MOST_SEATS) as $s) {
    $at = point($s);
    $accepts = array_map(model_id(...), entries($s->accepts ?? null, 20));
    if (!in_array($s->turn ?? null, [0, 90, 180, 270], true) || !$accepts) throw fail(400, 'The places for controllers could not be read.');
    $out['seats'][] = [...$at, 'turn' => $s->turn, 'accepts' => $accepts];
  }
  $out['ports'] = cable_ports($v->ports ?? null);
  return $out;
}

function model_info(mixed $v): string {
  if (!$v instanceof stdClass || !(($v->size ?? null) instanceof stdClass)) throw fail(400, 'The facts about this 3D model could not be read.');
  $out = ['size' => ['width' => mm($v->size->width ?? null, 1, 700), 'height' => mm($v->size->height ?? null, 1, 700), 'depth' => mm($v->size->depth ?? null, 1, 1200)],
    'triangles' => whole($v->triangles ?? null, 1, MAX_TRIANGLES)];
  if (isset($v->sort)) {
    if (!in_array($v->sort, ['card', 'board', 'controller'], true)) throw fail(400, 'Unknown sort of 3D model.');
    return to_json(part_info($v, $out));
  }
  if ($out['size']['width'] > 500) throw fail(400, 'The sizes of this 3D model could not be read.');
  $mount = $v->mount ?? null;
  if (!in_array($mount, ['ears', 'shelf'], true)) throw fail(400, 'Say how the device stands in the rack.');
  $out = [...$out, 'mount' => $mount,
    'depth_body' => mm($v->depth_body ?? null, 0, 1200), 'width_body' => mm($v->width_body ?? null, 0, 500), 'front' => mm($v->front ?? null, 0, 500), 'io_rows' => whole($v->io_rows ?? null, 0, 2)];
  if ($mount === 'ears') $out['units'] = whole($v->units ?? null, 1, 12);
  $device = $v->device ?? null;
  if ($device !== null) {
    if (!is_string($device) || (DEVICES[$device] ?? null) !== $out['io_rows']) throw fail(400, 'Unknown HIL device.');
    $out['device'] = $device;
  }
  $out['ports'] = [];
  if (!is_array($v->ports ?? null)) throw fail(400, 'The connectors could not be read.');
  foreach ($v->ports as $p) {
    $name = $p instanceof stdClass ? ($p->name ?? null) : null;
    if (!in_array($name, PORTS, true) || in_array($name, array_column($out['ports'], 'name'), true) || !in_array($p->face ?? null, ['front', 'back'], true)) throw fail(400, 'The connectors could not be read.');
    $out['ports'][] = ['name' => $name, 'face' => $p->face, 'x' => mm($p->x ?? null, -300, 300), 'y' => mm($p->y ?? null, -500, 1200), 'z' => mm($p->z ?? null, -100, 700)];
  }
  if (count($out['ports']) < 2 * $out['io_rows']) throw fail(400, 'Some connectors are missing.');
  return to_json($out);
}

/** The GLB in the request: base64 of a gzip-squeezed file. It must hold everything itself: a link to a file elsewhere would be fetched by every visitor. */
function model_file(mixed $v): string {
  $bad = fail(400, 'This file is not a 3D model the app can read.');
  $gz = is_string($v) ? base64_decode($v, true) : false;
  if (!is_string($gz) || !str_starts_with($gz, "\x1f\x8b")) throw $bad;
  $glb = @gzdecode($gz, MAX_GLB + 1);
  if (!is_string($glb) || strlen($glb) < 20) throw $bad;
  if (strlen($glb) > MAX_GLB) throw fail(413, 'The 3D model is larger than 5 MB.');
  $head = unpack('a4magic/Vversion/Vlength/Vjson/a4type', $glb);
  if ($head['magic'] !== 'glTF' || $head['version'] !== 2 || $head['length'] !== strlen($glb) || $head['type'] !== 'JSON') throw $bad;
  $doc = json_decode(substr($glb, 20, $head['json']), true);
  if (!is_array($doc) || !is_array($doc['meshes'] ?? null)) throw $bad;
  foreach ([...($doc['buffers'] ?? []), ...($doc['images'] ?? [])] as $x) if (!is_array($x) || isset($x['uri'])) throw $bad;
  return $gz;
}

function model_picture(mixed $v): string {
  $img = is_string($v) ? base64_decode($v, true) : false;
  if (!is_string($img) || strlen($img) > MAX_PICTURE || !str_starts_with($img, 'RIFF') || substr($img, 8, 4) !== 'WEBP') throw fail(400, 'The picture of this 3D model could not be read.');
  return $img;
}

route(['GET', 'POST'], function (stdClass $b, string $method) {
  $me = require_role(['admin']);
  if ($method === 'GET') return ['names' => (object) db_run('SELECT id, name FROM hilcfg_models')->fetchAll(PDO::FETCH_KEY_PAIR)];

  $action = $b->action ?? null;
  $id = clip($b->id ?? null, 121) ?? '';
  $before = $action === 'add' ? null : db_run('SELECT info FROM hilcfg_models WHERE id = ?', [$id])->fetchColumn();
  if ($before === false) throw fail(404, 'This 3D model does not exist any more.');

  if ($action === 'delete') {
    $used = db_run('SELECT COALESCE(name, id) FROM hilcfg_products WHERE model = ? LIMIT 3', [$id])->fetchAll(PDO::FETCH_COLUMN);
    if ($used) throw fail(409, 'This 3D model is used by ' . implode(', ', $used) . '. Give that product another one first.');
    db_run('DELETE FROM hilcfg_models WHERE id = ?', [$id]);
    return ['ok' => true];
  }
  if ($action !== 'add' && $action !== 'change') throw fail(400, 'Unknown action.');

  $name = clip($b->name ?? null, 120) ?? throw fail(400, 'Give the 3D model a name.');
  $info = model_info($b->info ?? null);
  if ($action === 'change' && (from_json($before)->sort ?? null) !== (from_json($info)->sort ?? null)) throw fail(409, 'This 3D model is of another sort. Upload the new one as a model of its own.');
  $file = model_file($b->file ?? null);
  $picture = model_picture($b->picture ?? null);
  if ($action === 'add') {
    if ((int) db_run('SELECT COUNT(*) FROM hilcfg_models')->fetchColumn() >= MAX_MODELS) throw fail(409, 'There are ' . MAX_MODELS . ' uploaded 3D models already. Delete one first.');
    $id = 'up-' . bin2hex(random_bytes(6));      // visitors see the id, so the name is not in it
  }
  $now = now_utc();
  db_upsert('hilcfg_models', ['id' => $id, 'name' => $name, 'info' => $info, 'file' => $file, 'picture' => $picture,
    'version' => substr(hash('sha256', $file . $picture), 0, 10), 'updated_at' => db_time($now), 'updated_by' => $me['email']]);
  return ['ok' => true, 'model' => ['name' => $name, ...uploaded_models($id)[0]]];
}, MAX_REQUEST);
