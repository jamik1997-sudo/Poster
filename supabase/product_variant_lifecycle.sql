create or replace function public.save_product_catalog_atomic(p_org uuid,p_product uuid,p_values jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v products%rowtype; parent products%rowtype; result products%rowtype; kind text; nm text; vn text; cat uuid; u text; is_new boolean:=p_product is null;
begin
perform pg_advisory_xact_lock(hashtext(p_org::text));
if jsonb_typeof(p_values)<>'object' then raise exception 'Неверные данные товара'; end if;
if not is_new then
 select * into v from products where id=p_product and organization_id=p_org for update;
 if not found then raise exception 'Товар не найден'; end if;
end if;
kind:=coalesce(p_values->>'product_type',v.product_type,'product');
nm:=btrim(coalesce(p_values->>'name',v.name,''));
u:=coalesce(p_values->>'unit',v.unit,'pcs');
if kind not in ('product','dish','ingredient','semi_finished') then raise exception 'Неверный тип позиции'; end if;
if u not in ('pcs','kg','g','l','ml') then raise exception 'Неверная единица измерения'; end if;
if p_values ? 'category_id' then cat:=(p_values->>'category_id')::uuid; else cat:=v.category_id; end if;
if cat is not null and not exists(select 1 from categories where id=cat and organization_id=p_org) then raise exception 'Категория не принадлежит фирме'; end if;
if is_new then v.parent_product_id:=(p_values->>'parent_product_id')::uuid;
elsif p_values ? 'parent_product_id' then raise exception 'Нельзя изменить основной товар варианта'; end if;
if v.parent_product_id is not null then
 select * into parent from products where id=v.parent_product_id and organization_id=p_org for update;
 if not found or parent.parent_product_id is not null or parent.product_type not in ('product','dish') then raise exception 'Неверный основной товар'; end if;
 if is_new and not parent.active then raise exception 'Основной товар скрыт'; end if;
 if p_values ? 'variant_name' then vn:=btrim(p_values->>'variant_name');
 elsif p_values ? 'name' then
  vn:=nm;
  if left(vn,length(parent.name)+3)=parent.name||' — ' then vn:=substr(vn,length(parent.name)+4); end if;
 else vn:=v.variant_name; end if;
 if coalesce(length(vn),0)=0 or length(vn)>100 then raise exception 'Название варианта должно содержать от 1 до 100 символов'; end if;
 if exists(select 1 from products where organization_id=p_org and parent_product_id=parent.id and active and id is distinct from p_product and lower(btrim(variant_name))=lower(vn)) and coalesce((p_values->>'active')::boolean,v.active,true) then raise exception 'Такой вариант уже существует'; end if;
 kind:=parent.product_type; cat:=parent.category_id; nm:=parent.name||' — '||vn;
else
 if p_values ? 'variant_name' then raise exception 'Выберите основной товар'; end if;
 if kind not in ('product','dish') and exists(select 1 from products where parent_product_id=p_product and organization_id=p_org) then raise exception 'Товар с вариантами нельзя превратить в ингредиент или полуфабрикат'; end if;
end if;
if length(nm)=0 or length(nm)>200 then raise exception 'Название должно содержать от 1 до 200 символов'; end if;
if is_new then
 insert into products(organization_id,name,product_type,category_id,price,cost,barcode,unit,parent_product_id,variant_name,active)
 values(p_org,nm,kind,cat,coalesce((p_values->>'price')::bigint,0),coalesce((p_values->>'cost')::bigint,0),nullif(btrim(p_values->>'barcode'),''),u,v.parent_product_id,vn,coalesce((p_values->>'active')::boolean,true)) returning * into result;
else
 update products set name=nm,product_type=kind,category_id=cat,
 price=case when p_values ? 'price' then (p_values->>'price')::bigint else v.price end,
 cost=case when p_values ? 'cost' then (p_values->>'cost')::bigint else v.cost end,
 barcode=case when p_values ? 'barcode' then nullif(btrim(p_values->>'barcode'),'') else v.barcode end,
 unit=u,variant_name=vn,active=coalesce((p_values->>'active')::boolean,v.active)
 where id=p_product and organization_id=p_org returning * into result;
 if result.parent_product_id is null then
  update products set name=result.name||' — '||variant_name,category_id=result.category_id,product_type=result.product_type,
  active=case when not result.active then false else active end
  where parent_product_id=result.id and organization_id=p_org;
 end if;
end if;
return to_jsonb(result);
end $$;
revoke all on function public.save_product_catalog_atomic(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_product_catalog_atomic(uuid,uuid,jsonb) to service_role;