<?php
// Public. GET /api/models/<id>.<version>.bin or .webp -> an uploaded 3D model (gzip-squeezed GLB), or its small picture.
// .htaccess turns that address into this file. The version changes with the content, so browsers and Cloudflare may keep a good answer for a year (.htaccess).
declare(strict_types=1);
require __DIR__ . '/_lib.php';

try {
  if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') send(405, ['error' => 'Method not allowed.']);
  $picture = ($_GET['as'] ?? '') === 'webp';
  $id = $_GET['id'] ?? '';
  $version = $_GET['v'] ?? '';
  if (!is_string($id) || !is_string($version)) send(404, ['error' => 'This 3D model does not exist.']);
  $data = db_run('SELECT ' . ($picture ? 'picture' : 'file') . ' FROM hilcfg_models WHERE id = ? AND version = ?', [$id, $version])->fetchColumn();
  if (!is_string($data)) send(404, ['error' => 'This 3D model does not exist.']);
  header('Content-Type: ' . ($picture ? 'image/webp' : 'application/octet-stream'));
  header('X-Content-Type-Options: nosniff');
  header('Content-Length: ' . strlen($data));
  echo $data;
} catch (HttpError $e) {
  send($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
  error_log('hilcfg: ' . $e);
  send(500, ['error' => 'Something went wrong on the server.']);
}
