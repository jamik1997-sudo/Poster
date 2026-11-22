create table if not exists public.customer_bonus_adjustments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount bigint not null check (amount <> 0),
  balance_after bigint not null check (balance_after >= 0),
  reason text not null check (char_length(btrim(reason)) between 2 and 500),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists customer_bonus_adjustments_customer_idx
  on public.customer_bonus_adjustments (organization_id, customer_id, created_at desc);

alter table public.customer_bonus_adjustments enable row level security;
revoke all on public.customer_bonus_adjustments from public, anon, authenticated;
grant all on public.customer_bonus_adjustments to service_role;

create or replace function public.adjust_customer_bonus(
  p_org uuid,
  p_customer uuid,
  p_amount bigint,
  p_reason text,
  p_actor uuid
) returns public.customer_bonus_adjustments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_customer public.customers%rowtype;
  v_adjustment public.customer_bonus_adjustments%rowtype;
begin
  if p_amount = 0 then raise exception 'AMOUNT_ZERO'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 2 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (
    select 1 from public.memberships
    where organization_id = p_org and user_id = p_actor and active
      and role in ('owner','admin','manager')
  ) then raise exception 'FORBIDDEN'; end if;

  select * into v_customer from public.customers
  where id = p_customer and organization_id = p_org for update;
  if not found then raise exception 'CUSTOMER_NOT_FOUND'; end if;
  if v_customer.bonus_balance + p_amount < 0 then raise exception 'NEGATIVE_BALANCE'; end if;

  update public.customers
  set bonus_balance = bonus_balance + p_amount
  where id = p_customer and organization_id = p_org
  returning * into v_customer;

  insert into public.customer_bonus_adjustments
    (organization_id, customer_id, amount, balance_after, reason, created_by)
  values
    (p_org, p_customer, p_amount, v_customer.bonus_balance, btrim(p_reason), p_actor)
  returning * into v_adjustment;

  insert into public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
  values (p_org, p_actor, 'customer.bonus_adjusted', 'customer', p_customer,
    jsonb_build_object('amount', p_amount, 'balance_after', v_customer.bonus_balance, 'reason', btrim(p_reason)));
  return v_adjustment;
end;
$$;

revoke all on function public.adjust_customer_bonus(uuid,uuid,bigint,text,uuid) from public, anon, authenticated;
grant execute on function public.adjust_customer_bonus(uuid,uuid,bigint,text,uuid) to service_role;
