-- Platform-admin stock reset. The backend authenticates platform admins before
-- invoking this private, service-role-only function.
create schema if not exists private;

create or replace function private.clear_stock_balances(p_org uuid, p_actor uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  affected integer := 0;
  total_before numeric := 0;
begin
  if not exists (select 1 from public.organizations where id = p_org) then
    raise exception 'organization not found';
  end if;

  select count(*), coalesce(sum(abs(sb.quantity)), 0)
    into affected, total_before
  from public.stock_balances sb
  join public.warehouses w on w.id = sb.warehouse_id
  where w.organization_id = p_org
    and sb.quantity <> 0;

  update public.stock_balances sb
     set quantity = 0,
         updated_at = now()
    from public.warehouses w
   where w.id = sb.warehouse_id
     and w.organization_id = p_org
     and sb.quantity <> 0;

  insert into public.audit_logs(
    organization_id, user_id, action, entity_type, entity_id, details
  ) values (
    p_org, p_actor, 'platform.stock.cleared', 'organization', p_org,
    jsonb_build_object('positions', affected, 'absolute_quantity_before', total_before)
  );

  return affected;
end
$$;

revoke all on function private.clear_stock_balances(uuid, uuid) from public, anon, authenticated;
grant execute on function private.clear_stock_balances(uuid, uuid) to service_role;
