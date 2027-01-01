-- Disposable check: QR ordering tables are backend only, keep one active code per table and follow table deletion.
BEGIN;
DO $gate$
DECLARE
 qr_table text;
 client_role text;
 t uuid := gen_random_uuid();
 o uuid := gen_random_uuid();
 a uuid := gen_random_uuid();
 d uuid := gen_random_uuid();
 r uuid := gen_random_uuid();
 u uuid := gen_random_uuid();
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 FOREACH qr_table IN ARRAY ARRAY['outlet_qr_settings','dining_table_qr_codes','guest_order_requests','guest_order_request_items'] LOOP
  IF to_regclass('public.'||qr_table) IS NULL THEN RAISE EXCEPTION '% is missing', qr_table; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.'||qr_table)) THEN
   RAISE EXCEPTION '% must keep row level security', qr_table;
  END IF;
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF has_table_privilege(client_role,'public.'||qr_table,'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION '% must not reach %', client_role, qr_table;
   END IF;
  END LOOP;
 END LOOP;

 INSERT INTO public.tenants(id,name,slug) VALUES(t,'QR gate','qr-gate-'||left(t::text,8));
 INSERT INTO public.outlets(id,tenant_id,name) VALUES(o,t,'QR gate');
 INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(a,o,'Hall');
 INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(d,o,a,'1',4);
 INSERT INTO public.outlet_qr_settings(outlet_id,tenant_id,updated_by) VALUES(o,t,u);
 IF (SELECT enabled FROM public.outlet_qr_settings WHERE outlet_id=o) THEN
  RAISE EXCEPTION 'QR ordering must start switched off';
 END IF;

 INSERT INTO public.dining_table_qr_codes(tenant_id,outlet_id,table_id,token,created_by) VALUES(t,o,d,repeat('a',22),u);
 BEGIN
  INSERT INTO public.dining_table_qr_codes(tenant_id,outlet_id,table_id,token,created_by) VALUES(t,o,d,repeat('b',22),u);
  RAISE EXCEPTION 'Second active code was accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 UPDATE public.dining_table_qr_codes SET replaced_at=now() WHERE table_id=d;
 INSERT INTO public.dining_table_qr_codes(tenant_id,outlet_id,table_id,token,created_by) VALUES(t,o,d,repeat('b',22),u);

 INSERT INTO public.guest_order_requests(id,tenant_id,outlet_id,table_id,table_label,guest_key_hash,expected_subtotal,expires_at)
 VALUES(r,t,o,d,'1',repeat('0',64),100,now()+interval '30 minutes');
 BEGIN
  UPDATE public.guest_order_requests SET status='accepted',decided_by=u,decided_at=now() WHERE id=r;
  RAISE EXCEPTION 'Accepted without an order';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.guest_order_requests SET status='declined',decided_by=u,decided_at=now() WHERE id=r;
  RAISE EXCEPTION 'Declined without a reason';
 EXCEPTION WHEN check_violation THEN NULL; END;

 DELETE FROM public.dining_tables WHERE id=d;
 IF EXISTS(SELECT 1 FROM public.dining_table_qr_codes WHERE table_id=d) THEN RAISE EXCEPTION 'Deleting a table must remove its codes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.guest_order_requests WHERE id=r AND table_id IS NULL AND table_label='1') THEN
  RAISE EXCEPTION 'Deleting a table must keep the guest order record';
 END IF;
END
$gate$;
ROLLBACK;
