alter table public.products add column if not exists workshop_id uuid references public.workshops(id);
alter table public.products add column if not exists is_weighted boolean not null default false;
alter table public.products add column if not exists exclude_discounts boolean not null default false;
alter table public.products add column if not exists tax_rate numeric(5,2) not null default 0 check(tax_rate between 0 and 100);
alter table public.products add column if not exists tax_name text not null default 'НДС';
alter table public.customers add column if not exists marketing_consent boolean not null default false;
alter table public.customers add column if not exists active boolean not null default true;
alter table public.customers add column if not exists email text;
alter table public.customers add column if not exists notes text;
alter table public.customers add column if not exists company_name text;
alter table public.customers add column if not exists tax_id text;
alter table public.customers add column if not exists address text;
alter table public.sale_items add column if not exists bill_discount bigint not null default 0;
alter table public.sale_items add column if not exists tax_rate numeric(5,2) not null default 0;
alter table public.sale_items add column if not exists tax_name text not null default 'НДС';
alter table public.sale_items add column if not exists tax_amount bigint not null default 0;
alter table public.sale_items add column if not exists excluded_from_discounts boolean not null default false;
alter table public.sales add column if not exists receipt_metadata jsonb not null default '{}'::jsonb;

create or replace function public.receipt_snapshot(p_org uuid,p_location uuid,p_customer uuid) returns jsonb
language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('organization',jsonb_build_object('name',o.name,'currency',o.currency),
 'location',(select jsonb_build_object('name',l.name,'address',l.address) from locations l where l.id=p_location and l.organization_id=p_org),
 'customer',(select jsonb_build_object('name',c.name,'phone',c.phone,'company_name',c.company_name,'tax_id',c.tax_id,'address',c.address) from customers c where c.id=p_customer and c.organization_id=p_org),
 'settings',coalesce((select receipt from organization_settings where organization_id=p_org),'{}')) from organizations o where o.id=p_org;
