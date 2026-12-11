-- Apply before deploying the new backend, then deploy the cashier UI.
-- v2 keys must never be sent through the legacy two-call reservation flow.
begin;

create table if not exists private.pos_checkout_requests (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    request_key text not null,
    actor_id uuid not null,
    payload jsonb not null,
    response jsonb not null,
    created_at timestamptz not null default now(),
    primary key (organization_id, request_key)
);
alter table private.pos_checkout_requests enable row level security;
revoke all on private.pos_checkout_requests from public, anon, authenticated;
grant select, insert on private.pos_checkout_requests to service_role;

create or replace function public.pos_checkout_once(
    p_key text, p_org uuid, p_location uuid, p_warehouse uuid, p_shift uuid,
    p_customer uuid, p_certificate uuid, p_discount bigint, p_lines jsonb,
    p_payments jsonb, p_actor uuid
) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
    request_payload jsonb;
    existing private.pos_checkout_requests%rowtype;
    sale_id uuid;
    receipt jsonb;
begin
    if p_key is null or p_key !~ '^posv2_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Неверный номер запроса';
    end if;
    if not exists (select 1 from memberships where organization_id=p_org and user_id=p_actor and active
                   and role in ('owner','admin','manager','cashier','seller','waiter')) then
        raise exception 'Нет доступа';
    end if;
    request_payload := jsonb_build_object('location',p_location,'warehouse',p_warehouse,'shift',p_shift,
        'customer',p_customer,'certificate',p_certificate,'discount',p_discount,'lines',p_lines,'payments',p_payments);
    -- The same organization lock also serializes cash operations and shift close.
    perform pg_advisory_xact_lock(hashtext(p_org::text));
    select * into existing from private.pos_checkout_requests
        where organization_id=p_org and request_key=p_key;
    if found then
        if existing.payload is distinct from request_payload or existing.actor_id is distinct from p_actor then
            raise exception using errcode='22023', message='Номер запроса уже использован для другого чека';
        end if;
        return existing.response;
    end if;
    if p_shift is null then raise exception 'Для продажи откройте кассовую смену'; end if;
    if p_certificate is null then
        sale_id := public.create_sale_atomic(p_org,p_location,p_warehouse,p_shift,p_customer,p_discount,p_lines,p_payments,p_actor);
    else
        sale_id := private.create_sale_with_certificate_atomic(p_org,p_location,p_warehouse,p_shift,p_customer,p_discount,p_lines,p_certificate,p_actor);
    end if;
    select jsonb_build_object('id',s.id,'receipt_no',s.receipt_no,'status',s.status,'total',s.total,'created_at',s.created_at)
        into strict receipt from sales s where s.id=sale_id and s.organization_id=p_org;
    insert into private.pos_checkout_requests(organization_id,request_key,actor_id,payload,response)
        values (p_org,p_key,p_actor,request_payload,receipt);
    return receipt;
