alter table public.organization_settings
  add column if not exists payment jsonb not null default '{"enabled_methods":["cash","card","mixed","other"],"online_provider":"none","merchant_id":""}'::jsonb;

alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check(method in('cash','card','mixed','other','bonus','click','payme','uzum'));
