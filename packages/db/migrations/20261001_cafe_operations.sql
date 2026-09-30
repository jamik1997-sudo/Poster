create index if not exists orders_active_table_idx on public.orders(table_id) where status in ('open','sent','ready');
create index if not exists order_items_order_status_idx on public.order_items(order_id,status);
create or replace function public.transfer_cafe_order_atomic(p_org uuid,p_order uuid,p_table uuid,p_actor uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_location uuid; v_hall uuid;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active) then raise exception 'forbidden'; end if;
 select location_id into v_location from public.orders where id=p_order and organization_id=p_org and status in ('open','sent','ready') for update;
 if v_location is null then raise exception 'order not available'; end if;
 select h.id into v_hall from public.cafe_tables t join public.halls h on h.id=t.hall_id where t.id=p_table and t.active and h.organization_id=p_org and h.location_id=v_location;
 if v_hall is null then raise exception 'table not available'; end if;
 if exists(select 1 from public.orders where table_id=p_table and id<>p_order and status in ('open','sent','ready')) then raise exception 'table occupied'; end if;
 update public.orders set table_id=p_table,updated_at=now() where id=p_order;
 insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'cafe.order_transferred','order',p_order,jsonb_build_object('table_id',p_table));
 return p_order;
end $$;

create or replace function public.split_cafe_order_atomic(p_org uuid,p_order uuid,p_item_ids uuid[],p_table uuid,p_actor uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_order public.orders%rowtype; v_new uuid; v_count int; v_total bigint;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active) then raise exception 'forbidden'; end if;
 if coalesce(array_length(p_item_ids,1),0)=0 then raise exception 'empty selection'; end if;
 select * into v_order from public.orders where id=p_order and organization_id=p_org and status in ('open','sent','ready') for update;
 if v_order.id is null then raise exception 'order not available'; end if;
 select count(*) into v_count from public.order_items where order_id=p_order and id=any(p_item_ids) and status<>'cancelled';
 if v_count<>array_length(p_item_ids,1) then raise exception 'invalid items'; end if;
 if p_table is not null then
   if not exists(select 1 from public.cafe_tables t join public.halls h on h.id=t.hall_id where t.id=p_table and t.active and h.organization_id=p_org and h.location_id=v_order.location_id) then raise exception 'table not available'; end if;
   if exists(select 1 from public.orders where table_id=p_table and status in ('open','sent','ready')) then raise exception 'table occupied'; end if;
 end if;
 insert into public.orders(organization_id,location_id,table_id,waiter_id,status,guest_count,note,total)
 values(p_org,v_order.location_id,p_table,v_order.waiter_id,v_order.status,1,v_order.note,0) returning id into v_new;
 update public.order_items set order_id=v_new where order_id=p_order and id=any(p_item_ids);
 select coalesce(sum(line_total),0) into v_total from public.order_items where order_id=v_new and status<>'cancelled'; update public.orders set total=v_total where id=v_new;
 select coalesce(sum(line_total),0) into v_total from public.order_items where order_id=p_order and status<>'cancelled'; update public.orders set total=v_total,updated_at=now() where id=p_order;
 insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'cafe.order_split','order',p_order,jsonb_build_object('new_order_id',v_new,'item_ids',to_jsonb(p_item_ids)));
 return v_new;
end $$;

revoke execute on function public.transfer_cafe_order_atomic(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke execute on function public.split_cafe_order_atomic(uuid,uuid,uuid[],uuid,uuid) from public,anon,authenticated;
grant execute on function public.transfer_cafe_order_atomic(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.split_cafe_order_atomic(uuid,uuid,uuid[],uuid,uuid) to service_role;
