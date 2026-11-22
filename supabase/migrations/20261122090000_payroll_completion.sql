alter table public.payroll_entries add column if not exists note text;

create unique index if not exists payroll_entries_unique_period
  on public.payroll_entries(organization_id,membership_id,period_start,period_end);

notify pgrst, 'reload schema';
