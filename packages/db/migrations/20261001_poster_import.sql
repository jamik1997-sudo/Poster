create table if not exists public.data_imports (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  source text not null check (source in ('poster_csv','poster_xlsx')), file_name text not null,
  status text not null default 'completed' check (status in ('completed','failed')), rows_total integer not null default 0,
  rows_created integer not null default 0, rows_updated integer not null default 0, errors jsonb not null default '[]',
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now()
);
alter table public.data_imports enable row level security;
revoke all on public.data_imports from anon, authenticated;
grant all on public.data_imports to service_role;

create or replace function public.import_poster_catalog_atomic(p_org uuid,p_warehouse uuid,p_rows jsonb,p_file_name text,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x jsonb; cid uuid; pid uuid; created_count integer:=0; updated_count integer:=0;
 q numeric; c bigint; p bigint; kind text; unit_name text; product_name text; category_name text;
begin
 if not exists(select 1 from public.memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager','storekeeper')) then raise exception 'forbidden'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse and organization_id=p_org and active) then raise exception 'invalid warehouse'; end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)=0 then raise exception 'empty import'; end if;
 for x in select * from jsonb_array_elements(p_rows) loop
   product_name=trim(x->>'name'); category_name=nullif(trim(x->>'category'),''); q=coalesce((x->>'quantity')::numeric,0);
   c=coalesce((x->>'cost')::bigint,0); p=coalesce((x->>'price')::bigint,0); unit_name=coalesce(nullif(x->>'unit',''),'pcs'); kind=coalesce(nullif(x->>'product_type',''),'product');
   if product_name='' or c<0 or p<0 or kind not in('product','dish','ingredient','semi_finished') then raise exception 'invalid import row'; end if;
   cid=null;
   if category_name is not null then
     select id into cid from public.categories where organization_id=p_org and lower(name)=lower(category_name) limit 1;
     if cid is null then insert into public.categories(organization_id,name) values(p_org,category_name) returning id into cid; end if;
   end if;
   select id into pid from public.products where organization_id=p_org and lower(name)=lower(product_name) limit 1;
   if pid is null then
     insert into public.products(organization_id,category_id,name,barcode,product_type,price,cost,unit,track_stock)
       values(p_org,cid,product_name,nullif(x->>'barcode',''),kind,p,c,unit_name,true) returning id into pid; created_count=created_count+1;
   else
     update public.products set category_id=coalesce(cid,category_id),barcode=coalesce(nullif(x->>'barcode',''),barcode),product_type=kind,price=p,cost=c,unit=unit_name,active=true where id=pid;
     updated_count=updated_count+1;
   end if;
   insert into public.stock_balances(warehouse_id,product_id,quantity) values(p_warehouse,pid,q)
     on conflict(warehouse_id,product_id) do update set quantity=excluded.quantity,updated_at=now();
 end loop;
 insert into public.data_imports(organization_id,source,file_name,rows_total,rows_created,rows_updated,created_by)
 values(p_org,case when lower(p_file_name) like '%.csv' then 'poster_csv' else 'poster_xlsx' end,p_file_name,jsonb_array_length(p_rows),created_count,updated_count,p_actor);
 insert into public.audit_logs(organization_id,user_id,action,entity_type,details)
 values(p_org,p_actor,'import.poster.completed','data_import',jsonb_build_object('file',p_file_name,'created',created_count,'updated',updated_count));
 return jsonb_build_object('created',created_count,'updated',updated_count,'total',jsonb_array_length(p_rows));
end $$;
revoke execute on function public.import_poster_catalog_atomic(uuid,uuid,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.import_poster_catalog_atomic(uuid,uuid,jsonb,text,uuid) to service_role;
