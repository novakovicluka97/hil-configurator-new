-- An admin can change the type and the 3D model of every product, not only of the ones they added.
-- Run once, after 004. A second run stops at "Duplicate column name", which is harmless.

ALTER TABLE hilcfg_products
  ADD COLUMN kind  VARCHAR(40)  NULL AFTER sku,    -- null: the catalogue's own type. Else one of PRODUCT_KINDS in api/admin/products.php
  ADD COLUMN model VARCHAR(121) NULL AFTER kind;   -- null: the catalogue's own 3D model. Else a model id (packed/models.index.json), "none", or "box:<rack units>:<colour>"
-- sku is now used for catalogue products too: null keeps the catalogue's own part number.
-- look: products added from now on store only {"name": "..."}. Rows from before keep {"box": ...} or {"base": ...}, and the app still reads them.