end $$;
revoke all on function public.pos_checkout_once(text,uuid,uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.pos_checkout_once(text,uuid,uuid,uuid,uuid,uuid,uuid,bigint,jsonb,jsonb,uuid) to service_role;

alter table public.shifts add column if not exists closing_expected_cash bigint;

create or replace function public.pos_shift_cash_summary(p_org uuid,p_shift uuid,p_actor uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare s shifts%rowtype; cash_sales bigint; cash_in bigint; cash_out bigint; expected bigint;
begin
    if not exists(select 1 from memberships where organization_id=p_org and user_id=p_actor and active
                  and role in ('owner','admin','manager','cashier','seller')) then
        raise exception 'Нет доступа';
    end if;
    select * into s from shifts where organization_id=p_org and id=p_shift;
    if not found then raise exception 'Смена не найдена'; end if;
    -- Refunds void the receipt for its own shift. A cash payout for a previous
    -- shift needs a separate current-shift expense; old snapshots never change.
    select coalesce(sum(p.amount),0) into cash_sales from payments p join sales r on r.id=p.sale_id
        where r.organization_id=p_org and r.shift_id=p_shift and r.status='paid' and p.method='cash';
    select coalesce(sum(amount) filter (where movement_type='income'),0),
           coalesce(sum(amount) filter (where movement_type='expense'),0)
        into cash_in,cash_out from cash_movements
        where organization_id=p_org and shift_id=p_shift and status='posted' and transfer_id is null;
    expected := coalesce(s.opening_cash,0)+cash_sales+cash_in-cash_out;
    return jsonb_build_object('id',s.id,'location_id',s.location_id,'status',s.status,
        'opening_cash',s.opening_cash,'cash_sales',cash_sales,'cash_in',cash_in,'cash_out',cash_out,
        'expected_cash',case when s.status='open' then expected else s.closing_expected_cash end,
        'closing_cash',s.closing_cash,'cash_difference',s.closing_cash-s.closing_expected_cash);
end $$;
revoke all on function public.pos_shift_cash_summary(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.pos_shift_cash_summary(uuid,uuid,uuid) to service_role;

create or replace function public.pos_close_shift(p_org uuid,p_shift uuid,p_actor uuid,p_actual bigint,p_expected bigint)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare report jsonb; expected bigint;
begin
    if p_actual is null or p_actual < 0 then raise exception 'Введите фактическую наличность'; end if;
    perform pg_advisory_xact_lock(hashtext(p_org::text));
    report := public.pos_shift_cash_summary(p_org,p_shift,p_actor);
    if report->>'status' <> 'open' then
        if (report->>'closing_cash')::bigint = p_actual
            and (report->>'expected_cash')::bigint is not distinct from p_expected then return report; end if;
        raise exception 'Смена уже закрыта';
    end if;
    expected := (report->>'expected_cash')::bigint;
    if p_expected is distinct from expected then
        raise exception using errcode='22023',message='Сумма в кассе изменилась. Обновите сверку';
    end if;
    update shifts set status='closed',closing_cash=p_actual,closing_expected_cash=expected,
        closed_by=p_actor,closed_at=now() where id=p_shift and organization_id=p_org;
    return report || jsonb_build_object('status','closed','closing_cash',p_actual,'cash_difference',p_actual-expected);
end $$;
revoke all on function public.pos_close_shift(uuid,uuid,uuid,bigint,bigint) from public, anon, authenticated;
grant execute on function public.pos_close_shift(uuid,uuid,uuid,bigint,bigint) to service_role;

create or replace function public.pos_record_shift_cash(p_org uuid,p_shift uuid,p_actor uuid,
    p_kind text,p_amount bigint,p_category text,p_note text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare report jsonb; movement cash_movements%rowtype;
begin
    if p_kind is null or p_kind not in ('income','expense') or p_amount is null or p_amount<=0 then
        raise exception 'Неверная денежная операция';
    end if;
    perform pg_advisory_xact_lock(hashtext(p_org::text));
    report := public.pos_shift_cash_summary(p_org,p_shift,p_actor);
    if report->>'status' <> 'open' then raise exception 'Смена уже закрыта'; end if;
    insert into cash_movements(organization_id,shift_id,movement_type,amount,category,note,created_by)
        values(p_org,p_shift,p_kind,p_amount,p_category,p_note,p_actor) returning * into movement;
    return to_jsonb(movement);
end $$;
revoke all on function public.pos_record_shift_cash(uuid,uuid,uuid,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.pos_record_shift_cash(uuid,uuid,uuid,text,bigint,text,text) to service_role;

create or replace function public.pos_refund_locked(p_org uuid,p_sale uuid,p_warehouse uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
    perform pg_advisory_xact_lock(hashtext(p_org::text));
    if not exists(select 1 from sales where id=p_sale and organization_id=p_org) then
        raise exception 'Чек не найден';
    end if;
    perform public.refund_sale_atomic(p_sale,p_warehouse,p_actor);
end $$;
revoke all on function public.pos_refund_locked(uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.pos_refund_locked(uuid,uuid,uuid,uuid) to service_role;

commit;
