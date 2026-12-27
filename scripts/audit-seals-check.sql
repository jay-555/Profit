-- Step 1 of 3. Read only: run in the Supabase SQL editor before the seals and export update of the activity log.
-- It can be run before or after the new app version is live.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the money and orders update is in', to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL),
  ('nobody holds audit:export yet', NOT EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'audit:export' = ANY(permission_keys))
      AND NOT EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'audit:export')),
  ('not applied yet', to_regclass('hospitality_private.audit_seal') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000004_audit_seals_and_export.sql.
