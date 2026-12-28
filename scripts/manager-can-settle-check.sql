-- Step 1 of 3. Read only: run in the Supabase SQL editor before the manager billing update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('roles table exists', to_regclass('public.tenant_roles') IS NOT NULL),
  ('cashier billing update is in', to_regprocedure('hospitality_private.grant_cashier_settlement()') IS NOT NULL),
  ('not applied yet', to_regprocedure('hospitality_private.grant_manager_settlement()') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000010_manager_can_settle.sql.
