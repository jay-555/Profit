-- Step 1 of 3. Read only: run in the Supabase SQL editor before the admin feature access update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('roles and permissions update is in', to_regprocedure('hospitality_private.effective_permissions(uuid)') IS NOT NULL),
  ('outlet roles update is in', to_regprocedure('hospitality_private.effective_permissions(uuid,uuid)') IS NOT NULL),
  ('inventory update is in', to_regclass('public.inventory_items') IS NOT NULL),
  ('not applied yet', to_regclass('hospitality_private.admin_access') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261230000001_admin_feature_access.sql.
