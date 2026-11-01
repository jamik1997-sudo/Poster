-- Optional loyalty settings. Existing firms keep their current behaviour until enabled.
create table if not exists public.loyalty_settings (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 enabled boolean not null default false,
 max_payment_percent numeric(5,2) not null default 50 check(max_payment_percent between 0 and 100),
 welcome_bonus bigint not null default 0 check(welcome_bonus>=0),
 automatic_groups boolean not null default false
);
alter table public.loyalty_settings enable row level security;
revoke all on public.loyalty_settings from public,anon,authenticated;
grant select,insert,update,delete on public.loyalty_settings to service_role;
alter table public.customer_groups add column if not exists cashback_percent numeric(5,2) not null default 0 check(cashback_percent between 0 and 100);
alter table public.customer_group_members add column if not exists automatic boolean not null default false;
alter table public.sales add column if not exists bonus_spent bigint not null default 0 check(bonus_spent>=0);
alter table public.sales add column if not exists bonus_earned bigint not null default 0 check(bonus_earned>=0);
alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check check(method in('cash','card','mixed','other','bonus'));

create or replace function public.loyalty_quote(p_org uuid,p_customer uuid,p_subtotal bigint) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare cfg loyalty_settings%rowtype; balance bigint; spent bigint; grp uuid; dp numeric:=0; cp numeric:=0; gd numeric; gc numeric;
begin
 select * into cfg from loyalty_settings where organization_id=p_org;
 if not found or not cfg.enabled or p_customer is null then return jsonb_build_object('enabled',false,'discount',0,'cashback_percent',0,'balance',0,'max_payment_percent',0); end if;
 select bonus_balance into balance from customers where id=p_customer and organization_id=p_org;
 if not found then raise exception 'Клиент не найден'; end if;
 if p_subtotal is null or p_subtotal<0 then raise exception 'Неверная сумма'; end if;
 if cfg.automatic_groups then
  select coalesce(sum(total-bonus_spent),0) into spent from sales where organization_id=p_org and customer_id=p_customer and status='paid';
  select id,discount_percent,cashback_percent into grp,dp,cp from customer_groups where organization_id=p_org and active and min_spend<=spent order by min_spend desc,id limit 1;
 end if;
 select coalesce(max(g.discount_percent),0),coalesce(max(g.cashback_percent),0) into gd,gc from customer_groups g join customer_group_members m on m.group_id=g.id
 where m.organization_id=p_org and m.customer_id=p_customer and not m.automatic and g.organization_id=p_org and g.active;
 dp:=greatest(coalesce(dp,0),gd); cp:=greatest(coalesce(cp,0),gc);
 select greatest(dp,coalesce(max(value) filter(where program_type='discount'),0)),greatest(cp,coalesce(max(value) filter(where program_type='cashback'),0)) into dp,cp
 from loyalty_programs where organization_id=p_org and active and min_order<=p_subtotal;
 return jsonb_build_object('enabled',true,'discount',round(p_subtotal*dp/100),'cashback_percent',cp,'balance',greatest(balance,0),'max_payment_percent',cfg.max_payment_percent,'group_id',grp);
end $$;

create or replace function public.customer_create_with_loyalty(p_org uuid,p_name text,p_phone text,p_birthday date,p_actor uuid) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare amount bigint; c customers%rowtype;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in('owner','admin','manager','cashier','seller')) then raise exception 'Нет доступа'; end if;
 if length(btrim(p_name))=0 or length(p_name)>160 then raise exception 'Введите имя клиента'; end if;
 select welcome_bonus into amount from loyalty_settings where organization_id=p_org and enabled;
 insert into customers(organization_id,name,phone,birthday,bonus_balance) values(p_org,btrim(p_name),p_phone,p_birthday,coalesce(amount,0)) returning * into c;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'customer.created','customer',c.id,jsonb_build_object('welcome_bonus',coalesce(amount,0)));
 return to_jsonb(c);
end $$;

