create unique index if not exists job_roles_org_id_unique on public.job_roles(organization_id,id);
alter table public.memberships add column if not exists job_role_id uuid;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.memberships'::regclass and conname='memberships_job_role_org_fk') then
  alter table public.memberships add constraint memberships_job_role_org_fk foreign key(organization_id,job_role_id) references public.job_roles(organization_id,id);
 end if;
end $$;
notify pgrst,'reload schema';
