-- Run inside the populated upgrade transaction, then roll back.
CREATE FUNCTION pg_temp.issue_fixture(t uuid,o uuid,ord uuid,s uuid,r uuid) RETURNS uuid
LANGUAGE sql AS $$
 INSERT INTO public.restaurant_bills(tenant_id,outlet_id,order_id,order_version,session_id,request_id,
 currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
 subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
 VALUES(t,o,ord,CASE WHEN ord IS NOT NULL THEN 0 END,s,r,'INR',gen_random_uuid()::text,
 gen_random_uuid(),repeat('a',64),'fixture','{}','{}',CASE WHEN s IS NULL THEN 100 ELSE 200 END,0,0,
 CASE WHEN s IS NULL THEN 100 ELSE 200 END,0,0,CASE WHEN s IS NULL THEN 100 ELSE 200 END,gen_random_uuid()) RETURNING id
$$;
DO $test$
DECLARE
 t uuid; o uuid; legacy uuid; actor uuid; tab uuid; area uuid; visit uuid; first_id uuid;
 second_id uuid; req uuid; invoice uuid; extra uuid;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 SELECT b.tenant_id,b.outlet_id,x.session_id,b.issued_by INTO STRICT t,o,legacy,actor
 FROM public.restaurant_bills b JOIN public.restaurant_bill_orders c ON c.bill_id=b.id
 JOIN public.restaurant_orders x ON x.id=c.order_id
 JOIN public.restaurant_bill_lines l ON l.bill_id=b.id AND l.order_id=x.id
 JOIN public.restaurant_bill_payments p ON p.bill_id=b.id
 WHERE b.bill_number='WTR6-HISTORY' AND c.order_version=0 AND x.version=1
 AND p.amount_minor=b.total_minor AND b.status='paid' AND l.total_minor=100;
 INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by)
 VALUES(t,o,legacy,'confirmed',actor) RETURNING id INTO extra;
 invoice:=pg_temp.issue_fixture(t,o,extra,NULL,NULL);
 IF NOT EXISTS(SELECT FROM public.restaurant_bill_orders WHERE bill_id=invoice AND order_id=extra)
 THEN RAISE EXCEPTION 'Legacy issue lost coverage'; END IF;
 BEGIN
  PERFORM pg_temp.issue_fixture(t,o,extra,NULL,NULL);
  RAISE EXCEPTION 'Duplicate order accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 SELECT area_id INTO STRICT area FROM public.dining_tables WHERE outlet_id=o;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,area,'2',4) RETURNING id INTO tab;
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(tab,t,o,'occupied');
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode)
 VALUES(t,o,tab,2,actor,'session') RETURNING id INTO visit;
 INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(visit,tab,t,o,actor);
 INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by)
 VALUES(t,o,visit,'confirmed',actor) RETURNING id INTO first_id;
 IF public.bill_request_blocker(visit) IS DISTINCT FROM 'missing_ticket' THEN
  RAISE EXCEPTION 'Missing kitchen ticket did not block issue'; END IF;
 INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
 VALUES(first_id,t,o,gen_random_uuid(),'Tea','exempt',1,1);
 INSERT INTO public.restaurant_kot_tickets(tenant_id,outlet_id,order_id,dispatch_id,order_version,station_id,station_name,created_by)
 VALUES(t,o,first_id,gen_random_uuid(),0,gen_random_uuid(),'Bar',actor);
 INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,quantity)
 SELECT k.id,first_id,i.id,t,o,i.item_name,1 FROM public.restaurant_kot_tickets k
 JOIN public.restaurant_order_items i ON i.order_id=k.order_id WHERE k.order_id=first_id;
 IF public.bill_request_blocker(visit) IS DISTINCT FROM 'unserved' THEN
  RAISE EXCEPTION 'Unserved kitchen ticket did not block issue'; END IF;
 UPDATE public.restaurant_kot_tickets SET status='served' WHERE order_id=first_id;
 IF public.bill_request_blocker(visit) IS NOT NULL THEN RAISE EXCEPTION 'Served request blocked'; END IF;
 INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
 VALUES(t,o,visit,gen_random_uuid(),actor,'original') RETURNING id INTO req;
 UPDATE public.restaurant_orders SET version=version+1 WHERE id=first_id;
 IF public.bill_request_blocker(visit) IS DISTINCT FROM 'unserved' THEN RAISE EXCEPTION 'Stale ticket accepted'; END IF;
 IF NOT EXISTS(SELECT FROM public.session_bill_requests WHERE id=req AND status='invalidated')
 THEN RAISE EXCEPTION 'Order edit left request current'; END IF;
 BEGIN
  PERFORM pg_temp.issue_fixture(t,o,first_id,NULL,NULL);
  RAISE EXCEPTION 'Partial invoice accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.dining_sessions SET billing_mode='legacy' WHERE id=visit;
  RAISE EXCEPTION 'Mode changed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
 VALUES(t,o,visit,gen_random_uuid(),actor,'one') RETURNING id INTO req;
 INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by,version)
 VALUES(t,o,visit,'confirmed',actor,3) RETURNING id INTO second_id;
 BEGIN
  PERFORM pg_temp.issue_fixture(t,o,NULL,visit,req);
  RAISE EXCEPTION 'Stale request accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
 VALUES(t,o,visit,gen_random_uuid(),actor,'two') RETURNING id INTO req;
 BEGIN
  INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision,status)
  VALUES(t,gen_random_uuid(),visit,gen_random_uuid(),actor,'wrong scope','invalidated');
  RAISE EXCEPTION 'Wrong outlet accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
 VALUES(second_id,t,o,gen_random_uuid(),'Coffee','exempt',1,1);
 invoice:=pg_temp.issue_fixture(t,o,NULL,visit,req);
 -- This helper exercises storage independently of HTTP readiness.
 INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,
  quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,
  service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
 SELECT invoice,i.order_id,i.id,t,o,i.item_name,'[]',1,100,0,100,0,0,true,0,100,0,100,'exclusive','exempt'
 FROM public.restaurant_order_items i WHERE i.order_id IN (first_id,second_id);
 IF (SELECT count(DISTINCT order_id) FROM public.restaurant_bill_lines WHERE bill_id=invoice)<>2
 THEN RAISE EXCEPTION 'Missing source order on consolidated lines'; END IF;
 IF (SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id=invoice AND
 ((order_id=first_id AND order_version=1) OR (order_id=second_id AND order_version=3)))<>2
 THEN RAISE EXCEPTION 'Missing session coverage'; END IF;
 BEGIN
  INSERT INTO public.restaurant_bill_orders VALUES(invoice,extra,0,o,t);
  RAISE EXCEPTION 'Foreign order attached to session invoice';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM public.restaurant_bill_orders WHERE order_id=first_id;
  RAISE EXCEPTION 'Coverage deleted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.restaurant_bill_lines SET bill_id=invoice WHERE outlet_id=o;
  RAISE EXCEPTION 'Uncovered order line accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  PERFORM pg_temp.issue_fixture(t,o,NULL,visit,req);
  RAISE EXCEPTION 'Duplicate session accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,created_by) VALUES(t,o,visit,actor);
  RAISE EXCEPTION 'Late draft accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- A session invoice has one ledger even when different methods cover different rounds.
 INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
 VALUES(invoice,t,o,1,'payment_recorded',actor,gen_random_uuid()),
       (invoice,t,o,2,'payment_recorded',actor,gen_random_uuid());
 INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,
  amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
 SELECT invoice,t,o,e.operation_id,repeat('b',64),CASE WHEN e.version=1 THEN 'cash' ELSE 'upi' END,
  100,actor,CASE WHEN e.version=1 THEN 150 END,CASE WHEN e.version=1 THEN 50 ELSE 0 END,
  e.version,CASE WHEN e.version=1 THEN 100 ELSE 0 END
 FROM public.restaurant_bill_events e WHERE e.bill_id=invoice AND e.event_type='payment_recorded';
 UPDATE public.restaurant_bills SET status='paid',version=2 WHERE id=invoice;
 IF (SELECT sum(amount_minor) FROM public.restaurant_bill_payments WHERE bill_id=invoice)<>200
 THEN RAISE EXCEPTION 'Incorrect session ledger'; END IF;
 -- Link a second table before the settlement checks.
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,area,'3',4) RETURNING id INTO tab;
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(tab,t,o,'occupied');
 INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by)
 VALUES(visit,tab,t,o,actor);
 -- The stale first ticket and missing second ticket must block a paid bill.
 IF (public.settle_session(t,o,visit,invoice,2,actor,req)).session_id IS NOT NULL
 THEN RAISE EXCEPTION 'Missing kitchen coverage accepted'; END IF;
 UPDATE public.restaurant_kot_tickets SET order_version=1 WHERE order_id=first_id;
 INSERT INTO public.restaurant_kot_tickets(tenant_id,outlet_id,order_id,dispatch_id,order_version,station_id,station_name,created_by,status)
 VALUES(t,o,second_id,gen_random_uuid(),3,gen_random_uuid(),'Bar',actor,'served');
 INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,quantity)
 SELECT k.id,second_id,i.id,t,o,i.item_name,1 FROM public.restaurant_kot_tickets k
 JOIN public.restaurant_order_items i ON i.order_id=k.order_id WHERE k.order_id=second_id;
 BEGIN
  UPDATE public.dining_sessions SET closed_at=now(),closed_by=actor WHERE id=visit;
  RAISE EXCEPTION 'Unsettled visit closed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (public.settle_session(t,gen_random_uuid(),visit,invoice,2,actor,req)).session_id IS NOT NULL
 THEN RAISE EXCEPTION 'Foreign outlet settled session'; END IF;
 UPDATE public.restaurant_bill_payments SET remaining_minor=99 WHERE bill_id=invoice AND resulting_bill_version=1;
 IF (public.settle_session(t,o,visit,invoice,2,actor,req)).session_id IS NOT NULL
 THEN RAISE EXCEPTION 'Incorrect running balance accepted'; END IF;
 UPDATE public.restaurant_bill_payments SET remaining_minor=100 WHERE bill_id=invoice AND resulting_bill_version=1;
 -- Force a unique violation on one event after the multi-order update.
 BEGIN
  INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id)
  VALUES(second_id,t,o,4,'completed',actor);
  PERFORM public.settle_session(t,o,visit,invoice,2,actor,req);
  RAISE EXCEPTION 'Event collision did not abort settlement';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF (SELECT count(*) FROM public.restaurant_orders WHERE session_id=visit AND status='confirmed')<>2
 OR EXISTS(SELECT FROM public.session_settlements WHERE session_id=visit)
 THEN RAISE EXCEPTION 'Partial settlement survived collision'; END IF;
 IF public.session_ready_to_close(visit) THEN RAISE EXCEPTION 'Paid alone allowed closure'; END IF;
 IF (public.settle_session(t,o,visit,invoice,1,actor,req)).session_id IS NOT NULL
 THEN RAISE EXCEPTION 'Stale bill accepted'; END IF;
 IF (public.settle_session(t,o,visit,invoice,2,actor,req)).session_id IS DISTINCT FROM visit
 THEN RAISE EXCEPTION 'Settlement failed'; END IF;
 IF (public.settle_session(t,o,visit,invoice,2,actor,req)).session_id IS DISTINCT FROM visit
 OR (public.settle_session(t,o,visit,invoice,2,actor,gen_random_uuid())).session_id IS NOT NULL
 OR (SELECT count(*) FROM public.restaurant_order_events WHERE order_id IN (first_id,second_id) AND event_type='completed')<>2
 OR NOT public.session_ready_to_close(visit) THEN RAISE EXCEPTION 'Invalid settlement replay or completion'; END IF;
 IF (public.settle_session(t,o,visit,invoice,2,gen_random_uuid(),req)).session_id IS NOT NULL
 THEN RAISE EXCEPTION 'Foreign actor replayed settlement'; END IF;
 IF (SELECT count(*) FROM public.dining_session_table_assignments a JOIN public.live_dining_tables l USING(table_id)
     WHERE a.session_id=visit AND a.released_at IS NULL AND l.status='occupied')<>2
 THEN RAISE EXCEPTION 'Settlement released a table'; END IF;
 UPDATE public.dining_sessions SET closed_at=now(),closed_by=actor WHERE id=visit;
 IF (public.settle_session(t,o,visit,invoice,2,actor,req)).session_id IS DISTINCT FROM visit
 THEN RAISE EXCEPTION 'Replay after close failed'; END IF;
 UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=actor
 WHERE session_id=visit AND tenant_id=t AND outlet_id=o AND released_at IS NULL;
 UPDATE public.live_dining_tables SET status='cleaning',version=version+1,updated_at=now()
 WHERE table_id IN (SELECT table_id FROM public.dining_session_table_assignments WHERE session_id=visit)
 AND tenant_id=t AND outlet_id=o AND status='occupied';
 IF (SELECT count(*) FROM public.dining_session_table_assignments a JOIN public.live_dining_tables l USING(table_id)
     WHERE a.session_id=visit AND a.released_at IS NOT NULL AND l.status='cleaning')<>2
 THEN RAISE EXCEPTION 'Linked table closure incomplete'; END IF;
END $test$;
