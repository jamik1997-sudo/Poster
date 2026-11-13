create or replace function public.sales_summary_scoped(p_org uuid,p_from timestamptz,p_to timestamptz,p_locations uuid[]) returns jsonb
language sql stable security invoker set search_path=public as $$
 with selected as(select * from sales where organization_id=p_org and created_at>=p_from and created_at<p_to and location_id=any(p_locations)),
 totals as(select coalesce(sum(total) filter(where status='paid'),0) revenue,count(*) filter(where status='paid') checks,coalesce(sum(total) filter(where status='refunded'),0) refunds from selected),
 costs as(select coalesce(sum(i.quantity*i.unit_cost),0) cost from sale_items i join selected s on s.id=i.sale_id where s.status='paid')
 select jsonb_build_object('revenue',t.revenue,'checks',t.checks,'refunds',t.refunds,'avg_check',case when t.checks=0 then 0 else round(t.revenue/t.checks) end,'gross_profit',t.revenue-c.cost) from totals t cross join costs c;
$$;
revoke all on function public.sales_summary_scoped(uuid,timestamptz,timestamptz,uuid[]) from public,anon,authenticated;
grant execute on function public.sales_summary_scoped(uuid,timestamptz,timestamptz,uuid[]) to service_role;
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
notify pgrst,'reload schema';
