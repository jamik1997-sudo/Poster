-- Commercial hardening and services foundation for Poster POS.

create table if not exists public.membership_locations (
  membership_id uuid not null references public.memberships(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  primary key (membership_id, location_id)
);

create table if not exists public.employee_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','manager','cashier','waiter','storekeeper')),
  location_ids uuid[] not null default '{}',
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  invited_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists employee_invites_pending_email
  on public.employee_invites(organization_id, lower(email)) where accepted_at is null;

create table if not exists public.service_catalog (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  price bigint not null default 0 check (price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.service_staff (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  display_name text not null,
  active boolean not null default true,
  unique (organization_id, membership_id)
);
create table if not exists public.service_staff_catalog (
  staff_id uuid not null references public.service_staff(id) on delete cascade,
  service_id uuid not null references public.service_catalog(id) on delete cascade,
  primary key (staff_id, service_id)
);
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id),
  service_id uuid not null references public.service_catalog(id),
  staff_id uuid not null references public.service_staff(id),
  customer_id uuid references public.customers(id),
  customer_name text not null,
  customer_phone text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','confirmed','in_progress','completed','cancelled','no_show')),
  price bigint not null check (price >= 0),
  sale_id uuid references public.sales(id),
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists appointments_calendar_idx on public.appointments(organization_id, starts_at, ends_at);
create index if not exists appointments_staff_idx on public.appointments(staff_id, starts_at, ends_at);

alter table public.membership_locations enable row level security;
alter table public.employee_invites enable row level security;
alter table public.service_catalog enable row level security;
alter table public.service_staff enable row level security;
alter table public.service_staff_catalog enable row level security;
alter table public.appointments enable row level security;

-- These tables are intentionally backend-only. The service role is used only by FastAPI.
revoke all on public.membership_locations, public.employee_invites, public.service_catalog,
  public.service_staff, public.service_staff_catalog, public.appointments from anon, authenticated;
grant all on public.membership_locations, public.employee_invites, public.service_catalog,
  public.service_staff, public.service_staff_catalog, public.appointments to service_role;

create or replace function public.post_stock_receipt_atomic(p_org uuid,p_warehouse uuid,p_supplier uuid,p_note text,p_items jsonb,p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare did uuid; item jsonb; pid uuid; qty numeric; item_cost bigint;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper')) then raise exception 'forbidden'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
 if p_supplier is not null and not exists(select 1 from public.suppliers where id=p_supplier and organization_id=p_org and active) then raise exception 'invalid supplier'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'empty receipt'; end if;
 insert into public.stock_docs(organization_id,warehouse_id,supplier_id,doc_type,status,note,created_by,posted_at)
 values(p_org,p_warehouse,p_supplier,'receipt','posted',p_note,p_actor,now()) returning id into did;
 for item in select * from jsonb_array_elements(p_items) loop
  pid=(item->>'product_id')::uuid; qty=(item->>'quantity')::numeric; item_cost=coalesce((item->>'unit_cost')::bigint,0);
  if qty<=0 or item_cost<0 or not exists(select 1 from public.products where id=pid and organization_id=p_org and active) then raise exception 'invalid item'; end if;
  insert into public.stock_doc_items(document_id,product_id,quantity,unit_cost) values(did,pid,qty,item_cost);
  insert into public.stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,pid,qty)
    on conflict(warehouse_id,product_id) do update set quantity=public.stock_balances.quantity+excluded.quantity,updated_at=now();
  insert into public.stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by)
    values(p_org,p_warehouse,pid,'receipt',qty,item_cost,'stock_doc',did,p_actor);
  update public.products set cost=item_cost where id=pid and organization_id=p_org;
 end loop;
 insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'stock.receipt.posted','stock_doc',did);
 return did;
end $$;

create or replace function public.sales_summary(p_org uuid,p_from timestamptz,p_to timestamptz)
returns table(revenue bigint,checks bigint,refunds bigint,avg_check numeric,gross_profit numeric)
language sql stable security definer set search_path='' as $$
 with filtered as (
   select id,status,total from public.sales where organization_id=p_org and created_at>=p_from and created_at<p_to
 ), item_profit as (
   select si.sale_id, sum(si.line_total-(si.unit_cost*si.quantity)) as profit
   from public.sale_items si join filtered f on f.id=si.sale_id where f.status='paid' group by si.sale_id
 )
 select coalesce(sum(f.total) filter(where f.status='paid'),0)::bigint,
        count(*) filter(where f.status='paid')::bigint,
        count(*) filter(where f.status='refunded')::bigint,
        coalesce(avg(f.total) filter(where f.status='paid'),0),
        coalesce((select sum(profit) from item_profit),0)
 from filtered f
$$;

create or replace function private.bootstrap_business(p_user uuid,p_name text,p_location text)
returns table(organization_id uuid,location_id uuid,warehouse_id uuid)
language plpgsql security definer set search_path='' as $$
declare o uuid;l uuid;w uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 if exists(select 1 from public.memberships where user_id=p_user and active) then raise exception 'user already belongs to organization'; end if;
 insert into public.organizations(name,trial_ends_at) values(trim(p_name),now()+interval '14 days') returning id into o;
 insert into public.locations(organization_id,name) values(o,trim(p_location)) returning id into l;
 insert into public.warehouses(organization_id,location_id,name) values(o,l,'Основной склад') returning id into w;
 insert into public.memberships(organization_id,user_id,role) values(o,p_user,'owner');
 insert into public.organization_limits(organization_id) values(o) on conflict do nothing;
 insert into public.profiles(id,full_name) values(p_user,'Владелец') on conflict(id) do nothing;
 return query select o,l,w;
end $$;

create or replace function public.save_recipe_atomic(p_org uuid,p_product uuid,p_items jsonb,p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid;x jsonb; ingredient uuid; qty numeric;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager','storekeeper')) then raise exception 'forbidden'; end if;
 if not exists(select 1 from public.products where id=p_product and organization_id=p_org and active) then raise exception 'invalid product'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'empty recipe'; end if;
 select r.id into rid from public.recipes r join public.products p on p.id=r.product_id where r.product_id=p_product and p.organization_id=p_org limit 1;
 if rid is null then insert into public.recipes(product_id,yield_qty) values(p_product,1) returning id into rid; else delete from public.recipe_items where recipe_id=rid; end if;
 for x in select * from jsonb_array_elements(p_items) loop
   ingredient=(x->>'ingredient_id')::uuid; qty=(x->>'quantity')::numeric;
   if ingredient=p_product or qty<=0 or not exists(select 1 from public.products where id=ingredient and organization_id=p_org and active) then raise exception 'invalid ingredient'; end if;
   if exists(select 1 from public.recipe_items where recipe_id=rid and ingredient_id=ingredient) then raise exception 'duplicate ingredient'; end if;
   insert into public.recipe_items(recipe_id,ingredient_id,quantity) values(rid,ingredient,qty);
 end loop;
 return rid;
end $$;

revoke execute on function public.post_stock_receipt_atomic(uuid,uuid,uuid,text,jsonb,uuid) from public,anon,authenticated;
revoke execute on function public.sales_summary(uuid,timestamptz,timestamptz) from public,anon,authenticated;
revoke execute on function public.save_recipe_atomic(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.post_stock_receipt_atomic(uuid,uuid,uuid,text,jsonb,uuid) to service_role;
grant execute on function public.sales_summary(uuid,timestamptz,timestamptz) to service_role;
grant execute on function public.save_recipe_atomic(uuid,uuid,jsonb,uuid) to service_role;
