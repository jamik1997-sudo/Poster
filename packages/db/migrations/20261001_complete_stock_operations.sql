-- Atomic stock transfers, write-offs and inventory posting.
create or replace function public.post_stock_operation_atomic(
  p_org uuid, p_type text, p_warehouse uuid, p_destination uuid,
  p_note text, p_items jsonb, p_actor uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare did uuid; item jsonb; pid uuid; qty numeric; current_qty numeric; item_cost bigint;
begin
  if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper')) then raise exception 'forbidden'; end if;
  if p_type not in ('transfer','writeoff') then raise exception 'invalid operation'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
  if p_type='transfer' and (p_destination is null or p_destination=p_warehouse or not exists(select 1 from public.warehouses where id=p_destination and organization_id=p_org and active)) then raise exception 'invalid destination'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'empty items'; end if;
  insert into public.stock_docs(organization_id,warehouse_id,destination_warehouse_id,doc_type,status,note,created_by,posted_at)
  values(p_org,p_warehouse,p_destination,p_type,'posted',p_note,p_actor,now()) returning id into did;
  for item in select * from jsonb_array_elements(p_items) loop
    pid=(item->>'product_id')::uuid; qty=(item->>'quantity')::numeric;
    if qty<=0 or not exists(select 1 from public.products where id=pid and organization_id=p_org and active) then raise exception 'invalid item'; end if;
    select quantity into current_qty from public.stock_balances where warehouse_id=p_warehouse and product_id=pid for update;
    if coalesce(current_qty,0)<qty then raise exception 'insufficient stock'; end if;
    select cost into item_cost from public.products where id=pid;
    insert into public.stock_doc_items(document_id,product_id,quantity,unit_cost) values(did,pid,qty,coalesce(item_cost,0));
    update public.stock_balances set quantity=quantity-qty,updated_at=now() where warehouse_id=p_warehouse and product_id=pid;
    insert into public.stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
    values(p_org,p_warehouse,pid,case when p_type='transfer' then 'transfer_out' else 'writeoff' end,-qty,coalesce(item_cost,0),'stock_doc',did,p_note,p_actor);
    if p_type='transfer' then
      insert into public.stock_balances(warehouse_id,product_id,quantity) values(p_destination,pid,qty)
      on conflict(warehouse_id,product_id) do update set quantity=public.stock_balances.quantity+excluded.quantity,updated_at=now();
      insert into public.stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
      values(p_org,p_destination,pid,'transfer_in',qty,coalesce(item_cost,0),'stock_doc',did,p_note,p_actor);
    end if;
  end loop;
  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'stock.'||p_type||'.posted','stock_doc',did);
  return did;
end $$;

create or replace function public.post_inventory_atomic(
  p_org uuid, p_warehouse uuid, p_note text, p_items jsonb, p_actor uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare did uuid; item jsonb; pid uuid; expected numeric; actual numeric; delta numeric; item_cost bigint;
begin
  if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper')) then raise exception 'forbidden'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'empty items'; end if;
  insert into public.inventory_docs(organization_id,warehouse_id,status,note,created_by,posted_at) values(p_org,p_warehouse,'posted',p_note,p_actor,now()) returning id into did;
  for item in select * from jsonb_array_elements(p_items) loop
    pid=(item->>'product_id')::uuid; actual=(item->>'actual_qty')::numeric;
    if actual<0 or not exists(select 1 from public.products where id=pid and organization_id=p_org and active) then raise exception 'invalid item'; end if;
    select quantity into expected from public.stock_balances where warehouse_id=p_warehouse and product_id=pid for update;
    expected=coalesce(expected,0); delta=actual-expected;
    select cost into item_cost from public.products where id=pid;
    insert into public.inventory_items(inventory_id,product_id,expected_qty,actual_qty) values(did,pid,expected,actual);
    insert into public.stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,pid,actual)
    on conflict(warehouse_id,product_id) do update set quantity=excluded.quantity,updated_at=now();
    if delta<>0 then insert into public.stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
      values(p_org,p_warehouse,pid,'inventory',delta,coalesce(item_cost,0),'inventory',did,p_note,p_actor); end if;
  end loop;
  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'inventory.posted','inventory_doc',did);
  return did;
end $$;

revoke execute on function public.post_stock_operation_atomic(uuid,text,uuid,uuid,text,jsonb,uuid) from public,anon,authenticated;
revoke execute on function public.post_inventory_atomic(uuid,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.post_stock_operation_atomic(uuid,text,uuid,uuid,text,jsonb,uuid) to service_role;
grant execute on function public.post_inventory_atomic(uuid,uuid,text,jsonb,uuid) to service_role;
