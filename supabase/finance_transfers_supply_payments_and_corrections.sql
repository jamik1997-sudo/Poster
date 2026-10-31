alter table public.cash_movements add column if not exists transfer_id uuid;
alter table public.cash_movements add column if not exists status text not null default 'posted' check(status in ('posted','cancelled'));
alter table public.cash_movements add column if not exists cancellation_reason text;
alter table public.cash_movements add column if not exists cancelled_at timestamptz;
alter table public.cash_movements add column if not exists stock_document_id uuid references public.stock_docs(id) on delete restrict;
create index if not exists cash_movements_document_idx on public.cash_movements(stock_document_id) where stock_document_id is not null;
create index if not exists cash_movements_transfer_idx on public.cash_movements(organization_id,transfer_id) where transfer_id is not null;
create or replace function public.finance_transfer_atomic(p_org uuid,p_from uuid,p_to uuid,p_amount bigint,p_note text,p_request uuid,p_actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare oldrow cash_movements%rowtype;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,0));
 if p_request is null or p_from=p_to or p_amount is null or p_amount<=0 then raise exception 'Проверьте счета и сумму'; end if;
 select * into oldrow from cash_movements where organization_id=p_org and transfer_id=p_request and movement_type='expense';
 if found then
  if oldrow.account_id<>p_from or oldrow.amount<>p_amount or not exists(select 1 from cash_movements where organization_id=p_org and transfer_id=p_request and movement_type='income' and account_id=p_to) then raise exception 'Ключ запроса уже использован'; end if;
  return jsonb_build_object('transfer_id',p_request,'status',oldrow.status);
 end if;
 if (select count(*) from finance_accounts where organization_id=p_org and id in(p_from,p_to) and active)<>2 then raise exception 'Счёт недоступен'; end if;
 insert into cash_movements(organization_id,movement_type,amount,account_id,transfer_id,note,created_by)
 values(p_org,'expense',p_amount,p_from,p_request,p_note,p_actor),(p_org,'income',p_amount,p_to,p_request,p_note,p_actor);
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'finance.transfer','cash_transfer',p_request,jsonb_build_object('from',p_from,'to',p_to,'amount',p_amount));
 return jsonb_build_object('transfer_id',p_request,'status','posted');
end $$;
create or replace function public.finance_cancel_atomic(p_org uuid,p_movement uuid,p_reason text,p_actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare m cash_movements%rowtype; oldrows jsonb;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,0));
 select * into m from cash_movements where id=p_movement and organization_id=p_org for update;
 if not found then raise exception 'Операция не найдена'; end if;
 if m.status='cancelled' then return jsonb_build_object('id',m.id,'status','cancelled'); end if;
 if m.shift_id is not null then raise exception 'Кассовая операция связана со сменой. Исправьте её через кассу'; end if;
 if coalesce(length(btrim(p_reason)),0)=0 then raise exception 'Укажите причину'; end if;
 select jsonb_agg(to_jsonb(c)) into oldrows from cash_movements c where organization_id=p_org and (id=m.id or (m.transfer_id is not null and transfer_id=m.transfer_id));
 update cash_movements set status='cancelled',cancellation_reason=p_reason,cancelled_at=now() where organization_id=p_org and (id=m.id or(m.transfer_id is not null and transfer_id=m.transfer_id));
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'finance.cancel','cash_movement',m.id,jsonb_build_object('reason',p_reason,'before',oldrows));
 return jsonb_build_object('id',m.id,'status','cancelled');
