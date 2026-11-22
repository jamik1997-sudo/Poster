create or replace function public.stock_document_journal(p_org uuid,p_section text,p_search text default '',p_warehouse uuid default null,p_from timestamptz default null,p_to timestamptz default null,p_status text default '',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb; dtype text;
begin
if p_section not in ('supply','moving','waste','inventory') then raise exception 'Неверный раздел'; end if;
if p_section='inventory' then
 with filtered as (
 select d.*,w.name warehouse_name,creator.full_name created_by_name,reviewer.full_name reviewed_by_name from inventory_docs d
 join warehouses w on w.id=d.warehouse_id and w.organization_id=p_org
 left join profiles creator on creator.id=d.created_by left join profiles reviewer on reviewer.id=d.reviewed_by
 where d.organization_id=p_org and (p_warehouse is null or d.warehouse_id=p_warehouse)
 and (p_from is null or d.created_at>=p_from) and (p_to is null or d.created_at<p_to)
 and (coalesce(p_status,'')='' or d.status=p_status)
 and (coalesce(p_search,'')='' or d.id::text ilike '%'||p_search||'%' or coalesce(d.note,'') ilike '%'||p_search||'%' or w.name ilike '%'||p_search||'%'
 or exists(select 1 from inventory_items i join products p on p.id=i.product_id where i.inventory_id=d.id and p.organization_id=p_org and p.name ilike '%'||p_search||'%'))
 ), page as(select * from filtered order by created_at desc,id desc limit 50 offset greatest(0,p_offset))
 select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(jsonb_build_object(
 'id',d.id,'created_at',d.created_at,'submitted_at',d.submitted_at,'reviewed_at',d.reviewed_at,'cancelled_at',d.cancelled_at,
 'status',d.status,'warehouse_id',d.warehouse_id,'warehouse_name',d.warehouse_name,'note',d.note,'rejection_reason',d.rejection_reason,'cancellation_reason',d.cancellation_reason,
 'created_by_name',d.created_by_name,'reviewed_by_name',d.reviewed_by_name,
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'name',p.name,'unit',p.unit,'expected_qty',i.expected_qty,'quantity',i.actual_qty,'unit_cost',p.cost) order by p.name) from inventory_items i join products p on p.id=i.product_id and p.organization_id=p_org where i.inventory_id=d.id),'[]'::jsonb)) order by d.created_at desc,d.id desc) from page d),'[]'::jsonb)) into result;
else
 dtype:=case p_section when 'supply' then 'receipt' when 'moving' then 'transfer' else 'writeoff' end;
 with filtered as (
 select d.*,w.name warehouse_name,dw.name destination_name,s.name supplier_name from stock_docs d
 join warehouses w on w.id=d.warehouse_id and w.organization_id=p_org
 left join warehouses dw on dw.id=d.destination_warehouse_id and dw.organization_id=p_org left join suppliers s on s.id=d.supplier_id and s.organization_id=p_org
 where d.organization_id=p_org and d.doc_type=dtype and (p_warehouse is null or d.warehouse_id=p_warehouse or d.destination_warehouse_id=p_warehouse)
 and (p_from is null or d.created_at>=p_from) and (p_to is null or d.created_at<p_to) and (coalesce(p_status,'')='' or d.status=p_status)
 and (coalesce(p_search,'')='' or d.id::text ilike '%'||p_search||'%' or coalesce(d.note,'') ilike '%'||p_search||'%' or w.name ilike '%'||p_search||'%' or coalesce(s.name,'') ilike '%'||p_search||'%'
 or exists(select 1 from stock_doc_items i join products p on p.id=i.product_id where i.document_id=d.id and p.organization_id=p_org and p.name ilike '%'||p_search||'%'))
 ), page as(select * from filtered order by created_at desc,id desc limit 50 offset greatest(0,p_offset))
 select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(jsonb_build_object(
 'id',d.id,'created_at',d.created_at,'status',d.status,'warehouse_id',d.warehouse_id,'warehouse_name',d.warehouse_name,
 'destination_warehouse_id',d.destination_warehouse_id,'destination_name',d.destination_name,'supplier_id',d.supplier_id,'supplier_name',d.supplier_name,'note',d.note,
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'name',p.name,'unit',p.unit,'quantity',i.quantity,'unit_cost',i.unit_cost)) from stock_doc_items i join products p on p.id=i.product_id and p.organization_id=p_org where i.document_id=d.id),'[]'::jsonb)) order by d.created_at desc,d.id desc) from page d),'[]'::jsonb)) into result;
end if;
return result;
end $$;
revoke all on function public.stock_document_journal(uuid,text,text,uuid,timestamptz,timestamptz,text,integer) from public,anon,authenticated;
grant execute on function public.stock_document_journal(uuid,text,text,uuid,timestamptz,timestamptz,text,integer) to service_role;

do $$ declare f text;
begin
 select pg_get_functiondef('public.stock_document_journal(uuid,text,text,uuid,timestamptz,timestamptz,text,integer)'::regprocedure) into f;
 f:=replace(f,'public.stock_document_journal(','public.stock_document_journal_scoped(');
 f:=replace(f,'p_org uuid,','p_org uuid, p_allowed_warehouses uuid[],');
 f:=replace(f,'where d.organization_id=p_org and','where d.organization_id=p_org and d.warehouse_id=any(p_allowed_warehouses) and');
 execute f;
end $$;
revoke all on function public.stock_document_journal_scoped(uuid,uuid[],text,text,uuid,timestamptz,timestamptz,text,integer) from public,anon,authenticated;
grant execute on function public.stock_document_journal_scoped(uuid,uuid[],text,text,uuid,timestamptz,timestamptz,text,integer) to service_role;

do $$ declare f text;
begin
 select pg_get_functiondef('private.review_inventory(uuid,uuid,boolean,text,uuid)'::regprocedure) into f;
 f:=replace(f,'if not p_approve then','if not p_approve then if coalesce(length(trim(p_reason)),0)=0 then raise exception ''rejection reason required''; end if;');
 execute f;
end $$;
notify pgrst,'reload schema';
