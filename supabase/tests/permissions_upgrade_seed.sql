-- Disposable pre-RBAC upgrade fixture.
DO $$ BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
END $$;
INSERT INTO auth.users(id,email) SELECT ('20000000-0000-0000-0000-000000000' || n)::uuid, 'upgrade-'||n||'@example.invalid' FROM generate_series(910,913) n;
INSERT INTO public.tenants(id,name,slug) VALUES ('10000000-0000-0000-0000-000000000910','Upgrade fixture','upgrade-fixture');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,is_active)
SELECT ('30000000-0000-0000-0000-000000000'||n)::uuid,'10000000-0000-0000-0000-000000000910',('20000000-0000-0000-0000-000000000'||n)::uuid,
 (ARRAY['owner','admin','staff','viewer'])[n-909], n<>913 FROM generate_series(910,913) n;
