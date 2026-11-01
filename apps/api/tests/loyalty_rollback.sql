-- Run after commercial_loyalty.sql in the SAME transaction, followed by ROLLBACK.
do $$
declare org uuid; actor uuid; loc uuid; wh uuid; product uuid; customer uuid; sid uuid; q jsonb; rejected boolean:=false; high_group uuid;
begin
 select user_id into actor from memberships where active and role in('owner','admin') limit 1;
 if actor is null then raise exception 'Test needs an existing authenticated actor'; end if;
 insert into organizations(name) values('Loyalty transactional verification') returning id into org;
 insert into memberships(organization_id,user_id,role,active) values(org,actor,'owner',true);
 insert into locations(organization_id,name) values(org,'Test location') returning id into loc;
 insert into warehouses(organization_id,location_id,name) values(org,loc,'Test warehouse') returning id into wh;
 insert into products(organization_id,name,price,track_stock) values(org,'Test item',10000,false) returning id into product;
 insert into loyalty_settings(organization_id,enabled,welcome_bonus,max_payment_percent,automatic_groups) values(org,true,1000,50,true);
 insert into customer_groups(organization_id,name,discount_percent,cashback_percent,min_spend) values(org,'Base',10,10,0);
 insert into customer_groups(organization_id,name,discount_percent,cashback_percent,min_spend) values(org,'Next',20,15,5000) returning id into high_group;
 customer:=(public.customer_create_with_loyalty(org,'Test customer',null,null,actor)->>'id')::uuid;
 assert (select bonus_balance=1000 from customers where id=customer),'Welcome bonus';
 q:=public.loyalty_quote(org,customer,10000);
 assert (q->>'discount')::bigint=1000,'Automatic discount';
 sid:=public.create_sale_atomic(org,loc,wh,null,customer,0,jsonb_build_array(jsonb_build_object('product_id',product,'quantity',1)), '[{"method":"cash","amount":8500},{"method":"bonus","amount":500}]',actor);
 assert (select total=9000 and bonus_spent=500 and bonus_earned=850 from sales where id=sid),'Sale snapshot';
 assert (select bonus_balance=1350 from customers where id=customer),'Cashback on monetary payment';
 q:=public.loyalty_quote(org,customer,10000);
 assert (q->>'discount')::bigint=2000,'Threshold advancement';
 assert exists(select 1 from customer_group_members where customer_id=customer and group_id=high_group and automatic),'Automatic membership';
 perform public.refund_sale_atomic(sid,wh,actor);
 assert (select bonus_balance=1000 from customers where id=customer),'Refund bonus reversal';
 q:=public.loyalty_quote(org,customer,10000);
 assert (q->>'discount')::bigint=1000,'Refund threshold reversal';
 begin
  perform public.refund_sale_atomic(sid,wh,actor);
  raise exception 'Repeated refund was accepted';
 exception when others then
  if sqlerrm<>'Чек нельзя вернуть' then raise; end if;
 end;
 assert (select bonus_balance=1000 from customers where id=customer),'Repeated refund keeps balance';
 update customers set bonus_balance=10000 where id=customer;
 begin
  perform public.create_sale_atomic(org,loc,wh,null,customer,0,jsonb_build_array(jsonb_build_object('product_id',product,'quantity',1)), '[{"method":"cash","amount":4000},{"method":"bonus","amount":5000}]',actor);
 exception when others then rejected:=position('лимит' in sqlerrm)>0; end;
 assert rejected,'Enforce payment limit';
 assert (select bonus_balance=10000 from customers where id=customer),'Rejected sale keeps balance';
 assert (select count(*)=1 from sales where organization_id=org),'Rejected sale rolled back';
 update loyalty_settings set enabled=false where organization_id=org;
 q:=public.loyalty_quote(org,customer,10000);
 assert not (q->>'enabled')::boolean and (q->>'discount')::bigint=0,'Disabled settings preserve behaviour';
end $$;
select 'loyalty transactional checks passed' as result;
