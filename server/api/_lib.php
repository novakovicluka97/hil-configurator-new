<?php
// Shared helpers for the PHP server routes (Typhoon's Apache server).
// Files starting with "_" are not routes: .htaccess blocks them from the web.
//
// Mockup login: three fixed emails, no password. The server signs a short token with
// HILCFG_SESSION_SECRET; every protected route checks it. In production this is replaced
// by company sign-in (SSO).
declare(strict_types=1);

const USERS = [
  'luka.admin@typhoon-hil.com' => 'admin',
  'luka.internal@typhoon-hil.com' => 'internal',
  'luka.external@typhoon-hil.com' => 'external',
];
const TOKEN_HOURS = 12;
const MAX_BODY_BYTES = 1_000_000;

// Nothing but JSON may reach the browser: warnings go to the server log and end the request.
ini_set('display_errors', '0');
ini_set('serialize_precision', '-1');
set_error_handler(function (int $no, string $msg, string $file, int $line): bool {
  if (!(error_reporting() & $no)) return false;
  throw new ErrorException($msg, 0, $no, $file, $line);
});

// ---------- settings ----------

/**
 * One setting from the settings file. The file lives outside the web folder when the server
 * allows it (../../private/hilcfg-config.php), else next to this file as _config.php.
 */
function config(string $key, ?string $default = null): string {
  static $cfg = null;
  if ($cfg === null) {
    $cfg = [];
    foreach ([dirname(__DIR__, 2) . '/private/hilcfg-config.php', __DIR__ . '/_config.php'] as $file) {
      if (@is_file($file)) { $cfg = require $file; break; }
    }
  }
  $v = (string) ($cfg[$key] ?? $default ?? '');
  if ($v === '') throw fail(500, "Server is missing $key.");
  return $v;
}

/** Whether this site shows prices at all. Off unless the settings file says HILCFG_PRICES = 'on'. */
function prices_on(): bool { return config('HILCFG_PRICES', 'off') === 'on'; }

// ---------- responses ----------

/** An error the visitor may read. Anything else becomes a plain "something went wrong". */
final class HttpError extends Exception {
  public function __construct(public readonly int $status, string $message) { parent::__construct($message); }
}

function fail(int $status, string $message): HttpError { return new HttpError($status, $message); }

function send(int $status, mixed $body): never {
  http_response_code($status);
  header('Content-Type: application/json; charset=utf-8');
  header('Cache-Control: no-store');
  echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR);
  exit;
}

/**
 * Run a route: allowed methods, JSON body, errors as {error}.
 * $fn gets the JSON body as an object (empty for GET) and the method; what it returns is sent as JSON.
 */
function route(array $methods, callable $fn): never {
  try {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, $methods, true)) send(405, ['error' => 'Method not allowed.']);
    send(200, $fn($method === 'GET' ? new stdClass : read_json(), $method));
  } catch (HttpError $e) {
    send($e->status, ['error' => $e->getMessage()]);
  } catch (Throwable $e) {
    error_log('hilcfg: ' . $e);
    send(500, ['error' => 'Something went wrong on the server.']);
  }
}

/** The request body as an object. Objects stay objects, so {} is never mixed up with []. */
function read_json(): stdClass {
  $tooLarge = fail(413, 'Request too large.');
  if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > MAX_BODY_BYTES) throw $tooLarge;
  $raw = (string) file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
  if (strlen($raw) > MAX_BODY_BYTES) throw $tooLarge;
  if (trim($raw) === '') return new stdClass;
  try { $v = json_decode($raw, false, 512, JSON_THROW_ON_ERROR); }
  catch (JsonException) { throw fail(400, 'Bad JSON.'); }
  return $v instanceof stdClass ? $v : new stdClass;
}

/** Trimmed text of at most $max characters; null for blank or non-text values. */
function clip(mixed $v, int $max): ?string {
  if (!is_string($v) && !is_int($v) && !is_float($v)) return null;
  $s = mb_substr(preg_replace('/^\s+|\s+$/u', '', (string) $v) ?? '', 0, $max);
  return $s === '' ? null : $s;
}

// ---------- tokens ----------

