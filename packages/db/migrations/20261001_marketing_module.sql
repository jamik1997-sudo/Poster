create table if not exists public.customer_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  min_spend bigint not null default 0 check (min_spend >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id,name)
);
create table if not exists public.customer_group_members (
  group_id uuid not null references public.customer_groups(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id,customer_id)
);
create table if not exists public.loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  program_type text not null check (program_type in ('discount','cashback')),
  value numeric(5,2) not null check (value between 0 and 100),
  min_order bigint not null default 0 check (min_order >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  discount_percent numeric(5,2) not null check (discount_percent between 0 and 100),
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create table if not exists public.promotion_exclusions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  promotion_id uuid not null references public.promotions(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  reason text,
  created_at timestamptz not null default now(),
  unique (promotion_id,product_id)
);
create index if not exists customer_groups_org_idx on public.customer_groups(organization_id);
create index if not exists customer_group_members_org_idx on public.customer_group_members(organization_id);
create index if not exists customer_group_members_customer_idx on public.customer_group_members(customer_id);
create index if not exists loyalty_programs_org_idx on public.loyalty_programs(organization_id);
create index if not exists promotions_org_idx on public.promotions(organization_id);
create index if not exists promotion_exclusions_org_idx on public.promotion_exclusions(organization_id);
alter table public.customer_groups enable row level security;
alter table public.customer_group_members enable row level security;
alter table public.loyalty_programs enable row level security;
alter table public.promotions enable row level security;
alter table public.promotion_exclusions enable row level security;
revoke all on public.customer_groups,public.customer_group_members,public.loyalty_programs,public.promotions,public.promotion_exclusions from public,anon,authenticated;
grant select,insert,update,delete on public.customer_groups,public.customer_group_members,public.loyalty_programs,public.promotions,public.promotion_exclusions to service_role;
