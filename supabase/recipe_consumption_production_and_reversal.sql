alter table public.recipe_items add column if not exists net_quantity numeric;
alter table public.recipe_items add column if not exists loss_percent numeric not null default 0 check(loss_percent>=0 and loss_percent<100);
alter table public.stock_docs add column if not exists cancelled_at timestamptz;
alter table public.stock_docs add column if not exists cancellation_reason text;
alter table public.stock_doc_items add column if not exists previous_unit_cost bigint;
create or replace function public.save_recipe_details_atomic(p_org uuid,p_product uuid,p_items jsonb,p_yield numeric,p_actor uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare rid uuid; item jsonb; gross numeric; net numeric; loss numeric;
begin
 if p_yield<=0 or p_yield>1000000 then raise exception 'Неверный выход партии'; end if;
 perform pg_advisory_xact_lock(hashtext(p_org::text));
 if exists(select 1 from jsonb_array_elements(p_items) x join products p on p.id=(x->>'ingredient_id')::uuid where p.organization_id<>p_org or p.product_type not in ('ingredient','semi_finished')) then raise exception 'Состав должен содержать ингредиенты и полуфабрикаты фирмы'; end if;
 if exists(with recursive walk(id,path) as (
 select (x->>'ingredient_id')::uuid,array[(x->>'ingredient_id')::uuid] from jsonb_array_elements(p_items) x
 union all select i.ingredient_id,w.path||i.ingredient_id from walk w join recipes r on r.product_id=w.id join recipe_items i on i.recipe_id=r.id where not i.ingredient_id=any(w.path) and cardinality(w.path)<30)
 select 1 from walk where id=p_product) then raise exception 'Циклическая техкарта'; end if;
 rid:=public.save_recipe_atomic(p_org,p_product,p_items,p_actor);
 update recipes set yield_qty=p_yield where id=rid;
 for item in select * from jsonb_array_elements(p_items) loop
  gross:=(item->>'quantity')::numeric;loss:=coalesce((item->>'loss_percent')::numeric,0);net:=coalesce((item->>'net_quantity')::numeric,gross*(1-loss/100));
  if gross<=0 or net<=0 or loss<0 or loss>=100 or abs(net-gross*(1-loss/100))>0.000001 then raise exception 'Брутто, нетто и потери не согласованы'; end if;
  update recipe_items set net_quantity=net,loss_percent=loss where recipe_id=rid and ingredient_id=(item->>'ingredient_id')::uuid;
 end loop;
 update products set cost=(select round(sum(i.quantity*p.cost)/p_yield) from recipe_items i join products p on p.id=i.ingredient_id where i.recipe_id=rid) where id=p_product and organization_id=p_org;
 return rid;
end $$;
revoke all on function public.save_recipe_details_atomic(uuid,uuid,jsonb,numeric,uuid) from public,anon,authenticated;
grant execute on function public.save_recipe_details_atomic(uuid,uuid,jsonb,numeric,uuid) to service_role;

create or replace function public.product_stock_requirements(p_org uuid,p_product uuid,p_quantity numeric,p_expand boolean default true,p_path uuid[] default '{}')
returns table(product_id uuid,quantity numeric,unit_cost bigint,track_stock boolean)
language plpgsql stable security invoker set search_path=public as $$
declare prod products%rowtype; r recipes%rowtype; item record;
begin
 if p_product=any(p_path) or cardinality(p_path)>20 then raise exception 'Циклическая или слишком глубокая техкарта'; end if;
 select * into prod from products where id=p_product and organization_id=p_org;
 if not found then raise exception 'Продукт другой фирмы или не найден'; end if;
 select * into r from recipes where recipes.product_id=p_product limit 1;
 if p_expand and found then
  if r.yield_qty<=0 then raise exception 'Неверный выход техкарты'; end if;
  for item in select i.ingredient_id,i.quantity,p.product_type from recipe_items i join products p on p.id=i.ingredient_id where i.recipe_id=r.id order by i.ingredient_id loop
   return query select * from public.product_stock_requirements(p_org,item.ingredient_id,p_quantity*item.quantity/r.yield_qty,item.product_type='dish',p_path||p_product);
  end loop;
 else
  return query select prod.id,p_quantity,prod.cost,prod.track_stock;
 end if;
end $$;
revoke all on function public.product_stock_requirements(uuid,uuid,numeric,boolean,uuid[]) from public,anon,authenticated;
grant execute on function public.product_stock_requirements(uuid,uuid,numeric,boolean,uuid[]) to service_role;

create or replace function private.post_sale_server(p_sale uuid,p_warehouse uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare s sales%rowtype; i record; req record; actual_cost numeric;
begin
 select * into s from sales where id=p_sale for update;
 if not found or s.status<>'draft' then raise exception 'Чек не является черновиком'; end if;
 if not exists(select 1 from memberships where organization_id=s.organization_id and user_id=p_actor and active and role in ('owner','admin','manager','cashier','seller','waiter')) then raise exception 'Нет доступа'; end if;
 if not exists(select 1 from warehouses where id=p_warehouse and organization_id=s.organization_id and active) then raise exception 'Неверный склад'; end if;
 for i in select si.id,si.product_id,si.quantity,p.product_type from sale_items si join products p on p.id=si.product_id where si.sale_id=p_sale order by si.product_id loop
  actual_cost:=0;
  for req in select * from public.product_stock_requirements(s.organization_id,i.product_id,i.quantity,i.product_type='dish') order by product_id loop
   actual_cost:=actual_cost+req.quantity*req.unit_cost;
   if req.track_stock then
    insert into stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,req.product_id,-req.quantity)
    on conflict(warehouse_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now();
    insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by)
    values(s.organization_id,p_warehouse,req.product_id,'sale',-req.quantity,req.unit_cost,'sale',p_sale,p_actor);
   end if;
  end loop;
  update sale_items set unit_cost=round(actual_cost/i.quantity) where id=i.id;
 end loop;
 update sales set status='paid' where id=p_sale;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(s.organization_id,p_actor,'sale.posted','sale',p_sale,jsonb_build_object('warehouse_id',p_warehouse));
end $$;
revoke all on function private.post_sale_server(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.post_sale_server(uuid,uuid,uuid) to service_role;

create or replace function public.refund_sale_atomic(p_sale uuid,p_warehouse uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare s sales%rowtype; m record;
begin
 select * into s from sales where id=p_sale for update;
 if not found or s.status<>'paid' then raise exception 'Чек нельзя вернуть'; end if;
 if not exists(select 1 from memberships where organization_id=s.organization_id and user_id=p_actor and active and role in ('owner','admin','manager','cashier','seller')) then raise exception 'Нет доступа'; end if;
 if not exists(select 1 from warehouses where id=p_warehouse and organization_id=s.organization_id) then raise exception 'Неверный склад'; end if;
 for m in select * from stock_movements where organization_id=s.organization_id and reference_type='sale' and reference_id=p_sale and movement_type='sale' order by warehouse_id,product_id,id loop
  insert into stock_balances(warehouse_id,product_id,quantity) values(m.warehouse_id,m.product_id,-m.quantity)
  on conflict(warehouse_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now();
  insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by)
  values(s.organization_id,m.warehouse_id,m.product_id,'return',-m.quantity,m.unit_cost,'sale',p_sale,p_actor);
 end loop;
 update sales set status='refunded' where id=p_sale;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id) values(s.organization_id,p_actor,'sale.refunded','sale',p_sale);
end $$;
revoke all on function public.refund_sale_atomic(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.refund_sale_atomic(uuid,uuid,uuid) to service_role;

create or replace function public.produce_atomic(p_org uuid,p_warehouse uuid,p_product uuid,p_qty numeric,p_actor uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare did uuid; req record; available numeric; total_cost numeric:=0;
begin
 if p_qty<=0 then raise exception 'Неверное количество'; end if;
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper')) then raise exception 'Нет доступа'; end if;
 if not exists(select 1 from warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'Неверный склад'; end if;
 if not exists(select 1 from recipes r join products p on p.id=r.product_id where r.product_id=p_product and p.organization_id=p_org and p.active) then raise exception 'Техкарта не найдена'; end if;
 insert into production_docs(organization_id,warehouse_id,product_id,quantity,created_by) values(p_org,p_warehouse,p_product,p_qty,p_actor) returning id into did;
 for req in select * from public.product_stock_requirements(p_org,p_product,p_qty,true) order by product_id loop
  total_cost:=total_cost+req.quantity*req.unit_cost;
  if req.track_stock then
   select quantity into available from stock_balances where warehouse_id=p_warehouse and product_id=req.product_id for update;
   if coalesce(available,0)<req.quantity then raise exception 'Недостаточно ингредиентов'; end if;
   update stock_balances set quantity=quantity-req.quantity,updated_at=now() where warehouse_id=p_warehouse and product_id=req.product_id;
   insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by)
   values(p_org,p_warehouse,req.product_id,'production_out',-req.quantity,req.unit_cost,'production',did,p_actor);
  end if;
 end loop;
 insert into stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,p_product,p_qty)
 on conflict(warehouse_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now();
 update products set cost=round(total_cost/p_qty) where id=p_product and organization_id=p_org;
 insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by)
 values(p_org,p_warehouse,p_product,'production_in',p_qty,round(total_cost/p_qty),'production',did,p_actor);
 return did;
end $$;
revoke all on function public.produce_atomic(uuid,uuid,uuid,numeric,uuid) from public,anon,authenticated;
grant execute on function public.produce_atomic(uuid,uuid,uuid,numeric,uuid) to service_role;

create or replace function public.cancel_stock_document(p_org uuid,p_document uuid,p_actor uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare d stock_docs%rowtype; m record; available numeric; count_m integer:=0; replacement_cost bigint;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper')) then raise exception 'Нет доступа'; end if;
 select * into d from stock_docs where id=p_document and organization_id=p_org for update;
 if not found then raise exception 'Документ не найден'; end if;
 if d.status='cancelled' then return jsonb_build_object('id',d.id,'status','cancelled'); end if;
 if d.status<>'posted' or d.doc_type not in ('receipt','transfer','writeoff') then raise exception 'Документ нельзя отменить'; end if;
 if coalesce(length(btrim(p_reason)),0)=0 then raise exception 'Укажите причину отмены'; end if;
 for m in select warehouse_id,product_id,sum(quantity) as delta,max(unit_cost) as unit_cost from stock_movements where organization_id=p_org and reference_type='stock_doc' and reference_id=d.id group by warehouse_id,product_id order by warehouse_id,product_id loop
  count_m:=count_m+1;
  insert into stock_balances(warehouse_id,product_id,quantity) values(m.warehouse_id,m.product_id,0) on conflict do nothing;
  select quantity into available from stock_balances where warehouse_id=m.warehouse_id and product_id=m.product_id for update;
  if available-m.delta<0 then raise exception 'Отмена создаст отрицательный остаток. Сначала отмените зависимые операции'; end if;
  update stock_balances set quantity=quantity-m.delta,updated_at=now() where warehouse_id=m.warehouse_id and product_id=m.product_id;
  insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
  values(p_org,m.warehouse_id,m.product_id,'inventory',-m.delta,m.unit_cost,'stock_doc_cancel',d.id,p_reason,p_actor);
 end loop;
 if count_m=0 then raise exception 'У документа нет проводок'; end if;
 update stock_docs set status='cancelled',cancelled_at=now(),cancellation_reason=p_reason where id=d.id;
 if d.doc_type='receipt' then
  for m in select product_id,previous_unit_cost from stock_doc_items where document_id=d.id loop
   select i.unit_cost into replacement_cost from stock_doc_items i join stock_docs x on x.id=i.document_id where x.organization_id=p_org and x.doc_type='receipt' and x.status='posted' and i.product_id=m.product_id order by x.posted_at desc,x.created_at desc limit 1;
   replacement_cost:=coalesce(replacement_cost,m.previous_unit_cost);
   if replacement_cost is not null then update products set cost=replacement_cost where id=m.product_id and organization_id=p_org; end if;
  end loop;
 end if;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'stock.cancelled','stock_doc',d.id,jsonb_build_object('reason',p_reason));
 return jsonb_build_object('id',d.id,'status','cancelled');
end $$;
revoke all on function public.cancel_stock_document(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.cancel_stock_document(uuid,uuid,uuid,text) to service_role;

do $$ declare f text; begin
 select pg_get_functiondef('public.post_stock_receipt_atomic(uuid,uuid,uuid,text,jsonb,uuid)'::regprocedure) into f;
 f:=replace(f,'item_cost bigint;','item_cost bigint; previous_cost bigint;');
 f:=replace(f,'insert into public.stock_doc_items(document_id,product_id,quantity,unit_cost) values(did,pid,qty,item_cost);','select cost into previous_cost from public.products where id=pid and organization_id=p_org for update; insert into public.stock_doc_items(document_id,product_id,quantity,unit_cost,previous_unit_cost) values(did,pid,qty,item_cost,previous_cost);');
 execute f;
 select pg_get_functiondef('public.create_sale_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid)'::regprocedure) into f;
 f:=replace(f,'''cashier'',''waiter''','''cashier'',''seller'',''waiter''');
 execute f;
end $$;
