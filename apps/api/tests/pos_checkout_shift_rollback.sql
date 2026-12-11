-- Run only against a migrated non-production database. No fixture is committed.
begin;
do $$
declare
    org uuid; actor uuid; loc uuid; wh uuid; product uuid; shift uuid;
    key text := 'posv2_' || gen_random_uuid()::text;
    line_items jsonb; split jsonb := '[{"method":"cash","amount":4000},{"method":"card","amount":6000}]';
    receipt jsonb; receipt_again jsonb; preview jsonb; closed jsonb;
    rejected boolean := false;
begin
    select user_id into actor from memberships where active and role in ('owner','admin') limit 1;
    assert actor is not null, 'Test database needs one existing authenticated test user';
    insert into organizations(name) values('POS checkout test') returning id into org;
    insert into memberships(organization_id,user_id,role,active) values(org,actor,'owner',true);
    insert into locations(organization_id,name) values(org,'Test location') returning id into loc;
    insert into warehouses(organization_id,location_id,name) values(org,loc,'Test warehouse') returning id into wh;
    insert into products(organization_id,name,product_type,price,track_stock) values(org,'Test item','product',10000,true) returning id into product;
    insert into shifts(organization_id,location_id,opened_by,opening_cash) values(org,loc,actor,50000) returning id into shift;
    insert into stock_balances(warehouse_id,product_id,quantity) values(wh,product,10);
    line_items := jsonb_build_array(jsonb_build_object('product_id',product,'quantity',1,'modifier_ids','[]'::jsonb));

    receipt := public.pos_checkout_once(key,org,loc,wh,shift,null,null,0,line_items,split,actor);
    receipt_again := public.pos_checkout_once(key,org,loc,wh,shift,null,null,0,line_items,split,actor);
    assert receipt = receipt_again, 'Replay returns the first receipt';
    assert (select count(*)=1 from sales where organization_id=org), 'No duplicate receipt';
    assert (select quantity=9 from stock_balances where warehouse_id=wh and product_id=product), 'Stock deducted only once';
    assert (select sum(amount)=10000 from payments where sale_id=(receipt->>'id')::uuid), 'Payment breakdown retained';

    begin
      perform public.pos_checkout_once(key,org,loc,wh,shift,null,null,1,line_items,split,actor);
    exception when invalid_parameter_value then rejected := true;
    end;
    assert rejected, 'A reused key cannot change the first receipt';

    perform public.pos_record_shift_cash(org,shift,actor,'income',2000,null,'Test cash in');
    perform public.pos_record_shift_cash(org,shift,actor,'expense',500,null,'Test cash out');
    preview := public.pos_shift_cash_summary(org,shift,actor);
    assert (preview->>'expected_cash')::int = 55500, 'Card is excluded; cash, deposits and expenses reconcile';
    rejected := false;
    begin
      perform public.pos_close_shift(org,shift,actor,55400,54000);
    exception when invalid_parameter_value then rejected := true;
    end;
    assert rejected, 'Never close from a stale preview';
    closed := public.pos_close_shift(org,shift,actor,55400,55500);
    assert closed->>'status'='closed' and (closed->>'cash_difference')::int=-100, 'Closing reconciliation recorded';
    assert public.pos_close_shift(org,shift,actor,55400,55500)=public.pos_shift_cash_summary(org,shift,actor), 'Retry after lost close response is safe';
    assert public.pos_checkout_once(key,org,loc,wh,shift,null,null,0,line_items,split,actor)=receipt, 'Committed receipt can be acknowledged after close';

    perform public.pos_refund_locked(org,(receipt->>'id')::uuid,wh,actor);
    assert (select quantity=10 from stock_balances where warehouse_id=wh and product_id=product), 'Refund restores stock';
    assert (public.pos_shift_cash_summary(org,shift,actor)->>'expected_cash')::int=55500, 'Historical close snapshots do not change after refunds';
end $$;
rollback;
