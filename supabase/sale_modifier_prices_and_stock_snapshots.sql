alter table public.modifiers add column if not exists ingredient_id uuid references public.products(id) on delete restrict;
alter table public.modifiers add column if not exists ingredient_quantity numeric not null default 0 check(ingredient_quantity>=0);
alter table public.sale_items add column if not exists modifiers jsonb not null default '[]'::jsonb;
alter table public.sales add column if not exists certificate_id uuid references public.gift_certificates(id) on delete restrict;

create or replace function public.create_sale_atomic(p_org uuid,p_location uuid,p_warehouse uuid,p_shift uuid,p_customer uuid,p_discount bigint,p_lines jsonb,p_payments jsonb,p_actor uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare sid uuid; item jsonb; pay jsonb; prod products%rowtype; m record; g record; ids uuid[]; snap jsonb; qty numeric; disc bigint; price bigint; line_amount bigint; v_subtotal bigint:=0; v_total bigint; paid bigint:=0; selected_count integer; mid uuid;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager','cashier','seller','waiter')) then raise exception 'Нет доступа';end if;
 perform pg_advisory_xact_lock(hashtext(p_org::text));
 if not exists(select 1 from locations where id=p_location and organization_id=p_org and active) or not exists(select 1 from warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'Неверное заведение или склад';end if;
 if p_shift is not null and not exists(select 1 from shifts where id=p_shift and organization_id=p_org and location_id=p_location and status='open') then raise exception 'Неверная смена';end if;
 if p_customer is not null and not exists(select 1 from customers where id=p_customer and organization_id=p_org) then raise exception 'Клиент другой фирмы';end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 or jsonb_array_length(p_lines)>500 then raise exception 'Неверный состав чека';end if;
 insert into sales(organization_id,location_id,shift_id,customer_id,status,created_by) values(p_org,p_location,p_shift,p_customer,'draft',p_actor) returning id into sid;
 for item in select * from jsonb_array_elements(p_lines) loop
  select * into prod from products where id=(item->>'product_id')::uuid and organization_id=p_org and active and product_type in('product','dish');
  if not found then raise exception 'Товар недоступен';end if;
  if exists(select 1 from products where parent_product_id=prod.id and organization_id=p_org and active) then raise exception 'Выберите вариант товара';end if;
  qty:=(item->>'quantity')::numeric;disc:=coalesce((item->>'discount')::bigint,0);
  if qty is null or qty<=0 or qty>1000000 or qty='NaN'::numeric or disc<0 then raise exception 'Неверное количество или скидка';end if;
  if jsonb_typeof(coalesce(item->'modifier_ids','[]'::jsonb))<>'array' then raise exception 'Неверные модификаторы';end if;
  select coalesce(array_agg(x::uuid),'{}'::uuid[]) into ids from jsonb_array_elements_text(coalesce(item->'modifier_ids','[]')) x;
  if cardinality(ids)>50 or cardinality(ids)<>(select count(distinct id) from unnest(ids) id) then raise exception 'Повторяющиеся модификаторы';end if;
  price:=prod.price;snap:='[]';
  foreach mid in array ids loop
   select mm.*,gg.name group_name into m from modifiers mm join modifier_groups gg on gg.id=mm.group_id where mm.id=mid and mm.active and gg.organization_id=p_org
   and exists(select 1 from product_modifier_groups l where l.group_id=gg.id and (l.product_id=prod.id or l.product_id=prod.parent_product_id));
   if not found then raise exception 'Модификатор не принадлежит товару';end if;
   if m.ingredient_id is not null and (m.ingredient_quantity<=0 or not exists(select 1 from products where id=m.ingredient_id and organization_id=p_org and product_type in('ingredient','semi_finished'))) then raise exception 'Неверный состав модификатора';end if;
   price:=price+m.price_delta;
   snap:=snap||jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name,'group_name',m.group_name,'price_delta',m.price_delta,'ingredient_id',m.ingredient_id,'ingredient_quantity',m.ingredient_quantity));
  end loop;
  for g in select distinct gg.* from modifier_groups gg join product_modifier_groups l on l.group_id=gg.id where gg.organization_id=p_org and (l.product_id=prod.id or l.product_id=prod.parent_product_id) loop
   select count(*) into selected_count from modifiers mm where mm.group_id=g.id and mm.id=any(ids);
   if selected_count<greatest(g.min_select,case when g.required then 1 else 0 end) or selected_count>g.max_select then raise exception 'Не соблюдены ограничения выбора модификаторов';end if;
  end loop;
  if price<0 then raise exception 'Цена с модификаторами отрицательна';end if;
  line_amount:=round(qty*price)-disc;
  if line_amount<0 then raise exception 'Скидка превышает стоимость';end if;
  v_subtotal:=v_subtotal+line_amount;
  insert into sale_items(sale_id,product_id,name_snapshot,quantity,unit_price,unit_cost,discount,line_total,modifiers)
  values(sid,prod.id,prod.name,qty,price,prod.cost,disc,line_amount,snap);
 end loop;
 if coalesce(p_discount,0)<0 or coalesce(p_discount,0)>v_subtotal then raise exception 'Неверная скидка чека';end if;
 v_total:=v_subtotal-coalesce(p_discount,0);
 if jsonb_typeof(p_payments)<>'array' then raise exception 'Нет оплаты';end if;
 for pay in select * from jsonb_array_elements(p_payments) loop
  if pay->>'method' not in('cash','card','other') or (pay->>'amount')::bigint<0 then raise exception 'Неверная оплата';end if;
  paid:=paid+(pay->>'amount')::bigint;
  insert into payments(sale_id,method,amount) values(sid,pay->>'method',(pay->>'amount')::bigint);
 end loop;
 if paid<>v_total then raise exception 'Сумма оплаты не совпадает';end if;
 update sales set subtotal=v_subtotal,discount=coalesce(p_discount,0),total=v_total where id=sid;
 perform private.post_sale_server(sid,p_warehouse,p_actor);
 return sid;
