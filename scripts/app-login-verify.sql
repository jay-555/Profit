-- Step 3 of 4. Read only: run in the Supabase SQL editor after the limited login update, and after any later database update.
-- Every row should say true in "ok". It still says true once the login is switched on.
SELECT * FROM (VALUES
  ('the login is there and is not an administrator', (SELECT rolbypassrls AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb
      FROM pg_roles WHERE rolname = 'hospitalityos_app')),
  ('it owns nothing', NOT EXISTS (SELECT 1 FROM pg_class WHERE relowner = 'hospitalityos_app'::regrole)),
  ('it can use every table', NOT EXISTS (SELECT 1 FROM pg_class c
      WHERE c.relnamespace IN ('public'::regnamespace, 'hospitality_private'::regnamespace) AND c.relkind IN ('r', 'p')
        AND c.relname NOT IN ('audit_event', 'audit_seal', 'audit_seal_entry')
        AND NOT (has_table_privilege('hospitalityos_app', c.oid, 'SELECT') AND has_table_privilege('hospitalityos_app', c.oid, 'INSERT')
          AND has_table_privilege('hospitalityos_app', c.oid, 'UPDATE') AND has_table_privilege('hospitalityos_app', c.oid, 'DELETE')))),
  ('it can run every function', NOT EXISTS (SELECT 1 FROM pg_proc p
      WHERE p.pronamespace IN ('public'::regnamespace, 'hospitality_private'::regnamespace)
        AND NOT has_function_privilege('hospitalityos_app', p.oid, 'EXECUTE'))),
  ('it can add to the activity log but not change or empty it', NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['audit_event', 'audit_seal', 'audit_seal_entry']) AS t(name)
      WHERE NOT has_table_privilege('hospitalityos_app', 'hospitality_private.' || t.name, 'INSERT')
         OR has_table_privilege('hospitalityos_app', 'hospitality_private.' || t.name, 'UPDATE')
         OR has_table_privilege('hospitalityos_app', 'hospitality_private.' || t.name, 'DELETE')
         OR has_table_privilege('hospitalityos_app', 'hospitality_private.' || t.name, 'TRUNCATE'))),
  ('people can still be found by their sign-in', EXISTS (SELECT 1 FROM hospitality_private.login_user))
) AS checks(check_name, ok);
