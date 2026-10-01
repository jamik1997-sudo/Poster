create or replace function private.revoke_organization_session(p_org uuid,p_session uuid)
returns boolean
language plpgsql security definer
set search_path=''
as $$
begin
  delete from auth.sessions s
  using public.memberships m
  where s.id=p_session and m.user_id=s.user_id and m.organization_id=p_org and m.active=true;
  return found;
end
$$;
revoke execute on function private.revoke_organization_session(uuid,uuid) from public,anon,authenticated;
grant execute on function private.revoke_organization_session(uuid,uuid) to service_role;
