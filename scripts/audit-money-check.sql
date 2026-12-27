-- Step 1 of 3. Read only: run in the Supabase SQL editor before the money and orders update of the activity log.
-- It can be run before or after the new app version is live.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the menu and settings update is in', to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL
      AND to_regprocedure('hospitality_private.audit_differences(jsonb,jsonb)') IS NOT NULL),
  ('order and bill tables are in', to_regclass('public.restaurant_orders') IS NOT NULL AND to_regclass('public.restaurant_bills') IS NOT NULL),
  ('not applied yet', to_regprocedure('hospitality_private.attach_money_audit()') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000003_audit_money_and_orders.sql.
