create table if not exists public.job_roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  role_code text not null check (role_code in ('admin','manager','cashier','waiter','storekeeper')),
  permissions jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id,name)
);
create table if not exists public.registers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  code text not null check (char_length(code) between 2 and 40),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id,code)
);
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (char_length(provider) between 1 and 80),
  account_label text,
  enabled boolean not null default false,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id,provider)
);
create index if not exists job_roles_org_idx on public.job_roles(organization_id);
create index if not exists registers_org_idx on public.registers(organization_id);
create index if not exists registers_location_idx on public.registers(location_id);
create index if not exists integrations_org_idx on public.integrations(organization_id);
alter table public.job_roles enable row level security;
alter table public.registers enable row level security;
alter table public.integrations enable row level security;
revoke all on public.job_roles,public.registers,public.integrations from public,anon,authenticated;
grant select,insert,update,delete on public.job_roles,public.registers,public.integrations to service_role;

create or replace function private.organization_sessions(p_org uuid)
returns table(session_id uuid,user_id uuid,email text,created_at timestamptz,updated_at timestamptz,aal text,user_agent text,ip text)
language sql security definer
set search_path=''
as $$
  select s.id,s.user_id,u.email,s.created_at,s.updated_at,s.aal::text,s.user_agent,s.ip::text
  from auth.sessions s
  join auth.users u on u.id=s.user_id
  join public.memberships m on m.user_id=s.user_id
  where m.organization_id=p_org and m.active=true
  order by s.updated_at desc
  limit 500
$$;
revoke execute on function private.organization_sessions(uuid) from public,anon,authenticated;
grant execute on function private.organization_sessions(uuid) to service_role;