function b64url(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

function b64url_decode(string $s): string {
  return (string) base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
}

function sign(string $data): string {
  return b64url(hash_hmac('sha256', $data, config('HILCFG_SESSION_SECRET'), true));
}

function now_ms(): int { return (int) floor(microtime(true) * 1000); }

function make_token(string $email, string $role): string {
  $body = b64url(json_encode(['email' => $email, 'role' => $role, 'exp' => now_ms() + TOKEN_HOURS * 3600_000]));
  return $body . '.' . sign($body);
}

/** The signed-in viewer, or role "external" for a visitor without a (valid) token. */
function viewer(): array {
  $anon = ['role' => 'external', 'email' => null];
  $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
  if (!str_starts_with($h, 'Bearer ')) return $anon;
  $parts = explode('.', substr($h, 7));
  $body = $parts[0];
  $sig = $parts[1] ?? '';
  if ($body === '' || $sig === '' || !hash_equals(sign($body), $sig)) return $anon;
  $p = json_decode(b64url_decode($body), true);
  if (!is_array($p) || !is_string($p['email'] ?? null) || !is_string($p['role'] ?? null)) return $anon;
  if (($p['exp'] ?? 0) < now_ms() || (USERS[$p['email']] ?? null) !== $p['role']) return $anon;
  return ['role' => $p['role'], 'email' => $p['email']];
}

function require_role(array $roles): array {
  $v = viewer();
  if (!in_array($v['role'], $roles, true)) {
    throw $v['email'] ? fail(403, 'Your role cannot do this.') : fail(401, 'Please sign in.');
  }
  return $v;
}

// ---------- MySQL ----------

/** Database trouble. 503, not 502: Cloudflare swaps a 502 for its own error page and the visitor would lose this message. */
function db_down(): HttpError { return fail(503, 'The database refused the request.'); }

function db(): PDO {
  static $pdo = null;
  if ($pdo) return $pdo;
  try {
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
      config('HILCFG_DB_HOST', 'localhost'), config('HILCFG_DB_PORT', '3306'), config('HILCFG_DB_NAME'));
    $pdo = new PDO($dsn, config('HILCFG_DB_USER'), config('HILCFG_DB_PASSWORD'), [
      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
      PDO::ATTR_EMULATE_PREPARES => false,
      PDO::ATTR_TIMEOUT => 5,
      PDO::MYSQL_ATTR_INIT_COMMAND => "SET time_zone = '+00:00'",   // every stored time is UTC
    ]);
  } catch (PDOException $e) {
    error_log('hilcfg db connect: ' . $e->getMessage());
    throw db_down();
  }
  return $pdo;
}

/** Run one statement with ? placeholders. Table and column names always come from the code, never from a request. */
function db_run(string $sql, array $params = []): PDOStatement {
  $pdo = db();
  try {
    $st = $pdo->prepare($sql);
    $st->execute($params);
    return $st;
  } catch (PDOException $e) {
    error_log('hilcfg db: ' . $e->getMessage());
    throw db_down();
  }
}

/** Insert a row, or overwrite the given columns when its key (the row's first column) is already there. */
function db_upsert(string $table, array $row): void {
  $cols = array_map(fn ($c) => "`$c`", array_keys($row));
  $set = implode(', ', array_map(fn ($c) => "$c = ?", array_slice($cols, 1)));
  $sql = "INSERT INTO `$table` (" . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($row), '?')) . ") ON DUPLICATE KEY UPDATE $set";
  db_run($sql, [...array_values($row), ...array_slice(array_values($row), 1)]);
}

/** Now, in UTC, to the millisecond. */
function now_utc(): DateTimeImmutable { return new DateTimeImmutable('now', new DateTimeZone('UTC')); }

/** A time for a DATETIME(3) column. */
function db_time(DateTimeImmutable $t): string { return $t->format('Y-m-d H:i:s.v'); }

/** A time for the browser: "2026-01-31T12:00:00.000Z". Takes a DateTime or a DATETIME(3) column value. */
function iso_time(DateTimeImmutable|string|null $t): ?string {
  if ($t === null) return null;
  if (is_string($t)) $t = new DateTimeImmutable($t, new DateTimeZone('UTC'));
  return $t->format('Y-m-d\TH:i:s.v\Z');
}

/** A JSON column's value for the response (objects stay objects), or null. */
function from_json(?string $s): mixed { return $s === null ? null : json_decode($s); }

/** A value for a JSON column, or null. */
function to_json(mixed $v): ?string {
  return $v === null ? null : json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}
