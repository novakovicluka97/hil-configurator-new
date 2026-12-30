-- The ready-made racks: an admin can change them, add more and choose which one the page opens with.
-- Run once, after 006. Running it again changes nothing.

CREATE TABLE IF NOT EXISTS hilcfg_racks (
  id         VARCHAR(121) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,   -- one of the app's own (READY in app/src/readyracks.js), or "added-…"
  name       VARCHAR(60) NULL,                          -- null: the app's own name
  config     MEDIUMTEXT NULL,                           -- the setup as JSON text. null: the app's own. Not a JSON column: that would change the order of the fields, and the app compares setups as text
  visible    TINYINT(1) NOT NULL DEFAULT 1,
  is_start   TINYINT(1) NOT NULL DEFAULT 0,             -- 1: the page opens with it. No row has it: the sample rack
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by VARCHAR(200) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
