-- HIL Configurator tables. All names start with hilcfg_ because the mockup shares a Supabase project.
-- Row level security is on and there are NO policies: the browser's anon key can read nothing.
-- Only the app's server functions (service role key) touch these tables, and they check the role.

create table if not exists public.hilcfg_products (
  id          text primary key,            -- catalogue product id (packed/catalog.json)
  name        text,                        -- null: keep the catalogue name
  description text,                        -- null: keep the catalogue description
  visible     boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

create table if not exists public.hilcfg_prices (
  product_id  text primary key,
  list        jsonb not null default '{}'::jsonb,   -- {"EUR": 2000, "USD": 2300, "CHF": 2000}
  academic    jsonb,                                -- academic price, same shape, or null
  updated_at  timestamptz not null default now(),
  updated_by  text
);

create table if not exists public.hilcfg_quotes (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  name        text not null,
  email       text not null,
  company     text,
  country     text,
  message     text,
  pricing     text,                                 -- 'commercial' or 'academic'
  currency    text,
  parts       jsonb,                                -- parts list without prices
  config      jsonb,                                -- the rack configuration
  viewer_role text
);

alter table public.hilcfg_products enable row level security;
alter table public.hilcfg_prices   enable row level security;
alter table public.hilcfg_quotes   enable row level security;
