-- Step 3 of 3. Read only: run in the Supabase SQL editor after the admin feature access update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('table exists', to_regclass('hospitality_private.admin_access') IS NOT NULL),
  ('row level security is on', (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('hospitality_private.admin_access'))),
  ('app users cannot touch it', NOT has_table_privilege('anon', 'hospitality_private.admin_access', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.admin_access', 'SELECT,INSERT,UPDATE,DELETE')),
  ('app users cannot call the access functions',
      NOT has_function_privilege('authenticated', 'hospitality_private.effective_permissions(uuid)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'hospitality_private.effective_permissions(uuid,uuid)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'hospitality_private.with_admin_access(uuid,text[])', 'EXECUTE')),
  ('inventory and outlets check the feature', (SELECT count(*) = 23 FROM pg_policies WHERE schemaname = 'public'
      AND (policyname LIKE 'Require inventory %' OR policyname LIKE 'Require outlet management %'))),
  ('nobody without a Super Admin decision changed', NOT EXISTS (
      SELECT 1 FROM public.tenant_members m
      WHERE NOT EXISTS (SELECT 1 FROM hospitality_private.admin_access a WHERE a.tenant_id = m.tenant_id AND a.user_id = m.user_id)
        AND NOT (hospitality_private.effective_permissions(m.id) @> hospitality_private.restaurant_permissions(m.id)
             AND hospitality_private.restaurant_permissions(m.id) @> hospitality_private.effective_permissions(m.id))))
) AS checks(check_name, ok);
