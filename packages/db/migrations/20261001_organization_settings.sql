create table if not exists public.organization_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  orders jsonb not null default '{"auto_accept":false,"order_prefix":"","default_source":"pos"}'::jsonb,
  delivery jsonb not null default '{"enabled":false,"minimum_order":0,"delivery_fee":0,"radius_km":0}'::jsonb,
  security jsonb not null default '{"require_manager_pin_for_refund":true,"idle_timeout_minutes":30,"require_strong_password":true}'::jsonb,
  receipt jsonb not null default '{"paper_width":80,"show_logo":true,"footer":"Спасибо за покупку!","print_automatically":true}'::jsonb,
  company jsonb not null default '{"timezone":"Asia/Tashkent","currency":"UZS","language":"ru","legal_name":"","tax_id":"","address":"","phone":"","logo_url":""}'::jsonb,
  cash jsonb not null default '{"require_shift":true,"allow_offline":true,"open_drawer_after_payment":false,"print_receipt_automatically":true,"round_totals":false}'::jsonb,
  administration jsonb not null default '{"allow_negative_stock":false,"allow_cashier_price_edit":false,"production_on_sale":true,"fiscalization_enabled":false,"require_comment_for_cancellation":true}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.organization_settings enable row level security;
revoke all on public.organization_settings from public,anon,authenticated;
grant select,insert,update,delete on public.organization_settings to service_role;
insert into public.organization_settings(organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;