end $$;
revoke all on function public.create_sale_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.create_sale_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid) to service_role;

create or replace function private.post_sale_server(p_sale uuid,p_warehouse uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare s sales%rowtype; i record; req record; actual_cost numeric;
begin
 select * into s from sales where id=p_sale for update;
 if not found or s.status<>'draft' then raise exception 'Чек не является черновиком';end if;
 if not exists(select 1 from memberships where organization_id=s.organization_id and user_id=p_actor and active and role in('owner','admin','manager','cashier','seller','waiter')) then raise exception 'Нет доступа';end if;
 if not exists(select 1 from warehouses where id=p_warehouse and organization_id=s.organization_id and active) then raise exception 'Неверный склад';end if;
 for i in select si.id,si.product_id,si.quantity,si.modifiers,p.product_type from sale_items si join products p on p.id=si.product_id where si.sale_id=p_sale order by si.product_id loop
  actual_cost:=0;
  for req in
   select * from public.product_stock_requirements(s.organization_id,i.product_id,i.quantity,i.product_type='dish')
   union all
   select r.* from jsonb_array_elements(i.modifiers) m cross join lateral public.product_stock_requirements(s.organization_id,(m->>'ingredient_id')::uuid,i.quantity*(m->>'ingredient_quantity')::numeric,false) r where m->>'ingredient_id' is not null
  loop
   actual_cost:=actual_cost+req.quantity*req.unit_cost;
   if req.track_stock then
    insert into stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,req.product_id,-req.quantity) on conflict(warehouse_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now();
    insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by) values(s.organization_id,p_warehouse,req.product_id,'sale',-req.quantity,req.unit_cost,'sale',p_sale,p_actor);
   end if;
  end loop;
  update sale_items set unit_cost=round(actual_cost/i.quantity) where id=i.id;
 end loop;
 update sales set status='paid' where id=p_sale;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(s.organization_id,p_actor,'sale.posted','sale',p_sale,jsonb_build_object('warehouse_id',p_warehouse));
end $$;
revoke all on function private.post_sale_server(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.post_sale_server(uuid,uuid,uuid) to service_role;

create or replace function private.create_sale_with_certificate_atomic(p_org uuid,p_location uuid,p_warehouse uuid,p_shift uuid,p_customer uuid,p_discount bigint,p_lines jsonb,p_certificate uuid,p_actor uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare sid uuid; balance bigint; total bigint:=0; item jsonb; price bigint; mods bigint;
begin
 select current_balance into balance from gift_certificates where id=p_certificate and organization_id=p_org and active and(expires_at is null or expires_at>=now()) for update;
 if not found then raise exception 'Сертификат недоступен';end if;
 for item in select * from jsonb_array_elements(p_lines) loop
  select p.price into price from products p where p.id=(item->>'product_id')::uuid and p.organization_id=p_org and p.active;
  select coalesce(sum(m.price_delta),0) into mods from modifiers m where m.id in(select x::uuid from jsonb_array_elements_text(coalesce(item->'modifier_ids','[]')) x);
  total:=total+round((item->>'quantity')::numeric*(price+mods))-coalesce((item->>'discount')::bigint,0);
 end loop;
 total:=total-coalesce(p_discount,0);
 if total>balance then raise exception 'Недостаточно средств сертификата';end if;
 sid:=public.create_sale_atomic(p_org,p_location,p_warehouse,p_shift,p_customer,p_discount,p_lines,jsonb_build_array(jsonb_build_object('method','other','amount',total)),p_actor);
 update gift_certificates set current_balance=current_balance-total,active=(current_balance-total)>0 where id=p_certificate;
 update sales set certificate_id=p_certificate where id=sid;
 return sid;
end $$;
revoke all on function private.create_sale_with_certificate_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function private.create_sale_with_certificate_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid) to service_role;

do $$ declare f text;begin
 select pg_get_functiondef('public.refund_sale_atomic(uuid,uuid,uuid)'::regprocedure) into f;
 f:=replace(f,'update sales set status=''refunded'' where id=p_sale;','if s.certificate_id is not null then update gift_certificates set current_balance=current_balance+s.total,active=true where id=s.certificate_id and organization_id=s.organization_id;end if; update sales set status=''refunded'' where id=p_sale;');
 execute f;
end $$;
