create or replace function public.create_product_bundle_atomic(p_org uuid,p_values jsonb,p_variants jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare parent jsonb; variant jsonb; saved jsonb; result jsonb:='[]'::jsonb;
begin
 if jsonb_typeof(p_values)<>'object' then raise exception 'Неверные данные товара'; end if;
 if jsonb_typeof(coalesce(p_variants,'[]'::jsonb))<>'array' then raise exception 'Неверные модификации товара'; end if;
 if jsonb_array_length(coalesce(p_variants,'[]'::jsonb))>100 then raise exception 'Слишком много модификаций'; end if;
 parent:=public.save_product_catalog_atomic(p_org,null,p_values-'parent_product_id'-'variant_name');
 for variant in select value from jsonb_array_elements(coalesce(p_variants,'[]'::jsonb)) loop
  if jsonb_typeof(variant)<>'object' then raise exception 'Неверные модификации товара'; end if;
  saved:=public.save_product_catalog_atomic(p_org,null,variant||jsonb_build_object('parent_product_id',parent->>'id'));
  result:=result||jsonb_build_array(saved);
 end loop;
 return jsonb_build_object('product',parent,'variants',result);
end $$;
revoke all on function public.create_product_bundle_atomic(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_product_bundle_atomic(uuid,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
