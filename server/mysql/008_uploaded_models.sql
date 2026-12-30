-- 3D models an admin uploaded in the admin panel. The app's own models are files; these live here, so no folder has to be opened for writing.
-- Run once, after 007. Running it again changes nothing.

CREATE TABLE IF NOT EXISTS hilcfg_models (
  id         VARCHAR(121) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,   -- "up-…". A product names it in its model column
  name       VARCHAR(120) NOT NULL,                     -- as the admin panel lists it
  info       JSON NOT NULL,                             -- size, height, how it stands and where its connectors are: what a description file says of the app's own models
  file       MEDIUMBLOB NOT NULL,                       -- the GLB file, gzip-squeezed
  picture    MEDIUMBLOB NOT NULL,                       -- the small WebP picture for the lists
  version    CHAR(10) CHARACTER SET ascii NOT NULL,     -- fingerprint of file and picture. It stands in their address, so browsers may keep them for a year
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by VARCHAR(200) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
