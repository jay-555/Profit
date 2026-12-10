-- Disposable browser fixture only; caller verifies local DB sentinel.
DO $$ BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'not disposable'; END IF;
END $$;
INSERT INTO auth.users(id,email) VALUES
 ('72000000-0000-0000-0000-000000000001','waiter@fixture.invalid'),
 ('72000000-0000-0000-0000-000000000002','owner@fixture.invalid');
INSERT INTO public.tenants(id,name,slug) VALUES ('71000000-0000-0000-0000-000000000001','WTR browser fixture','wtr-browser-fixture');
UPDATE public.tenant_roles SET permission_keys=permission_keys || ARRAY['dining:open_session','dining:customer_attach','dining:customer_read'] WHERE tenant_id='71000000-0000-0000-0000-000000000001' AND role_key='waiter';
INSERT INTO public.tenant_members(id,tenant_id,user_id,role) VALUES
 ('73000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','waiter'),
 ('73000000-0000-0000-0000-000000000002','71000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000002','owner');
INSERT INTO public.outlets(id,tenant_id,name) VALUES
 ('74000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001','Main'),
 ('74000000-0000-0000-0000-000000000002','71000000-0000-0000-0000-000000000001','Unassigned');
INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES ('71000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001');
INSERT INTO public.dining_areas(id,outlet_id,name) VALUES ('75000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001','Main floor');
INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES ('76000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001','75000000-0000-0000-0000-000000000001','WTR-01',4);
