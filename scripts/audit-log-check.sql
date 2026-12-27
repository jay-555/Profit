-- Step 1 of 3. Read only: run in the Supabase SQL editor before the activity log update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('outlet roles update is in', to_regprocedure('hospitality_private.effective_permissions(uuid,uuid)') IS NOT NULL),
  ('sign-in history update is in', to_regclass('hospitality_private.sign_in_event') IS NOT NULL),
  ('second sign-in step update is in', to_regclass('hospitality_private.second_step') IS NOT NULL),
  ('admin feature access update is in', to_regclass('hospitality_private.admin_access') IS NOT NULL),
  ('nobody holds audit:read yet', NOT EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'audit:read' = ANY(permission_keys))
      AND NOT EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'audit:read')),
  ('not applied yet', to_regclass('hospitality_private.audit_event') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000001_audit_log.sql.
