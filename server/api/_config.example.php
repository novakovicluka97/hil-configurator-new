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
  // The email to the visitor after a quote request (see _mail.php). Leave the key empty and no email is sent.
  'HILCFG_RESEND_KEY' => '',       // API key of the Resend account
  'HILCFG_MAIL_FROM' => '',        // sender, e.g. 'Typhoon HIL Configurator <configurator@example.com>'; its domain must be set up in Resend
  'HILCFG_MAIL_REPLY_TO' => '',    // optional: where a reply goes
  'HILCFG_MAIL_COPY_TO' => '',     // optional: an inbox that gets a hidden copy of every email
  'HILCFG_SITE_URL' => '',         // the configurator's own address; the link in the email starts with it
];
