-- Disposable check: unsplit visits still reject a second bill; split children can share a session.
DO $gate$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='restaurant_bills' AND column_name='superseded_at') THEN
  RAISE EXCEPTION 'split_bills.sql is not applied';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_bills'::regclass AND conname='restaurant_bills_session_id_key') THEN
  RAISE EXCEPTION 'One-bill session unique constraint is still in place';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE indexname='one_active_unsplit_session_bill') THEN
  RAISE EXCEPTION 'Active unsplit bill uniqueness is missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_bill_orders'::regclass AND contype='p'
   AND pg_get_constraintdef(oid) LIKE '%bill_id, order_id%') THEN
  RAISE EXCEPTION 'Bill coverage is still one bill per order';
 END IF;
END
$gate$;

-- Paid takeaway and delivery bills must still settle. These visits have no table assignment.
BEGIN;
DO $settle$
DECLARE
 t uuid; o uuid; actor uuid; mode text; visit uuid; ord uuid; item uuid; ticket uuid; req uuid; invoice uuid; op uuid;
 result public.session_settlements;
BEGIN
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO actor FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Split settlement gate') RETURNING id INTO o;
 FOREACH mode IN ARRAY ARRAY['takeaway','delivery'] LOOP
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,billing_mode,service_mode,token_number,service_date,opening_operation_id,delivery_address)
  VALUES(t,o,1,actor,'session',mode,1,DATE '2026-12-24',gen_random_uuid(),CASE WHEN mode='delivery' THEN '12 MG Road, Jaipur' END)
  RETURNING id INTO visit;
  INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by)
  VALUES(t,o,visit,'confirmed',actor) RETURNING id INTO ord;
  INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
  VALUES(ord,t,o,gen_random_uuid(),'Tea','exempt',1,1) RETURNING id INTO item;
  INSERT INTO public.restaurant_kot_tickets(tenant_id,outlet_id,order_id,dispatch_id,order_version,station_id,station_name,created_by,status)
  VALUES(t,o,ord,gen_random_uuid(),0,gen_random_uuid(),'Bar',actor,'served') RETURNING id INTO ticket;
  INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,quantity)
  VALUES(ticket,ord,item,t,o,'Tea',1);
  INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
  VALUES(t,o,visit,gen_random_uuid(),actor,'one') RETURNING id INTO req;
  INSERT INTO public.restaurant_bills(tenant_id,outlet_id,session_id,request_id,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
   subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
  VALUES(t,o,visit,req,'INR','SPLIT-GATE-'||mode,gen_random_uuid(),repeat('a',64),'fixture','{}','{}',100,0,0,100,0,0,100,actor)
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
  IF result.bill_id IS DISTINCT FROM invoice THEN RAISE EXCEPTION 'Paid % bill did not settle',mode; END IF;
  IF NOT public.session_ready_to_close(visit) THEN RAISE EXCEPTION 'Settled % visit cannot close',mode; END IF;
 END LOOP;
END
$settle$;
ROLLBACK;
