-- Disposable session billing upgrade fixture; caller must use a single transaction.
DO $fixture$
DECLARE
 t uuid:='10000000-0000-0000-0000-000000000001';
 actor uuid:='20000000-0000-0000-0000-000000000001';
 o uuid; a uuid; tab uuid; sess uuid; ord uuid; bill uuid;
 op uuid:=gen_random_uuid(); item uuid:=gen_random_uuid();
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Legacy payment fixture') RETURNING id INTO o;
 INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'Hall') RETURNING id INTO a;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,a,'1',4) RETURNING id INTO tab;
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(tab,t,o,'occupied');
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(t,o,tab,2,actor) RETURNING id INTO sess;
 INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(sess,tab,t,o,actor);
 INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by) VALUES(t,o,sess,'confirmed',actor) RETURNING id INTO ord;
 INSERT INTO public.restaurant_bills(tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by)
 VALUES(t,o,ord,0,'INR','WTR6-HISTORY',gen_random_uuid(),repeat('a',64),'legacy','{}','{}',100,0,0,100,0,0,100,'paid',1,actor) RETURNING id INTO bill;
 INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
 VALUES(item,ord,t,o,gen_random_uuid(),'Tea','exempt',1,1);
 INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
 VALUES(bill,ord,item,t,o,'Tea','[]',1,100,0,100,0,0,true,0,100,0,100,'exclusive','exempt');
 INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
 VALUES(bill,t,o,1,'payment_recorded',actor,op);
 INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
 VALUES(bill,t,o,op,repeat('b',64),'cash',100,actor,100,0,1,0);
 UPDATE public.restaurant_orders SET status='completed',version=1 WHERE id=ord;
END $fixture$;
SET CONSTRAINTS ALL IMMEDIATE;
