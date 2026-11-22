-- Inventory approval workflow: employees submit counts, managers approve stock changes.
alter table public.inventory_docs drop constraint if exists inventory_docs_status_check;
alter table public.inventory_docs
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists rejection_reason text;
update public.inventory_docs set status='approved',submitted_at=coalesce(submitted_at,created_at),reviewed_at=coalesce(reviewed_at,posted_at) where status='posted';
alter table public.inventory_docs add constraint inventory_docs_status_check check (status in ('draft','pending_review','approved','rejected','cancelled'));
create index if not exists inventory_docs_review_queue_idx on public.inventory_docs(organization_id,status,created_at desc);

create or replace function private.submit_inventory_for_review(p_org uuid,p_warehouse uuid,p_note text,p_items jsonb,p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare did uuid; item jsonb; pid uuid; expected numeric; actual numeric;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager','storekeeper','cashier')) then raise exception 'forbidden'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'empty items'; end if;
 insert into public.inventory_docs(organization_id,warehouse_id,status,note,created_by,submitted_at) values(p_org,p_warehouse,'pending_review',p_note,p_actor,now()) returning id into did;
 for item in select * from jsonb_array_elements(p_items) loop
  pid=(item->>'product_id')::uuid; actual=(item->>'actual_qty')::numeric;
  if actual<0 or not exists(select 1 from public.products where id=pid and organization_id=p_org and active) then raise exception 'invalid item'; end if;
  select quantity into expected from public.stock_balances where warehouse_id=p_warehouse and product_id=pid;
  insert into public.inventory_items(inventory_id,product_id,expected_qty,actual_qty) values(did,pid,coalesce(expected,0),actual);
 end loop;
 insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'inventory.submitted','inventory_doc',did);
 return did;
end $$;

create or replace function private.review_inventory(p_org uuid,p_inventory uuid,p_approve boolean,p_reason text,p_actor uuid)
returns text language plpgsql security definer set search_path='' as $$
declare doc public.inventory_docs%rowtype; item record; current_qty numeric; delta numeric; item_cost bigint;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager')) then raise exception 'forbidden'; end if;
 select * into doc from public.inventory_docs where id=p_inventory and organization_id=p_org for update;
 if doc.id is null then raise exception 'inventory not found'; end if;
 if doc.status<>'pending_review' then raise exception 'inventory already reviewed'; end if;
 if not p_approve then
  if coalesce(length(trim(p_reason)),0)=0 then raise exception 'rejection reason required'; end if;
  update public.inventory_docs set status='rejected',reviewed_at=now(),reviewed_by=p_actor,rejection_reason=nullif(trim(coalesce(p_reason,'')),'') where id=p_inventory;
  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'inventory.rejected','inventory_doc',p_inventory,jsonb_build_object('reason',p_reason));
  return 'rejected';
 end if;
 for item in select product_id,actual_qty from public.inventory_items where inventory_id=p_inventory order by product_id loop
  select quantity into current_qty from public.stock_balances where warehouse_id=doc.warehouse_id and product_id=item.product_id for update;
  current_qty=coalesce(current_qty,0); delta=item.actual_qty-current_qty;
  select cost into item_cost from public.products where id=item.product_id;
  insert into public.stock_balances(warehouse_id,product_id,quantity) values(doc.warehouse_id,item.product_id,item.actual_qty)
    on conflict(warehouse_id,product_id) do update set quantity=excluded.quantity,updated_at=now();
  if delta<>0 then
   insert into public.stock_movements(organization_id,warehouse_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,note,created_by)
   values(p_org,doc.warehouse_id,item.product_id,'inventory',delta,coalesce(item_cost,0),'inventory',p_inventory,doc.note,p_actor);
  end if;
 end loop;
 update public.inventory_docs set status='approved',posted_at=now(),reviewed_at=now(),reviewed_by=p_actor,rejection_reason=null where id=p_inventory;
 insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'inventory.approved','inventory_doc',p_inventory);
 return 'approved';
end $$;
revoke execute on function private.submit_inventory_for_review(uuid,uuid,text,jsonb,uuid) from public,anon,authenticated;
revoke execute on function private.review_inventory(uuid,uuid,boolean,text,uuid) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.submit_inventory_for_review(uuid,uuid,text,jsonb,uuid) to service_role;
grant execute on function private.review_inventory(uuid,uuid,boolean,text,uuid) to service_role;

