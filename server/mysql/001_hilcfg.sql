-- HIL Configurator tables for MySQL 8.0 (Typhoon's server).
-- Only the PHP routes read them, and they check the viewer's role first.
-- Times are stored in UTC. Product ids compare exactly (upper and lower case differ), as in the catalogue.

CREATE TABLE IF NOT EXISTS hilcfg_products (
  id          VARCHAR(121) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,  -- catalogue product id (packed/catalog.json)
  name        TEXT NULL,                           -- null: keep the catalogue name
  description TEXT NULL,                           -- null: keep the catalogue description
  visible     TINYINT(1) NOT NULL DEFAULT 1,
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by  VARCHAR(255) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hilcfg_prices (
  product_id  VARCHAR(121) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  `list`      JSON NOT NULL,                       -- {"EUR": 2000, "USD": 2300, "CHF": 2000}; {} means "on request"
  academic    JSON NULL,                           -- academic price, same shape, or null
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by  VARCHAR(255) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hilcfg_quotes (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  name        VARCHAR(120) NOT NULL,
  email       VARCHAR(200) NOT NULL,
  company     VARCHAR(200) NULL,
  country     VARCHAR(80) NULL,
  message     TEXT NULL,
  vertical    VARCHAR(60) NULL,                    -- the customer's application area
  pricing     VARCHAR(20) NULL,                    -- 'commercial' or 'academic'
  currency    VARCHAR(3) NULL,
  parts       JSON NULL,                           -- parts list without prices
  config      JSON NULL,                           -- the rack configuration
  viewer_role VARCHAR(20) NULL,
  KEY hilcfg_quotes_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
