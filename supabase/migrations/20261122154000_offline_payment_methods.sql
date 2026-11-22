alter table public.organization_settings
  add column if not exists payment jsonb not null default '{"enabled_methods":["cash","card","mixed"]}'::jsonb;

update public.organization_settings
set payment='{"enabled_methods":["cash","card","mixed"]}'::jsonb;

alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check(method in('cash','card','mixed','other','bonus','click','payme','uzum'));
