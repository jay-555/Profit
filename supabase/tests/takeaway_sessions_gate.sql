-- Disposable rehearsal gate for takeaway_sessions.sql. Runs in one transaction and rolls back.
BEGIN;
DO $$
DECLARE
 t uuid; o uuid; u uuid; a uuid; tbl uuid; s uuid;
BEGIN
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO u FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR u IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Takeaway gate') RETURNING id INTO o;
 INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'Hall') RETURNING id INTO a;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,a,'1',4) RETURNING id INTO tbl;

 -- A takeaway session needs no table and carries a token.
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
 VALUES(t,o,NULL,1,u,'takeaway',1,DATE '2026-12-20',gen_random_uuid()) RETURNING id INTO s;

 -- Same token on the same day is refused; the next day may reuse it.
 BEGIN
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
  VALUES(t,o,1,u,'takeaway',1,DATE '2026-12-20',gen_random_uuid());
  RAISE EXCEPTION 'duplicate token accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
 VALUES(t,o,1,u,'takeaway',1,DATE '2026-12-21',gen_random_uuid());

 -- Shape rules: dine-in needs a table and no token; takeaway needs a token and no table.
 BEGIN
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by) VALUES(t,o,1,u);
  RAISE EXCEPTION 'dine-in without table accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,service_mode,service_date,opening_operation_id)
  VALUES(t,o,1,u,'takeaway',DATE '2026-12-20',gen_random_uuid());
  RAISE EXCEPTION 'takeaway without token accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;

 -- Identity is immutable, closing is allowed.
 BEGIN
  UPDATE public.dining_sessions SET token_number=2 WHERE id=s;
  RAISE EXCEPTION 'token change accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE public.dining_sessions SET closed_at=now(), closed_by=u WHERE id=s;

 -- A takeaway session can never be given a table.
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(tbl,t,o);
 BEGIN
  INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(s,tbl,t,o,u);
  RAISE EXCEPTION 'takeaway table assignment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Dine-in still works exactly as before.
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(t,o,tbl,2,u) RETURNING id INTO s;
 INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(s,tbl,t,o,u);
END $$;
ROLLBACK;
