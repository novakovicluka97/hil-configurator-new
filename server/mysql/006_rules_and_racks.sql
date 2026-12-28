-- An admin says what works with what, and gives racks their size.
-- Run once, after 005. A second run stops at "Duplicate column name", which is harmless.

ALTER TABLE hilcfg_products
  ADD COLUMN specs JSON NULL AFTER model;   -- only what differs from the app's own rules: {"hils": {"hil606": false}, "controllers": {...}, "rows": 1, "rack": {"units": 47, "width": 80, "depth": 100}}

-- Which HIL devices can be paralleled ("Connects with"). One row per pair whose rule an admin changed. first_id comes first in the alphabet.
CREATE TABLE IF NOT EXISTS hilcfg_hil_pairs (
  first_id   VARCHAR(121) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  second_id  VARCHAR(121) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  allowed    TINYINT(1) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by VARCHAR(200) NULL,
  PRIMARY KEY (first_id, second_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
