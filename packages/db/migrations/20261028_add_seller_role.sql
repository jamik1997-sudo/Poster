alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('owner','admin','manager','cashier','seller','waiter','storekeeper'));

alter table public.job_roles drop constraint if exists job_roles_role_code_check;
alter table public.job_roles add constraint job_roles_role_code_check
  check (role_code in ('admin','manager','cashier','seller','waiter','storekeeper'));
