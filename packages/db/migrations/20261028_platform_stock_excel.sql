-- Atomic import of stock balances from the platform-admin Excel template.
create or replace function private.import_stock_balances(
  p_org uuid,
  p_actor uuid,
  p_rows jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  warehouse_uuid uuid;
  product_uuid uuid;
  qty numeric;
  imported integer := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'empty import';
  end if;
  if jsonb_array_length(p_rows) > 10000 then
    raise exception 'too many rows';
  end if;

  for item in select * from jsonb_array_elements(p_rows) loop
    warehouse_uuid := (item->>'warehouse_id')::uuid;
    product_uuid := (item->>'product_id')::uuid;
    qty := (item->>'quantity')::numeric;

    if qty < 0 then raise exception 'negative quantity'; end if;
    if not exists (
      select 1 from public.warehouses
      where id = warehouse_uuid and organization_id = p_org
    ) then raise exception 'invalid warehouse'; end if;
    if not exists (
      select 1 from public.products
      where id = product_uuid and organization_id = p_org
    ) then raise exception 'invalid product'; end if;

    insert into public.stock_balances(warehouse_id, product_id, quantity)
    values(warehouse_uuid, product_uuid, qty)
    on conflict(warehouse_id, product_id)
    do update set quantity = excluded.quantity, updated_at = now();

    imported := imported + 1;
  end loop;

  insert into public.audit_logs(
    organization_id, user_id, action, entity_type, entity_id, details
  ) values (
    p_org, p_actor, 'platform.stock.imported', 'organization', p_org,
    jsonb_build_object('rows', imported)
  );

  return imported;
end
$$;

revoke all on function private.import_stock_balances(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function private.import_stock_balances(uuid, uuid, jsonb) to service_role;
