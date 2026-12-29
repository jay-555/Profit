-- Disposable rehearsal gate for complimentary_bills.sql. Runs in one transaction and rolls back.
BEGIN;
DO $$
DECLARE
 t uuid; o uuid; actor uuid; area uuid; tbl uuid; mode text; visit uuid; ord uuid; item uuid; voided uuid; ticket uuid; req uuid; invoice uuid;
 result public.session_settlements;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO actor FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Complimentary gate') RETURNING id INTO o;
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
   VALUES(t,o,1,actor,'session',mode,1,DATE '2026-12-25',gen_random_uuid(),CASE WHEN mode='delivery' THEN '12 MG Road, Jaipur' END)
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
  VALUES(t,o,visit,req,'INR','FREE-GATE-'||mode,gen_random_uuid(),repeat('a',64),'fixture','{"SessionInvoice":{"Complimentary":"guest_complaint"}}','{}',100,100,0,0,0,0,0,actor)
  RETURNING id INTO invoice;
  INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,
   item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
  VALUES(invoice,ord,item,t,o,'Tea','[]',1,100,0,100,0,100,true,0,0,0,0,'exclusive','exempt');
  INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
  VALUES(invoice,t,o,1,'zero_settled',actor,gen_random_uuid());
  UPDATE public.restaurant_bills SET status='paid',version=1 WHERE id=invoice;
  UPDATE public.restaurant_kot_tickets SET status='served' WHERE id=ticket;
  -- A total of zero on its own is not enough: the reason and approval must be saved.
  IF public.session_payment_verified(visit,invoice,1,false) THEN RAISE EXCEPTION 'Zero bill without an approval counts as paid'; END IF;
  BEGIN
   INSERT INTO public.restaurant_complimentary_bills(bill_id,tenant_id,outlet_id,reason_code,worth_minor,requested_by,approved_by)
   VALUES(invoice,t,o,'other',100,actor,actor);
   RAISE EXCEPTION 'Other accepted without a note' USING ERRCODE='P0002';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO public.restaurant_complimentary_bills(bill_id,tenant_id,outlet_id,reason_code,note,worth_minor,requested_by,approved_by)
  VALUES(invoice,t,o,'guest_complaint','Cold soup',100,actor,actor);
  IF public.session_payment_verified(visit,invoice,0,false) OR public.session_payment_verified(visit,invoice,2,false) THEN
   RAISE EXCEPTION 'Free bill accepted at the wrong version';
  END IF;
  BEGIN
   UPDATE public.restaurant_complimentary_bills SET note='Changed' WHERE bill_id=invoice;
   RAISE EXCEPTION 'Approval edited' USING ERRCODE='P0002';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF to_regclass('hospitality_private.audit_event') IS NOT NULL THEN
   IF (SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=o AND subject_name='FREE-GATE-'||mode AND action='bill.complimentary')<>1
    OR EXISTS(SELECT FROM hospitality_private.audit_event WHERE outlet_id=o AND action='bill.discounted') THEN
    RAISE EXCEPTION 'Free bill is not logged once';
   END IF;
  END IF;
  result:=public.settle_session(t,o,visit,invoice,1,actor,gen_random_uuid());
  IF result.bill_id IS DISTINCT FROM invoice THEN RAISE EXCEPTION 'Free % bill did not settle',mode; END IF;
  IF NOT public.session_ready_to_close(visit) THEN RAISE EXCEPTION 'Settled free % visit cannot close',mode; END IF;
 END LOOP;
 IF has_table_privilege('anon','public.restaurant_complimentary_bills','SELECT')
  OR has_table_privilege('authenticated','public.restaurant_complimentary_bills','SELECT') THEN
  RAISE EXCEPTION 'Free bill approvals exposed to the Data API';
 END IF;
END $$;
ROLLBACK;