create or replace function public.loyalty_sale_status() returns trigger
language plpgsql security invoker set search_path=public as $$
declare q jsonb; balance bigint; spent bigint;
begin
 if old.status=new.status then return new; end if;
 if new.status='paid' then
  select coalesce(sum(amount),0) into new.bonus_spent from payments where sale_id=new.id and method='bonus';
  if new.customer_id is null then
   if new.bonus_spent>0 then raise exception 'Выберите клиента для оплаты бонусами'; end if;
   return new;
  end if;
  select bonus_balance into balance from customers where id=new.customer_id and organization_id=new.organization_id for update;
  q:=public.loyalty_quote(new.organization_id,new.customer_id,new.subtotal);
  if new.bonus_spent>0 and (not (q->>'enabled')::boolean or new.bonus_spent>greatest(balance,0) or new.bonus_spent>floor(new.total*(q->>'max_payment_percent')::numeric/100)) then raise exception 'Превышен баланс или лимит оплаты бонусами'; end if;
  new.bonus_earned:=floor((new.total-new.bonus_spent)*(q->>'cashback_percent')::numeric/100);
  update customers set bonus_balance=bonus_balance-new.bonus_spent+new.bonus_earned where id=new.customer_id and organization_id=new.organization_id;
 elsif old.status='paid' and new.status in('refunded','void') and new.customer_id is not null then
  -- A spent cashback can leave a debt; never mint replacement bonuses on refund.
  update customers set bonus_balance=bonus_balance+old.bonus_spent-old.bonus_earned where id=new.customer_id and organization_id=new.organization_id;
 end if;
 return new;
end $$;
drop trigger if exists loyalty_sale_status on public.sales;
create trigger loyalty_sale_status before update of status on public.sales for each row execute function public.loyalty_sale_status();

create or replace function public.loyalty_refresh_group() returns trigger
language plpgsql security invoker set search_path=public as $$
declare q jsonb; gid uuid;
begin
 if new.customer_id is null or old.status=new.status then return new; end if;
 q:=public.loyalty_quote(new.organization_id,new.customer_id,0); gid:=(q->>'group_id')::uuid;
 delete from customer_group_members where organization_id=new.organization_id and customer_id=new.customer_id and automatic;
 if gid is not null then insert into customer_group_members(organization_id,customer_id,group_id,automatic) values(new.organization_id,new.customer_id,gid,true) on conflict(group_id,customer_id) do nothing; end if;
 return new;
end $$;
drop trigger if exists loyalty_refresh_group on public.sales;
create trigger loyalty_refresh_group after update of status on public.sales for each row execute function public.loyalty_refresh_group();

-- Preserve the existing stock/variant/modifier checks in the sales implementation.
do $$ declare f text;
begin
 select pg_get_functiondef('public.create_sale_atomic(uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid)'::regprocedure) into f;
 if position('public.loyalty_quote' in f)=0 then
  if position('v_total:=v_subtotal-coalesce(p_discount,0);' in f)=0 then raise exception 'Unexpected sales function; review migration before applying'; end if;
  f:=replace(f,'v_total:=v_subtotal-coalesce(p_discount,0);','p_discount:=greatest(coalesce(p_discount,0),(public.loyalty_quote(p_org,p_customer,v_subtotal)->>''discount'')::bigint); v_total:=v_subtotal-p_discount;');
 end if;
 f:=replace(f,'not in(''cash'',''card'',''other'')','not in(''cash'',''card'',''other'',''bonus'')');
 execute f;
end $$;
revoke all on function public.loyalty_quote(uuid,uuid,bigint),public.customer_create_with_loyalty(uuid,text,text,date,uuid),public.loyalty_sale_status(),public.loyalty_refresh_group() from public,anon,authenticated;
grant execute on function public.loyalty_quote(uuid,uuid,bigint),public.customer_create_with_loyalty(uuid,text,text,date,uuid),public.loyalty_sale_status(),public.loyalty_refresh_group() to service_role;
notify pgrst,'reload schema';
