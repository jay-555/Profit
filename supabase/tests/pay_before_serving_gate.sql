-- Disposable rehearsal gate for pay_before_serving.sql. Runs in one transaction and rolls back.
BEGIN;
DO $$
DECLARE
 t uuid; o uuid; actor uuid; area uuid; tbl uuid; mode text; visit uuid; ord uuid; item uuid; voided uuid; ticket uuid; req uuid; invoice uuid; op uuid;
 result public.session_settlements;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO actor FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Pay before serving gate') RETURNING id INTO o;
 INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'Hall') RETURNING id INTO area;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,area,'1',4) RETURNING id INTO tbl;
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(tbl,t,o);
 FOREACH mode IN ARRAY ARRAY['takeaway','delivery','dine_in'] LOOP
  IF mode='dine_in' THEN
   INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode)
   VALUES(t,o,tbl,1,actor,'session') RETURNING id INTO visit;
   IF NOT EXISTS(SELECT FROM public.dining_session_table_assignments WHERE session_id=visit) THEN
    INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(visit,tbl,t,o,actor);
   END IF;
  ELSE
   INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,billing_mode,service_mode,token_number,service_date,opening_operation_id,delivery_address)
   VALUES(t,o,1,actor,'session',mode,1,DATE '2026-12-24',gen_random_uuid(),CASE WHEN mode='delivery' THEN '12 MG Road, Jaipur' END)
   RETURNING id INTO visit;
  END IF;
  INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by)
  VALUES(t,o,visit,'confirmed',actor) RETURNING id INTO ord;
  INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
  VALUES(ord,t,o,gen_random_uuid(),'Tea','exempt',1,1) RETURNING id INTO item;
  INSERT INTO public.restaurant_kot_tickets(tenant_id,outlet_id,order_id,dispatch_id,order_version,station_id,station_name,created_by,status)
  VALUES(t,o,ord,gen_random_uuid(),0,gen_random_uuid(),'Bar',actor,'queued') RETURNING id INTO ticket;
  INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,quantity)
  VALUES(ticket,ord,item,t,o,'Tea',1);
  -- A cancelled dish stays on the order and its kitchen ticket but has no bill line. It must not block settlement.
  INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity,voided_at)
  VALUES(ord,t,o,gen_random_uuid(),'Coffee','exempt',1,1,now()) RETURNING id INTO voided;
  INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,quantity)
  VALUES(ticket,ord,voided,t,o,'Coffee',1);
  IF public.bill_request_blocker(visit) IS NOT NULL THEN RAISE EXCEPTION 'Unserved % visit cannot be billed',mode; END IF;
  INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
  VALUES(t,o,visit,gen_random_uuid(),actor,'one') RETURNING id INTO req;
  INSERT INTO public.restaurant_bills(tenant_id,outlet_id,session_id,request_id,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
   subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
  VALUES(t,o,visit,req,'INR','EARLY-GATE-'||mode,gen_random_uuid(),repeat('a',64),'fixture','{}','{}',100,0,0,100,0,0,100,actor)
  RETURNING id INTO invoice;
  INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,
   item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
  VALUES(invoice,ord,item,t,o,'Tea','[]',1,100,0,100,0,0,true,0,100,0,100,'exclusive','exempt');
  op:=gen_random_uuid();
  INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
  VALUES(invoice,t,o,1,'payment_recorded',actor,op);
  INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
  VALUES(invoice,t,o,op,repeat('b',64),'cash',100,actor,100,0,1,0);
  UPDATE public.restaurant_bills SET status='paid',version=1 WHERE id=invoice;
  result:=public.settle_session(t,o,visit,invoice,1,actor,gen_random_uuid());
  IF mode='dine_in' THEN
   IF result.bill_id IS NOT NULL THEN RAISE EXCEPTION 'Unserved dine-in bill settled'; END IF;
   UPDATE public.restaurant_kot_tickets SET status='served' WHERE id=ticket;
   result:=public.settle_session(t,o,visit,invoice,1,actor,gen_random_uuid());
   IF result.bill_id IS DISTINCT FROM invoice THEN RAISE EXCEPTION 'Served dine-in bill did not settle'; END IF;
  ELSE
   IF result.bill_id IS DISTINCT FROM invoice THEN RAISE EXCEPTION 'Unserved % bill did not settle',mode; END IF;
   IF public.session_ready_to_close(visit) THEN RAISE EXCEPTION '% visit can close before its food is served',mode; END IF;
   UPDATE public.restaurant_kot_tickets SET status='served' WHERE id=ticket;
  END IF;
  IF NOT public.session_ready_to_close(visit) THEN RAISE EXCEPTION 'Settled and served % visit cannot close',mode; END IF;
 END LOOP;
END $$;
ROLLBACK;
