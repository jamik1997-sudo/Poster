alter table public.inventory_docs add column if not exists cancelled_at timestamptz;
alter table public.inventory_docs add column if not exists cancellation_reason text;
-- now() is constant throughout a transaction. Record the actual approval instant
-- so successive counts in one import can be reversed in their true order.
do $$ declare f text;
begin
 select pg_get_functiondef('private.review_inventory(uuid,uuid,boolean,text,uuid)'::regprocedure) into f;
 f:=replace(f,'posted_at=now()','posted_at=clock_timestamp()');
 execute f;
end $$;
create or replace function public.cancel_inventory_atomic(p_org uuid,p_inventory uuid,p_reason text,p_actor uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare d inventory_docs%rowtype; item record; current_qty numeric; delta numeric;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 if coalesce(length(btrim(p_reason)),0)=0 then raise exception 'Укажите причину отмены'; end if;
 select * into d from inventory_docs where id=p_inventory and organization_id=p_org for update;
 if not found then raise exception 'Инвентаризация не найдена'; end if;
 if d.status='cancelled' then return jsonb_build_object('id',d.id,'status','cancelled'); end if;
 if d.status not in('approved','pending_review','draft') then raise exception 'Инвентаризацию нельзя отменить'; end if;
 if d.status='approved' then
  for item in select product_id from inventory_items where inventory_id=d.id order by product_id loop
   insert into stock_balances(warehouse_id,product_id,quantity) values(d.warehouse_id,item.product_id,0) on conflict do nothing;
   select quantity into current_qty from stock_balances where warehouse_id=d.warehouse_id and product_id=item.product_id for update;
   -- A later count establishes another absolute stock baseline, even when its delta is zero.
   if exists(select 1 from inventory_docs later join inventory_items li on li.inventory_id=later.id where later.organization_id=p_org and later.warehouse_id=d.warehouse_id and later.status='approved' and later.id<>d.id and later.posted_at>=d.posted_at and li.product_id=item.product_id) then raise exception 'Сначала отмените последующую инвентаризацию этого товара'; end if;
   select coalesce(sum(quantity),0) into delta from stock_movements where organization_id=p_org and warehouse_id=d.warehouse_id and product_id=item.product_id and reference_type='inventory' and reference_id=d.id;
   if current_qty-delta<0 then raise exception 'Отмена создаст отрицательный остаток. Сначала отмените зависимые операции'; end if;
   update stock_balances set quantity=quantity-delta,updated_at=now() where warehouse_id=d.warehouse_id and product_id=item.product_id;
   if delta<>0 then
    insert into stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
    select p_org,d.warehouse_id,item.product_id,'inventory',-delta,cost,'inventory_cancel',d.id,p_reason,p_actor from products where id=item.product_id and organization_id=p_org;
   end if;
  end loop;
 end if;
 update inventory_docs set status='cancelled',cancelled_at=now(),cancellation_reason=p_reason where id=d.id;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'inventory.cancelled','inventory_doc',d.id,jsonb_build_object('reason',p_reason,'previous_status',d.status));
 return jsonb_build_object('id',d.id,'status','cancelled');
end $$;
revoke all on function public.cancel_inventory_atomic(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.cancel_inventory_atomic(uuid,uuid,text,uuid) to service_role;
notify pgrst,'reload schema';
