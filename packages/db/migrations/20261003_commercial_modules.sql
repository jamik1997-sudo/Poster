create table if not exists public.payroll_entries (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade, period_start date not null, period_end date not null,
  base_salary bigint not null default 0 check (base_salary>=0), bonus bigint not null default 0 check (bonus>=0),
  deductions bigint not null default 0 check (deductions>=0), status text not null default 'draft' check (status in ('draft','approved','paid')),
  paid_at timestamptz, created_by uuid references auth.users(id), created_at timestamptz not null default now(), check(period_end>=period_start)
);
create index if not exists payroll_entries_org_period_idx on public.payroll_entries(organization_id,period_start,period_end);

create table if not exists public.gift_certificates (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null, initial_balance bigint not null check(initial_balance>0), current_balance bigint not null check(current_balance>=0),
  expires_at timestamptz, active boolean not null default true, customer_id uuid references public.customers(id) on delete set null,
  created_by uuid references auth.users(id), created_at timestamptz not null default now(), unique(organization_id,code)
);
create index if not exists gift_certificates_org_active_idx on public.gift_certificates(organization_id,active);

create table if not exists public.finance_categories (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null, kind text not null check(kind in ('income','expense')), active boolean not null default true,
  created_at timestamptz not null default now(), unique(organization_id,name,kind)
);

create table if not exists public.register_devices (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  register_id uuid not null references public.registers(id) on delete cascade, name text not null,
  device_type text not null check(device_type in ('printer','scanner','cash_drawer')),
  connection_type text not null check(connection_type in ('system','usb','network','bluetooth')),
  settings jsonb not null default '{}'::jsonb, active boolean not null default true, created_at timestamptz not null default now()
);
create index if not exists register_devices_org_register_idx on public.register_devices(organization_id,register_id);

alter table public.production_docs add column if not exists operation_type text not null default 'production';
alter table public.production_docs add column if not exists source_product_id uuid references public.products(id) on delete restrict;
alter table public.production_docs add column if not exists source_quantity numeric;
alter table public.production_docs add column if not exists note text;

alter table public.payroll_entries enable row level security;
alter table public.gift_certificates enable row level security;
alter table public.finance_categories enable row level security;
alter table public.register_devices enable row level security;
revoke all on public.payroll_entries,public.gift_certificates,public.finance_categories,public.register_devices from anon,authenticated;
grant all on public.payroll_entries,public.gift_certificates,public.finance_categories,public.register_devices to service_role;

create or replace function private.post_conversion_atomic(p_org uuid,p_warehouse uuid,p_source uuid,p_source_qty numeric,p_product uuid,p_quantity numeric,p_type text,p_note text,p_actor uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_doc uuid; v_available numeric; v_source_cost bigint; v_output_cost bigint;
begin
  if p_type not in ('packing','reprocessing') or p_source_qty<=0 or p_quantity<=0 or p_source=p_product then raise exception 'invalid conversion'; end if;
  if not exists(select 1 from warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
  if (select count(*) from products where id in (p_source,p_product) and organization_id=p_org and active)<>2 then raise exception 'invalid products'; end if;
  select quantity into v_available from stock_balances where warehouse_id=p_warehouse and product_id=p_source for update;
  if coalesce(v_available,0)<p_source_qty then raise exception 'insufficient stock'; end if;
  select cost into v_source_cost from products where id=p_source;
  v_output_cost=round(v_source_cost*p_source_qty/p_quantity);
  insert into production_docs(organization_id,warehouse_id,product_id,quantity,operation_type,source_product_id,source_quantity,note,created_by)
  values(p_org,p_warehouse,p_product,p_quantity,p_type,p_source,p_source_qty,p_note,p_actor) returning id into v_doc;
  update stock_balances set quantity=quantity-p_source_qty,updated_at=now() where warehouse_id=p_warehouse and product_id=p_source;
  insert into stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,p_product,p_quantity)
  on conflict(warehouse_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now();
  update products set cost=v_output_cost where id=p_product and organization_id=p_org;
  insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
  values(p_org,p_warehouse,p_source,p_type||'_out',-p_source_qty,v_source_cost,'production_doc',v_doc,p_note,p_actor),
        (p_org,p_warehouse,p_product,p_type||'_in',p_quantity,v_output_cost,'production_doc',v_doc,p_note,p_actor);
  return v_doc;
end $$;
revoke all on function private.post_conversion_atomic(uuid,uuid,uuid,numeric,uuid,numeric,text,text,uuid) from public,anon,authenticated;
grant execute on function private.post_conversion_atomic(uuid,uuid,uuid,numeric,uuid,numeric,text,text,uuid) to service_role;

create or replace function private.create_sale_with_certificate_atomic(p_org uuid,p_location uuid,p_warehouse uuid,p_shift uuid,p_customer uuid,p_discount bigint,p_lines jsonb,p_certificate uuid,p_actor uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_sale uuid; v_total bigint; v_balance bigint; v_item jsonb; v_price bigint; v_qty numeric; v_line_discount bigint;
begin
  select current_balance into v_balance from gift_certificates where id=p_certificate and organization_id=p_org and active and (expires_at is null or expires_at>=now()) for update;
  if v_balance is null then raise exception 'certificate unavailable'; end if;
  v_total:=0;
  for v_item in select * from jsonb_array_elements(p_lines) loop
    select price into v_price from products where id=(v_item->>'product_id')::uuid and organization_id=p_org and active;
    if v_price is null then raise exception 'invalid product'; end if;
    v_qty=(v_item->>'quantity')::numeric; v_line_discount=coalesce((v_item->>'discount')::bigint,0);
    v_total:=v_total+round(v_qty*v_price)-v_line_discount;
  end loop;
  v_total:=greatest(0,v_total-coalesce(p_discount,0));
  if v_balance<v_total then raise exception 'certificate balance insufficient'; end if;
  v_sale:=public.create_sale_atomic(p_org,p_location,p_warehouse,p_shift,p_customer,p_discount,p_lines,jsonb_build_array(jsonb_build_object('method','other','amount',v_total)),p_actor);
  update gift_certificates set current_balance=current_balance-v_total,active=(current_balance-v_total)>0 where id=p_certificate;
  return v_sale;
end $$;
revoke all on function private.create_sale_with_certificate_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function private.create_sale_with_certificate_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid) to service_role;
