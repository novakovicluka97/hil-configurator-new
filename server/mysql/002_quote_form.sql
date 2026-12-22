-- The quote form now has the fields of the website's own form: job function and the consent tick.
-- Run once, after 001. Running it a second time stops with "Duplicate column name", which is harmless.

ALTER TABLE hilcfg_quotes
  ADD COLUMN job_function VARCHAR(80) NULL AFTER vertical,   -- "Primary Job Function"
  ADD COLUMN consent      TINYINT(1)  NULL AFTER job_function; -- 1: agreed to receive other communications
