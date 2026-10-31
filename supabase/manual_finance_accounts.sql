create table if not exists public.finance_accounts(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check(length(btrim(name)) between 1 and 120),
 account_type text not null default 'cash' check(account_type in ('cash','bank')),
 opening_balance bigint not null default 0,
 active boolean not null default true,
 created_at timestamptz not null default now(),
 unique(organization_id,id)
);
create unique index if not exists finance_accounts_name_unique on public.finance_accounts(organization_id,lower(btrim(name)));
alter table public.finance_accounts enable row level security;
revoke all on public.finance_accounts from public,anon,authenticated;
grant all on public.finance_accounts to service_role;
alter table public.cash_movements add column if not exists account_id uuid;
alter table public.cash_movements add constraint cash_movements_finance_account_org_fk foreign key(organization_id,account_id) references public.finance_accounts(organization_id,id);
create index if not exists cash_movements_account_idx on public.cash_movements(organization_id,account_id);
do $$ declare f text; begin
 select pg_get_functiondef('public.platform_clear_business_data(uuid,uuid,text,boolean)'::regprocedure) into f;
 f:=replace(f,'''finance_categories'',''workshops''','''finance_categories'',''finance_accounts'',''workshops''');
 f:=replace(f,'delete from finance_categories where organization_id=p_org;','delete from finance_categories where organization_id=p_org; delete from finance_accounts where organization_id=p_org;');
 execute f;
end $$;