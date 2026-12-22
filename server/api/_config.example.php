<?php
// Settings for the PHP server routes. Copy to one of these places and fill in the values from .env:
//   1. ../../private/hilcfg-config.php  (outside the web folder: preferred, once PHP may read it)
//   2. _config.php next to this file    (inside the web folder: .htaccess blocks it)
// The real file holds secrets. It is never committed.
return [
  'HILCFG_SESSION_SECRET' => '',   // signs the login tokens; a long random string
  'HILCFG_ADMINS' => [],           // admin accounts: 'email' => 'password hash'. The upload script makes the hashes from .env
  'HILCFG_DB_HOST' => 'localhost',
  'HILCFG_DB_NAME' => 'hilcfg',
  'HILCFG_DB_USER' => 'hilcfg_app',
  'HILCFG_DB_PASSWORD' => '',
  'HILCFG_PRICES' => 'off',        // 'on' shows prices to staff and admins (planned for version 2)
];
