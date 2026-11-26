-- Quote requests: the customer's application area, so a request can go to the right sales contact.
alter table public.hilcfg_quotes add column if not exists vertical text;
