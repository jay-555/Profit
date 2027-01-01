-- Disposable rehearsal gate for delivery_orders.sql. Runs in one transaction and rolls back.
BEGIN;
DO $$
DECLARE
 t uuid; o uuid; u uuid; a uuid; tbl uuid; s uuid;
BEGIN
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO u FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR u IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Delivery gate') RETURNING id INTO o;
 INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'Hall') RETURNING id INTO a;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,a,'1',4) RETURNING id INTO tbl;

 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id,delivery_address)
 VALUES(t,o,NULL,1,u,'delivery',1,DATE '2026-12-24',gen_random_uuid(),'12 MG Road, Jaipur') RETURNING id INTO s;

 BEGIN
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id,delivery_address)
  VALUES(t,o,1,u,'delivery',1,DATE '2026-12-24',gen_random_uuid(),'12 MG Road, Jaipur');
  RAISE EXCEPTION 'duplicate delivery token accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;

 BEGIN
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
  VALUES(t,o,1,u,'delivery',2,DATE '2026-12-24',gen_random_uuid());
  RAISE EXCEPTION 'delivery without address accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;

 BEGIN
  UPDATE public.dining_sessions SET token_number=9 WHERE id=s;
  RAISE EXCEPTION 'delivery token change accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;

 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(tbl,t,o);
 BEGIN
  INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(s,tbl,t,o,u);
  RAISE EXCEPTION 'delivery table assignment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;

 -- Takeaway session billing is no longer blocked as an unmapped table.
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
 VALUES(t,o,1,u,'takeaway',1,DATE '2026-12-24',gen_random_uuid()) RETURNING id INTO s;
 IF public.bill_request_blocker(s) IS DISTINCT FROM 'empty' THEN
  RAISE EXCEPTION 'takeaway session still blocked as unmapped';
 END IF;

 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conrelid = 'public.restaurant_orders'::regclass
    AND conname = 'restaurant_orders_order_type_check'
    AND pg_get_constraintdef(oid) LIKE '%delivery%'
 ) THEN RAISE EXCEPTION 'order type is missing delivery'; END IF;
END $$;
ROLLBACK;
