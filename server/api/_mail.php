<?php
// The email a visitor gets after a quote request: their parts list, a link that opens the setup again, and a link that
// also makes the PDF.
// It goes out through Resend (https://resend.com), an email service that is asked over HTTPS.
//
// Settings (written from .env at upload):
//   HILCFG_RESEND_KEY     the API key. Empty: no email is sent and the request is only stored.
//   HILCFG_MAIL_FROM      the sender, e.g. "Typhoon HIL Configurator <configurator@example.com>". Its domain must be set up in Resend.
//   HILCFG_MAIL_REPLY_TO  optional: where a reply to the email goes
//   HILCFG_MAIL_COPY_TO   optional: an inbox that gets a hidden copy of every email
//   HILCFG_SITE_URL       the configurator's own address. The link in the email always starts with it.
//
// Anyone can send the quote form, so this code must not become a way to mail strangers whatever one likes:
//   - the text of the email is fixed here. From the request it takes only a first name made of letters, and the parts list
//   - a parts line that carries an address or a link is left out
//   - the link is built here from the site's own address; the request only supplies the packed setup after "#setup="
//   - no file is attached. The PDF is made in the visitor's browser, so the server could not check a file it is handed;
//     the PDF button only opens the setup with "&pdf" at the end, and the page makes the PDF there (app/src/pdflink.js)
//   - quote.php limits how many emails go to one address and how many go out in a day
//
// This server's PHP has curl_exec switched off (php.ini disable_functions), so the request to Resend is written
// to a plain TLS connection. The certificate is checked.
declare(strict_types=1);

const MAIL_GROUPS = ['HIL devices', 'Interface', 'HIL Compatible® devices', 'Cables and accessories', 'Rack and extras', 'Software, included'];
const MAIL_SOFTWARE = 'Software and licenses are not listed here. Typhoon HIL will confirm them with your quote.';   // under a list without the group 'Software, included'; the words are the ones of app/src/parts.js
const MAIL_MAX_LINES = 300;
const MAIL_MAX_SETUP = 8000;   // characters of the packed setup in the link; a longer one is left out of the email

/** The mail settings, or null when email is not set up on this site. */
function mail_settings(): ?array {
  $key = opt('HILCFG_RESEND_KEY');
  $from = opt('HILCFG_MAIL_FROM');
  if ($key === '' || $from === '') return null;
  return ['key' => $key, 'from' => $from, 'reply_to' => opt('HILCFG_MAIL_REPLY_TO'), 'copy_to' => opt('HILCFG_MAIL_COPY_TO')];
}

/** Addresses that never get mail: the names kept for tests and examples. */
function mail_is_test_address(string $email): bool {
  $domain = strtolower((string) substr(strrchr($email, '@') ?: '', 1));
  return (bool) preg_match('/^(example\.(com|org|net)|.*\.(test|example|invalid|localhost))$/D', $domain);
}

/** One line of plain text: no control characters, single spaces, at most $max characters. */
function mail_line(mixed $v, int $max): string {
  if (!is_string($v) && !is_int($v) && !is_float($v)) return '';
  $s = preg_replace('/[\p{C}\s]+/u', ' ', (string) $v) ?? '';
  return mb_substr(trim($s), 0, $max);
}

/** Text that a mail program would turn into a link or an address. */
function mail_has_link(string $s): bool {
  return (bool) preg_match('~://|https?:|www\.|@|\.(com|net|org|io|ru|cn|info|biz|xyz|top|link|click)\b~i', $s);
}

/** The first name for the greeting, or '' when it is anything but a plain name. */
function mail_first_name(?string $first): string {
  $s = mail_line($first, 40);
  return preg_match('/^\p{L}[\p{L}\p{M} .\'’-]*$/Du', $s) ? $s : '';
}

/**
 * The parts list of the request, cleaned for the email: [[group, [[part, name, qty, included, own], ...]], ...]. own: something the visitor brings, so it has no number.
 * Only the groups the configurator knows, plain text, a bounded number of lines.
 */
