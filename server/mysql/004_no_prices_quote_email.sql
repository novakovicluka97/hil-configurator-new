-- The configurator has no prices, and a visitor gets an email after a quote request.
-- Run once, after 003. A second run stops at "Can't DROP COLUMN", which is harmless.

DROP TABLE IF EXISTS hilcfg_prices;

ALTER TABLE hilcfg_quotes
  DROP COLUMN pricing,
  DROP COLUMN currency,
  ADD COLUMN email_state VARCHAR(20) NULL AFTER config,    -- the email to the visitor: sent, failed, limit (too many), skipped (a test address), off (email not set up)
  ADD COLUMN sender_hash CHAR(16) NULL AFTER email_state,  -- keyed hash of the sender's internet address, for the hourly limit. Never the address itself; wiped after a day.
  ADD KEY hilcfg_quotes_sender (sender_hash, created_at),
  ADD KEY hilcfg_quotes_email (email, created_at);
