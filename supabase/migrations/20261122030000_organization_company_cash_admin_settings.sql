alter table public.organization_settings
  add column if not exists company jsonb not null default '{"timezone":"Asia/Tashkent","currency":"UZS","language":"ru","legal_name":"","tax_id":"","address":"","phone":"","logo_url":""}'::jsonb,
  add column if not exists cash jsonb not null default '{"require_shift":true,"allow_offline":true,"open_drawer_after_payment":false,"print_receipt_automatically":true,"round_totals":false}'::jsonb,
  add column if not exists administration jsonb not null default '{"allow_negative_stock":false,"allow_cashier_price_edit":false,"production_on_sale":true,"fiscalization_enabled":false,"require_comment_for_cancellation":true}'::jsonb;

comment on column public.organization_settings.company is 'Company identity, locale and timezone settings';
comment on column public.organization_settings.cash is 'POS and cash shift behavior';
comment on column public.organization_settings.administration is 'Administrative controls for stock and sales';