function mail_parts(mixed $parts): array {
  $out = [];
  $n = 0;
  foreach (is_array($parts) ? $parts : [] as $g) {
    $group = $g instanceof stdClass ? mail_line($g->group ?? null, 60) : '';
    if ($group === 'HIL compatibles') $group = 'HIL Compatible® devices';   // a page opened before the group got its official name
    if ($group === 'Rack and third-party') $group = 'Rack and extras';           // the same, for the group's earlier name
    if (!in_array($group, MAIL_GROUPS, true) || !is_array($g->lines ?? null)) continue;
    $lines = [];
    foreach ($g->lines as $l) {
      if (!$l instanceof stdClass || $n >= MAIL_MAX_LINES) continue;
      $name = mail_line($l->name ?? null, 160);
      $part = mail_line($l->part ?? null, 40);
      $qty = is_int($l->qty ?? null) ? $l->qty : 0;
      if ($name === '' || $qty < 1 || $qty > 9999 || mail_has_link($name) || mail_has_link($part)) continue;
      $lines[] = [$part, $name, $qty, ($l->included ?? null) === true, !empty($l->own)];
      $n++;
    }
    if ($lines) $out[] = [$group, $lines];
  }
  return $out;
}

/** The address that opens the setup again: the site's own address plus the packed setup taken from the visitor's link. */
function mail_setup_link(mixed $link): ?string {
  $site = opt('HILCFG_SITE_URL');
  if ($site === '' || !is_string($link)) return null;
  if (!preg_match('~#setup=([01]\.[A-Za-z0-9_-]{1,' . MAIL_MAX_SETUP . '})$~D', $link, $m)) return null;
  return rtrim($site, '/') . '/#setup=' . $m[1];
}

/** The email itself. $academic: a university's request, so its PDF is made for one. -> ['subject' => ..., 'html' => ..., 'text' => ...] */
function quote_email(string $first, array $parts, ?string $link, bool $academic = false): array {
  $pdf = $link ? $link . ($academic ? '&pdf=academic' : '&pdf') : null;
  $e = fn (string $s): string => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
  $hello = $first !== '' ? "Hello $first," : 'Hello,';
  $thanks = 'Thank you for your quote request. A Typhoon HIL engineer will check your setup and reply by email.';
  $font = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif";

  $rows = '';
  $text = "$hello\n\n$thanks\n";
  if ($link) $text .= "\nOpen your setup in 3D:\n$link\n\nDownload your PDF:\n$pdf\n";
  $text .= "\nYour parts list\n";
  foreach ($parts as [$group, $lines]) {
    $rows .= '<tr><td colspan="3" style="padding:14px 8px 6px;font-weight:bold;border-bottom:2px solid #222222">' . $e($group) . '</td></tr>';
    $text .= "\n$group\n";
    foreach ($lines as [$part, $name, $qty, $included, $own]) {
      $label = $name . ($own && !str_contains($name, 'not included') ? ' - not included' : ($included ? ' (included)' : ''));
      $rows .= '<tr>'
        . '<td style="padding:6px 8px;border-bottom:1px solid #e3e3e3;color:#666666;white-space:nowrap;vertical-align:top">' . $e($part !== '' ? $part : '–') . '</td>'
        . '<td style="padding:6px 8px;border-bottom:1px solid #e3e3e3;vertical-align:top">' . $e($label) . '</td>'
        . '<td style="padding:6px 8px;border-bottom:1px solid #e3e3e3;text-align:right;vertical-align:top">' . ($own ? '–' : $qty) . '</td></tr>';
      $text .= '  ' . ($own ? '-' : "$qty x") . " $label" . ($part !== '' ? " [$part]" : '') . "\n";
    }
  }
  $software = $parts && !in_array('Software, included', array_column($parts, 0), true) ? MAIL_SOFTWARE : '';
  if ($software !== '') $text .= "\n$software\n";
  $note = 'This is a summary of your configuration, not an offer.';
  $text .= "\n$note\n\nTyphoon HIL\n";

  $button = $link ? '<p style="margin:24px 0"><a href="' . $e($link) . '" style="display:inline-block;background:#e90c17;color:#ffffff;'
    . 'text-decoration:none;font-weight:bold;padding:13px 22px;margin:0 10px 10px 0">Open your setup in 3D</a>'
    . '<a href="' . $e($pdf) . '" style="display:inline-block;background:#e6e7e8;color:#414042;'
    . 'text-decoration:none;font-weight:bold;padding:13px 22px;margin:0 0 10px">Download your PDF</a></p>' : '';
  $table = $rows === '' ? '' : '<h2 style="font-size:18px;margin:28px 0 4px">Your parts list</h2>'
    . '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:14px;line-height:1.4">'
    . '<tr><th align="left" style="padding:8px;font-size:12px;color:#666666;font-weight:normal">Part no.</th>'
    . '<th align="left" style="padding:8px;font-size:12px;color:#666666;font-weight:normal">Name</th>'
    . '<th align="right" style="padding:8px;font-size:12px;color:#666666;font-weight:normal">Qty</th></tr>' . $rows . '</table>'
    . ($software === '' ? '' : '<p style="margin:12px 8px 0;font-size:13px;color:#666666">' . $e($software) . '</p>');
  $html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    . '<body style="margin:0;padding:0;background:#f2f3f5">'
    . '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f2f3f5"><tr><td align="center" style="padding:24px 12px">'
    . '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:640px;background:#ffffff;' . $font . ';color:#222222;font-size:16px;line-height:1.5">'
    . '<tr><td style="padding:22px 28px;border-bottom:4px solid #e90c17;font-size:20px;font-weight:bold">Typhoon HIL <span style="font-weight:normal;color:#666666">Configurator</span></td></tr>'
    . '<tr><td style="padding:26px 28px 30px">'
    . '<p style="margin:0 0 14px">' . $e($hello) . '</p><p style="margin:0">' . $e($thanks) . '</p>'
    . $button . $table
    . '<p style="margin:26px 0 0;font-size:13px;color:#666666">' . $e($note) . '</p>'
    . '</td></tr>'
    . '<tr><td style="padding:16px 28px;background:#fafafa;font-size:13px;color:#666666">Typhoon HIL</td></tr>'
    . '</table></td></tr></table></body></html>';
  return ['subject' => 'Your Typhoon HIL setup: we got your quote request', 'html' => $html, 'text' => $text];
}