$$;
revoke all on function public.receipt_snapshot(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.receipt_snapshot(uuid,uuid,uuid) to service_role;

do $$ declare f text;
begin
 select pg_get_functiondef('public.save_product_catalog_atomic(uuid,uuid,jsonb)'::regprocedure) into f;
 if position('workshop_id' in f)=0 then
 f:=replace(f,'return to_jsonb(result);', $patch$
 if result.parent_product_id is null then
  if p_values ? 'workshop_id' and p_values->>'workshop_id' is not null and not exists(select 1 from workshops where id=(p_values->>'workshop_id')::uuid and organization_id=p_org) then raise exception 'Цех не принадлежит фирме'; end if;
  update products set workshop_id=case when p_values ? 'workshop_id' then (p_values->>'workshop_id')::uuid else workshop_id end,
   is_weighted=coalesce((p_values->>'is_weighted')::boolean,is_weighted),exclude_discounts=coalesce((p_values->>'exclude_discounts')::boolean,exclude_discounts),
   tax_rate=coalesce((p_values->>'tax_rate')::numeric,tax_rate),tax_name=coalesce(nullif(btrim(p_values->>'tax_name'),''),tax_name)
  where id=result.id returning * into result;
  update products set workshop_id=result.workshop_id,is_weighted=result.is_weighted,exclude_discounts=result.exclude_discounts,tax_rate=result.tax_rate,tax_name=result.tax_name where organization_id=p_org and parent_product_id=result.id;
 else
  select * into parent from products where id=result.parent_product_id and organization_id=p_org;
  update products set workshop_id=parent.workshop_id,is_weighted=parent.is_weighted,exclude_discounts=parent.exclude_discounts,tax_rate=parent.tax_rate,tax_name=parent.tax_name where id=result.id returning * into result;
 end if;
 return to_jsonb(result);
 $patch$);
 execute f;
 end if;

 select pg_get_functiondef('public.create_sale_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid)'::regprocedure) into f;
 if position('eligible_total' in f)=0 then
 f:=replace(f,'where id=p_customer and organization_id=p_org)', 'where id=p_customer and organization_id=p_org and active)');
 f:=replace(f,'declare sid uuid;','declare eligible_total bigint; sid uuid;');
 f:=replace(f,'if jsonb_typeof(coalesce(item->''modifier_ids''', 'if not prod.is_weighted and qty<>trunc(qty) then raise exception ''Для дробного количества включите весовой товар''; end if; if prod.exclude_discounts and disc>0 then raise exception ''Товар исключён из скидок''; end if; if jsonb_typeof(coalesce(item->''modifier_ids''');
 f:=replace(f,'if coalesce(p_discount,0)<0', 'select coalesce(sum(si.line_total),0) into eligible_total from sale_items si join products p on p.id=si.product_id where si.sale_id=sid and not p.exclude_discounts; if coalesce(p_discount,0)>eligible_total then raise exception ''Скидка превышает стоимость доступных для скидки позиций''; end if; if coalesce(p_discount,0)<0');
 f:=replace(f,'public.loyalty_quote(p_org,p_customer,v_subtotal)','public.loyalty_quote(p_org,p_customer,eligible_total)');
 f:=replace(f,'perform private.post_sale_server(sid,p_warehouse,p_actor);', $patch$
 with allocations as (
  select si.id,case when p.exclude_discounts or eligible_total=0 then 0 else floor(si.line_total::numeric*p_discount/eligible_total)::bigint end base,
   case when p.exclude_discounts or eligible_total=0 then 0 else si.line_total::numeric*p_discount/eligible_total-floor(si.line_total::numeric*p_discount/eligible_total) end fraction,
   p.exclude_discounts,p.tax_rate,p.tax_name from sale_items si join products p on p.id=si.product_id where si.sale_id=sid
 ), ranked as(select *,row_number() over(order by exclude_discounts,fraction desc,id) rn,sum(base) over() base_sum from allocations)
 update sale_items si set bill_discount=r.base+case when not r.exclude_discounts and r.rn<=p_discount-r.base_sum then 1 else 0 end,
  tax_rate=r.tax_rate,tax_name=r.tax_name,excluded_from_discounts=r.exclude_discounts from ranked r where si.id=r.id;
 update sale_items set tax_amount=round((line_total-bill_discount)::numeric*tax_rate/(100+tax_rate)) where sale_id=sid;
 update sales set receipt_metadata=public.receipt_snapshot(p_org,p_location,p_customer) where id=sid;
 perform private.post_sale_server(sid,p_warehouse,p_actor);
 $patch$);
 execute f;
 end if;
end $$;

create or replace function public.customers_bulk_atomic(p_org uuid,p_ids uuid[],p_action text,p_group uuid,p_actor uuid) returns integer
language plpgsql security invoker set search_path=public as $$
declare total integer;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 total:=cardinality(p_ids);
 if total<1 or total>500 or (select count(*) from customers where organization_id=p_org and id=any(p_ids))<>total then raise exception 'Проверьте список клиентов'; end if;
 if p_action in('group_add','group_remove') then
  if not exists(select 1 from customer_groups where organization_id=p_org and id=p_group and active) then raise exception 'Группа не найдена'; end if;
  if p_action='group_add' then insert into customer_group_members(organization_id,group_id,customer_id,automatic) select p_org,p_group,id,false from customers where organization_id=p_org and id=any(p_ids) on conflict(group_id,customer_id) do update set automatic=false;
  else delete from customer_group_members where organization_id=p_org and group_id=p_group and customer_id=any(p_ids); end if;
 elsif p_action in('archive','restore') then update customers set active=(p_action='restore') where organization_id=p_org and id=any(p_ids);
 else raise exception 'Неизвестное действие'; end if;
 insert into audit_logs(organization_id,user_id,action,entity_type,details) values(p_org,p_actor,'customers.bulk','customers',jsonb_build_object('action',p_action,'ids',p_ids,'group',p_group));
 return total;
end $$;
revoke all on function public.customers_bulk_atomic(uuid,uuid[],text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.customers_bulk_atomic(uuid,uuid[],text,uuid,uuid) to service_role;
notify pgrst,'reload schema';