end $$;
create or replace function public.finance_edit_atomic(p_org uuid,p_movement uuid,p_kind text,p_amount bigint,p_account uuid,p_category text,p_note text,p_actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare m cash_movements%rowtype; d stock_docs%rowtype; debt numeric;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,0));
 select * into m from cash_movements where id=p_movement and organization_id=p_org for update;
 if not found or m.status<>'posted' then raise exception 'Операция недоступна'; end if;
 if m.shift_id is not null or m.transfer_id is not null then raise exception 'Для перевода используйте отмену обеих проводок; кассовые операции меняются через кассу'; end if;
 if p_kind not in('income','expense') or p_amount is null or p_amount<=0 then raise exception 'Неверная сумма или тип'; end if;
 if p_account is not null and not exists(select 1 from finance_accounts where id=p_account and organization_id=p_org and active) then raise exception 'Счёт недоступен'; end if;
 if p_category is not null and not exists(select 1 from finance_categories where organization_id=p_org and name=p_category and active and kind=p_kind) then raise exception 'Категория недоступна'; end if;
 if m.stock_document_id is not null then
  select * into d from stock_docs where id=m.stock_document_id and organization_id=p_org for update;
  if d.status<>'posted' or p_kind<>'expense' then raise exception 'Оплата поставки должна быть расходом по действующей поставке'; end if;
  select coalesce(sum(quantity*unit_cost),0) into debt from stock_doc_items where document_id=d.id;
  debt:=debt-coalesce((select sum(amount) from cash_movements where stock_document_id=d.id and status='posted' and id<>m.id),0);
  if p_amount>debt then raise exception 'Сумма превышает задолженность'; end if;
 end if;
 update cash_movements set movement_type=p_kind,amount=p_amount,account_id=p_account,category=p_category,note=p_note where id=m.id;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'finance.edit','cash_movement',m.id,jsonb_build_object('before',to_jsonb(m),'amount',p_amount,'account',p_account));
 return jsonb_build_object('id',m.id,'status','posted');
end $$;
create or replace function public.finance_pay_supply_atomic(p_org uuid,p_document uuid,p_account uuid,p_amount bigint,p_note text,p_actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare d stock_docs%rowtype; debt numeric; mid uuid;
begin
 if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active and role in ('owner','admin','manager')) then raise exception 'Нет доступа'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,0));
 select * into d from stock_docs where id=p_document and organization_id=p_org for update;
 if not found or d.doc_type<>'receipt' or d.status<>'posted' then raise exception 'Действующая поставка не найдена'; end if;
 if not exists(select 1 from finance_accounts where id=p_account and organization_id=p_org and active) then raise exception 'Счёт недоступен'; end if;
 select coalesce(sum(quantity*unit_cost),0) into debt from stock_doc_items where document_id=d.id;
 debt:=debt-coalesce((select sum(amount) from cash_movements where stock_document_id=d.id and status='posted'),0);
 if p_amount is null or p_amount<=0 or p_amount>debt then raise exception 'Сумма превышает задолженность или не указана'; end if;
 insert into cash_movements(organization_id,movement_type,amount,account_id,stock_document_id,note,created_by) values(p_org,'expense',p_amount,p_account,d.id,p_note,p_actor) returning id into mid;
 insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,details) values(p_org,p_actor,'finance.supply_payment','cash_movement',mid,jsonb_build_object('document',d.id,'amount',p_amount));
 return jsonb_build_object('id',mid,'remaining',debt-p_amount);
end $$;
revoke all on function public.finance_transfer_atomic(uuid,uuid,uuid,bigint,text,uuid,uuid),public.finance_cancel_atomic(uuid,uuid,text,uuid),public.finance_edit_atomic(uuid,uuid,text,bigint,uuid,text,text,uuid),public.finance_pay_supply_atomic(uuid,uuid,uuid,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.finance_transfer_atomic(uuid,uuid,uuid,bigint,text,uuid,uuid),public.finance_cancel_atomic(uuid,uuid,text,uuid),public.finance_edit_atomic(uuid,uuid,text,bigint,uuid,text,text,uuid),public.finance_pay_supply_atomic(uuid,uuid,uuid,bigint,text,uuid) to service_role;
do $$ declare f text; begin
select pg_get_functiondef('public.cancel_stock_document(uuid,uuid,uuid,text)'::regprocedure) into f;
f:=replace(f,'if d.status<>''posted'' or d.doc_type','if exists(select 1 from cash_movements where stock_document_id=d.id and status=''posted'') then raise exception ''Сначала отмените оплату поставки в финансах''; end if; if d.status<>''posted'' or d.doc_type');
execute f;
end $$;