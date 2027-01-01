-- Read-only audit; no customer or transaction-level data returned.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT current_database(),current_setting('server_version');
WITH expected(schema_name,relation_name) AS (VALUES
 ('public','live_dining_tables'),('public','dining_sessions'),('public','dining_session_table_assignments'),
 ('public','outlet_variant_overrides'),('public','outlet_modifier_overrides'),
 ('public','restaurant_orders'),('public','restaurant_order_items'),('public','restaurant_order_item_modifiers'),('public','restaurant_order_events'),
 ('public','restaurant_customers'),('public','dining_session_customers'),
 ('public','restaurant_kot_tickets'),('public','restaurant_kot_lines'),('public','restaurant_kot_events'),
 ('public','restaurant_bills'),('public','restaurant_bill_lines'),('public','restaurant_bill_tax_components'),('public','restaurant_bill_payments'),('public','restaurant_bill_events'),('public','restaurant_bill_sequences'),
 ('public','tenant_roles'),('public','tenant_permission_overrides'),('public','tenant_role_audit'),('public','staff_outlet_assignments'),
 ('hospitality_private','staff_invitations'),('hospitality_private','staff_invitation_outlets'),('hospitality_private','staff_member_details')
)
SELECT e.*, c.oid IS NOT NULL AS present,c.relrowsecurity AS rls,
 (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid) AS policy_count,
 CASE WHEN c.oid IS NOT NULL THEN has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') END AS anon_table_grant,
 CASE WHEN c.oid IS NOT NULL THEN has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') END AS authenticated_table_grant,
 CASE WHEN c.oid IS NOT NULL THEN has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') END AS anon_column_grant,
 CASE WHEN c.oid IS NOT NULL THEN has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') END AS authenticated_column_grant
FROM expected e LEFT JOIN pg_namespace n ON n.nspname=e.schema_name
LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.relation_name AND c.relkind IN ('r','p') ORDER BY 1,2;
SELECT to_regclass('supabase_migrations.schema_migrations') AS standard_history,
 to_regclass('public.app_schema_migrations') AS alternate_history,
 to_regprocedure('hospitality_private.add_owner_financial_permissions()') AS financial_owner_trigger_function;
SELECT c.conrelid::regclass::text AS relation,c.conname,pg_get_constraintdef(c.oid) AS definition,c.convalidated
FROM pg_constraint c WHERE c.conname IN ('uq_dining_areas_id_outlet','fk_dining_tables_area_outlet','uq_live_outlet_tenant','uq_live_table_outlet','uq_dining_session_scope','chk_tenant_members_role','bill_payment_event_fk','bill_payment_version_unique') ORDER BY 1,2;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND indexname IN ('uq_dining_session_open_table','uq_active_dining_table_assignment');
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename IN ('orders','order_items','order_item_modifiers','order_events','order_payments','kot_tickets') ORDER BY 1,2;
SELECT p.oid::regprocedure::text AS routine,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef ORDER BY 1;
ROLLBACK;
