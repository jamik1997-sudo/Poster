-- Run with inventory_cancellation.sql in one transaction, then roll back.
do $$
declare org uuid; actor uuid; loc uuid; wh uuid; p uuid; first_count uuid; second_count uuid; rejected boolean:=false;
begin
 select user_id into actor from memberships where active and role in('owner','admin') limit 1;
 insert into organizations(name) values('Inventory reversal verification') returning id into org;
 insert into memberships(organization_id,user_id,role,active) values(org,actor,'owner',true);
 insert into locations(organization_id,name) values(org,'Test location') returning id into loc;
 insert into warehouses(organization_id,location_id,name) values(org,loc,'Test warehouse') returning id into wh;
 insert into products(organization_id,name) values(org,'Test item') returning id into p;
 insert into stock_balances(warehouse_id,product_id,quantity) values(wh,p,10);
 first_count:=private.submit_inventory_for_review(org,wh,null,jsonb_build_array(jsonb_build_object('product_id',p,'actual_qty',0)),actor);
 perform private.review_inventory(org,first_count,true,null,actor);
 assert (select quantity=0 from stock_balances where warehouse_id=wh and product_id=p),'Zero fact posted';
 second_count:=private.submit_inventory_for_review(org,wh,null,jsonb_build_array(jsonb_build_object('product_id',p,'actual_qty',0)),actor);
 perform private.review_inventory(org,second_count,true,null,actor);
 begin perform public.cancel_inventory_atomic(org,first_count,'Earlier count',actor);
 exception when others then rejected:=position('последующую' in sqlerrm)>0; end;
 assert rejected,'Later zero-delta inventory still blocks reversal';
 perform public.cancel_inventory_atomic(org,second_count,'Cancel latest',actor);
 assert (select quantity=0 from stock_balances where warehouse_id=wh and product_id=p),'Zero adjustment cancelled';
 perform public.cancel_inventory_atomic(org,first_count,'Restore original',actor);
 assert (select quantity=10 from stock_balances where warehouse_id=wh and product_id=p),'Original stock restored';
 perform public.cancel_inventory_atomic(org,first_count,'Retry',actor);
 assert (select quantity=10 from stock_balances where warehouse_id=wh and product_id=p),'Cancellation retry is idempotent';
end $$;
select 'inventory cancellation checks passed' as result;
