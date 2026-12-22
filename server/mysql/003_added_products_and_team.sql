-- Products added by an admin, and admin accounts made in the Team tab.
-- Run once, after 002. Running it a second time stops with "Duplicate column name", which is harmless.

ALTER TABLE hilcfg_products
  ADD COLUMN sku  VARCHAR(60) NULL AFTER description,   -- part number of a product an admin added
  ADD COLUMN look JSON NULL AFTER sku;                  -- null: a catalogue product. Else how an added product is drawn:
                                                        -- {"name": "...", "box": {"units": 2, "colour": "graphite"}} or {"name": "...", "base": "<catalogue product id>"}

CREATE TABLE IF NOT EXISTS hilcfg_admins (
  email      VARCHAR(200) NOT NULL PRIMARY KEY,         -- lower case
  pass_hash  VARCHAR(255) NOT NULL,                     -- "pbkdf2-sha256$<rounds>$<salt>$<hash>", never the password
  added_by   VARCHAR(200) NULL,
  added_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen  DATETIME(3) NULL                           -- last sign-in
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
