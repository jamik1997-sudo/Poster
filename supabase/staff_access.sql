create table if not exists private.employee_pins(
 membership_id uuid primary key references public.memberships(id) on delete cascade,
 pin_hash text not null,failed_attempts integer not null default 0,locked_until timestamptz,updated_at timestamptz not null default now()
);
create table if not exists private.pos_sessions(
 token_hash text primary key,membership_id uuid not null references public.memberships(id) on delete cascade,
 expires_at timestamptz not null,created_at timestamptz not null default now()
);
alter table private.employee_pins enable row level security;
alter table private.pos_sessions enable row level security;
revoke all on private.employee_pins,private.pos_sessions from public,anon,authenticated;
grant all on private.employee_pins,private.pos_sessions to service_role;
alter table public.employee_invites add column if not exists job_role_id uuid references public.job_roles(id);

create or replace function private.set_employee_pin(p_org uuid,p_member uuid,p_pin text,p_actor uuid) returns boolean
language plpgsql security invoker set search_path=public,extensions as $$
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin')) then raise exception 'Нет доступа'; end if;
 if not exists(select 1 from memberships where id=p_member and organization_id=p_org and active and (role<>'owner' or user_id=p_actor)) then raise exception 'Сотрудник недоступен'; end if;
 if p_pin is null or p_pin !~ '^[0-9]{6,8}$' then raise exception 'PIN должен содержать 6–8 цифр'; end if;
 insert into private.employee_pins(membership_id,pin_hash) values(p_member,extensions.crypt(p_pin,extensions.gen_salt('bf',10)))
 on conflict(membership_id) do update set pin_hash=excluded.pin_hash,failed_attempts=0,locked_until=null,updated_at=now();
 delete from private.pos_sessions where membership_id=p_member;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_actor,'employee.pin_changed','membership',p_member);
 return true;
end $$;

create or replace function private.unlock_pos(p_org uuid,p_member uuid,p_pin text,p_token_hash text) returns jsonb
language plpgsql security invoker set search_path=public,extensions as $$
declare credential private.employee_pins%rowtype; member memberships%rowtype;
begin
 select * into member from memberships where id=p_member and organization_id=p_org and active;
 if not found then return jsonb_build_object('error','invalid'); end if;
 select * into credential from private.employee_pins where membership_id=p_member for update;
 if not found then return jsonb_build_object('error','invalid'); end if;
 if credential.locked_until>now() then return jsonb_build_object('error','locked'); end if;
 if p_pin is null or p_pin !~ '^[0-9]{6,8}$' or extensions.crypt(p_pin,credential.pin_hash)<>credential.pin_hash then
  update private.employee_pins set failed_attempts=case when failed_attempts>=4 then 0 else failed_attempts+1 end,
   locked_until=case when failed_attempts>=4 then now()+interval '15 minutes' else null end where membership_id=p_member;
  return jsonb_build_object('error','invalid');
 end if;
 update private.employee_pins set failed_attempts=0,locked_until=null where membership_id=p_member;
 delete from private.pos_sessions where expires_at<=now();
 insert into private.pos_sessions(token_hash,membership_id,expires_at) values(p_token_hash,p_member,now()+interval '12 hours');
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,member.user_id,'pos.pin_login','membership',p_member);
 return jsonb_build_object('user_id',member.user_id,'organization_id',p_org,'role',member.role,'expires_at',now()+interval '12 hours');
end $$;

create or replace function private.pos_session_identity(p_hash text) returns jsonb language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('user_id',m.user_id,'organization_id',m.organization_id,'membership_id',m.id) from private.pos_sessions s join memberships m on m.id=s.membership_id where s.token_hash=p_hash and s.expires_at>now() and m.active;
$$;
create or replace function private.revoke_pos_session(p_hash text) returns boolean language plpgsql security invoker set search_path=public as $$
begin delete from private.pos_sessions where token_hash=p_hash;return true;end $$;

create or replace function private.pos_staff(p_org uuid) returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',coalesce(p.full_name,'Сотрудник'),'role',m.role,'locations',coalesce((select jsonb_agg(location_id) from membership_locations where membership_id=m.id),'[]')) order by p.full_name),'[]')
 from memberships m join private.employee_pins pins on pins.membership_id=m.id left join profiles p on p.id=m.user_id where m.organization_id=p_org and m.active;
$$;

create or replace function private.accept_employee_invitation(p_org uuid,p_hash text,p_user uuid,p_email text) returns uuid
language plpgsql security invoker set search_path=public as $$
declare invitation employee_invites%rowtype; mid uuid;
begin
 select * into invitation from employee_invites where organization_id=p_org and token_hash=p_hash for update;
 if not found or lower(invitation.email)<>lower(p_email) or invitation.expires_at<now() then raise exception 'Приглашение недоступно'; end if;
 if invitation.accepted_at is not null then
  select id into mid from memberships where organization_id=p_org and user_id=p_user and active;
  if mid is null then raise exception 'Приглашение уже использовано'; end if;
  return mid;
 end if;
 if not exists(select 1 from memberships where organization_id=p_org and user_id=invitation.invited_by and active and role in('owner','admin')) then raise exception 'Приглашение отозвано'; end if;
 if invitation.role not in('admin','manager','cashier','seller','waiter','storekeeper') then raise exception 'Неверная роль'; end if;
 if invitation.job_role_id is not null and not exists(select 1 from job_roles where id=invitation.job_role_id and organization_id=p_org and role_code=invitation.role and active) then raise exception 'Должность недоступна'; end if;
 if exists(select 1 from unnest(invitation.location_ids) l where not exists(select 1 from locations where id=l and organization_id=p_org and active)) then raise exception 'Филиал недоступен'; end if;
 perform pg_advisory_xact_lock(hashtext(p_org::text));
 select id into mid from memberships where organization_id=p_org and user_id=p_user;
 if mid is null then
  if (select count(*) from memberships where organization_id=p_org and active)>=(select max_users from organization_limits where organization_id=p_org) then raise exception 'Достигнут лимит сотрудников'; end if;
  insert into memberships(organization_id,user_id,role,job_role_id) values(p_org,p_user,invitation.role,invitation.job_role_id) returning id into mid;
 else
  if exists(select 1 from memberships where id=mid and role='owner') then raise exception 'Владельцу не требуется приглашение'; end if;
  update memberships set role=invitation.role,active=true,job_role_id=invitation.job_role_id where id=mid;
 end if;
 delete from membership_locations where membership_id=mid;
 insert into membership_locations(membership_id,location_id) select mid,l from unnest(invitation.location_ids) l;
 update employee_invites set accepted_at=now() where id=invitation.id;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id) values(p_org,p_user,'employee.invitation_accepted','membership',mid);
 return mid;
end $$;

revoke all on function private.set_employee_pin(uuid,uuid,text,uuid),private.unlock_pos(uuid,uuid,text,text),private.pos_session_identity(text),private.revoke_pos_session(text),private.pos_staff(uuid),private.accept_employee_invitation(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function private.set_employee_pin(uuid,uuid,text,uuid),private.unlock_pos(uuid,uuid,text,text),private.pos_session_identity(text),private.revoke_pos_session(text),private.pos_staff(uuid),private.accept_employee_invitation(uuid,text,uuid,text) to service_role;
notify pgrst,'reload schema';
