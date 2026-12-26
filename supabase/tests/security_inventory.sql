-- Read-only inventory. Run with an authorized database audit connection.
BEGIN READ ONLY;
SELECT n.nspname AS schema_name,c.relname,c.relrowsecurity,c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname;
SELECT r.rolname,c.relname,p.privilege,
       has_table_privilege(r.oid,c.oid,p.privilege) AS effective_grant
FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) p(privilege)
WHERE r.rolname IN ('anon','authenticated','service_role') AND n.nspname='public'
AND c.relkind IN ('r','p','v','m') ORDER BY r.rolname,c.relname,p.privilege;
SELECT r.rolname,c.relname,a.attname,p.privilege
FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
CROSS JOIN (VALUES ('INSERT'),('UPDATE')) p(privilege)
WHERE r.rolname IN ('anon','authenticated') AND n.nspname='public'
AND c.relname IN ('tenant_members','staff_outlet_assignments')
AND has_column_privilege(r.oid,c.oid,a.attnum,p.privilege);
SELECT p.oid::regprocedure AS routine,p.prosecdef,p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind IN ('f','p') ORDER BY 1;
SELECT c.relname,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('v','m');
SELECT t.id FROM public.tenants t WHERE t.is_active AND NOT EXISTS
(SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=t.id AND m.is_active AND m.role='owner');
SELECT t.id FROM public.dining_tables t LEFT JOIN public.dining_areas a ON a.id=t.area_id
WHERE a.id IS NULL OR a.outlet_id IS DISTINCT FROM t.outlet_id;
ROLLBACK;
