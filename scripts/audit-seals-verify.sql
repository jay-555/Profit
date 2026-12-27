-- Step 3 of 3. Read only: run in the Supabase SQL editor after the seals and export update of the activity log.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('older entries are sealed', EXISTS (SELECT 1 FROM hospitality_private.audit_seal)
      OR NOT EXISTS (SELECT 1 FROM hospitality_private.audit_event)),
  ('nothing was altered since', NOT EXISTS (SELECT 1 FROM hospitality_private.check_audit_log())),
  ('seals are locked, always', (SELECT count(*) = 4 AND bool_and(tgenabled = 'A') FROM pg_trigger
      WHERE tgrelid IN (to_regclass('hospitality_private.audit_seal'), to_regclass('hospitality_private.audit_seal_entry'))
        AND tgname IN ('seals_are_append_only', 'seals_are_never_emptied'))),
  ('owners can export, and no other built-in role', NOT EXISTS (SELECT 1 FROM public.tenant_roles
      WHERE is_system AND ('audit:export' = ANY(permission_keys)) <> (role_key = 'owner'))),
  ('app users cannot reach the seals', NOT has_table_privilege('authenticated', 'hospitality_private.audit_seal', 'SELECT')
      AND NOT has_function_privilege('authenticated', 'hospitality_private.seal_audit_log(boolean)', 'EXECUTE'))
) AS checks(check_name, ok);
