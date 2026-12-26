-- Run only inside the disposable rehearsal transaction, after live dining DDL.
DO $fixture$
DECLARE t uuid:='10000000-0000-0000-0000-000000000910'; actor uuid:='20000000-0000-0000-0000-000000000910'; o uuid; a uuid; tab uuid;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Historical upgrade fixture') RETURNING id INTO o;
 INSERT INTO public.dining_areas(outlet_id,name) VALUES(o,'Hall') RETURNING id INTO a;
 INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(o,a,'1',4) RETURNING id INTO tab;
 INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(tab,t,o,'occupied');
 INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_at,closed_at,opened_by,closed_by)
 VALUES(t,o,tab,2,'2026-01-01T10:00:00Z','2026-01-01T11:00:00Z',actor,actor),
       (t,o,tab,3,'2026-01-02T10:00:00Z',NULL,actor,NULL);
END $fixture$;
CREATE TEMP TABLE original_sessions ON COMMIT DROP AS SELECT * FROM public.dining_sessions;
CREATE TEMP TABLE original_live ON COMMIT DROP AS SELECT * FROM public.live_dining_tables;
