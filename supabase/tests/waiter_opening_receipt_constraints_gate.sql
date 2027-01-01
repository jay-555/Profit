-- Disposable rehearsal only. Validate receipt uniqueness, scope and atomic rollback
-- independently of the deliberately inactive scoped API permissions.
BEGIN;
DO $$
DECLARE
  t uuid; a uuid; o uuid; area uuid; tab uuid; s uuid; op uuid:=gen_random_uuid();
BEGIN
  IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
    RAISE EXCEPTION 'Dedicated disposable database required';
  END IF;
  SELECT tenant_id,user_id INTO STRICT t,a FROM public.tenant_members
    WHERE tenant_id='10000000-0000-0000-0000-000000000001' AND role='owner';
  INSERT INTO public.outlets(tenant_id,name) VALUES(t,'WTR receipt fixture') RETURNING id INTO o;
  INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'WTR fixture') RETURNING id INTO area;
  INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,area,'WTR fixture',4) RETURNING id INTO tab;
  INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(tab,t,o);
  BEGIN
    INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(t,o,tab,2,a) RETURNING id INTO s;
    INSERT INTO public.waiter_opening_operations VALUES(op,t,o,a,tab,s,0,decode(repeat('ab',32),'hex'),now());
    UPDATE public.live_dining_tables SET status='occupied',version=1 WHERE table_id=tab;
    RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='forced rollback';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
  END;
  IF EXISTS(SELECT 1 FROM public.dining_sessions WHERE table_id=tab)
     OR EXISTS(SELECT 1 FROM public.waiter_opening_operations WHERE operation_id=op)
     OR EXISTS(SELECT 1 FROM public.live_dining_tables WHERE table_id=tab AND version<>0) THEN
    RAISE EXCEPTION 'Opening atomic rollback failed';
  END IF;
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(t,o,tab,2,a) RETURNING id INTO s;
  INSERT INTO public.waiter_opening_operations VALUES(op,t,o,a,tab,s,0,decode(repeat('ab',32),'hex'),now());
  BEGIN
    INSERT INTO public.waiter_opening_operations VALUES(gen_random_uuid(),t,o,a,tab,s,0,decode(repeat('ab',32),'hex'),now());
    RAISE EXCEPTION 'Duplicate session receipt accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.waiter_opening_operations VALUES(op,t,o,a,tab,s,0,decode(repeat('ab',32),'hex'),now());
    RAISE EXCEPTION 'Duplicate operation accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM public.waiter_opening_operations WHERE session_id=s)<>1 THEN
    RAISE EXCEPTION 'Receipt cardinality violated';
  END IF;
END $$;
ROLLBACK;