/**
 * POST a JSON body to an HTTPS address and read the answer. -> ['status' => int, 'body' => string]; status 0: no answer.
 * Written by hand because curl_exec is switched off here. One request, then the connection closes.
 */
function https_post_json(string $host, string $path, array $headers, string $json, int $seconds = 8): array {
  $none = ['status' => 0, 'body' => ''];
  $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $host, 'SNI_enabled' => true]]);
  $s = @stream_socket_client("ssl://$host:443", $no, $why, 5, STREAM_CLIENT_CONNECT, $ctx);
  if (!$s) { error_log("hilcfg mail: no connection to $host: $why"); return $none; }
  stream_set_timeout($s, $seconds);
  $head = "POST $path HTTP/1.1\r\nHost: $host\r\nContent-Type: application/json\r\nContent-Length: " . strlen($json)
    . "\r\nUser-Agent: hil-configurator\r\nAccept: application/json\r\nConnection: close\r\n";
  foreach ($headers as $k => $v) $head .= "$k: " . preg_replace('/[\r\n]+/', ' ', (string) $v) . "\r\n";
  if (@fwrite($s, $head . "\r\n" . $json) === false) { fclose($s); return $none; }
  $raw = (string) @stream_get_contents($s, 200_000);
  fclose($s);
  $cut = strpos($raw, "\r\n\r\n");
  if ($cut === false || !preg_match('~^HTTP/1\.[01] (\d{3})~', $raw, $m)) return $none;
  $body = substr($raw, $cut + 4);
  if (preg_match('/^Transfer-Encoding:\s*chunked/mi', substr($raw, 0, $cut))) {
    // "chunked" answer: each piece comes after a line with its length in hex
    $out = '';
    for ($p = 0; ($nl = strpos($body, "\r\n", $p)) !== false;) {
      $len = hexdec(trim(substr($body, $p, $nl - $p)));
      if ($len <= 0) break;
      $out .= substr($body, $nl + 2, (int) $len);
      $p = $nl + 2 + (int) $len + 2;
    }
    $body = $out;
  }
  return ['status' => (int) $m[1], 'body' => $body];
}

/** Send the quote email to $to. $ref makes a repeat of the same request harmless. -> true when Resend took it. */
function send_quote_email(array $cfg, string $to, array $mail, string $ref): bool {
  $msg = ['from' => $cfg['from'], 'to' => [$to], 'subject' => $mail['subject'], 'html' => $mail['html'], 'text' => $mail['text']];
  if ($cfg['reply_to'] !== '') $msg['reply_to'] = [$cfg['reply_to']];
  if ($cfg['copy_to'] !== '') $msg['bcc'] = [$cfg['copy_to']];
  $json = json_encode($msg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
  $r = https_post_json('api.resend.com', '/emails', ['Authorization' => 'Bearer ' . $cfg['key'], 'Idempotency-Key' => $ref], (string) $json);
  if ($r['status'] >= 200 && $r['status'] < 300) return true;
  error_log('hilcfg mail: Resend answered ' . $r['status'] . ' ' . substr($r['body'], 0, 300));
  return false;
}
