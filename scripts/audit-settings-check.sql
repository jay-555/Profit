-- Step 1 of 3. Read only: run in the Supabase SQL editor before the menu and settings update of the activity log.
-- Put the new app version live first. Until it is, the log would call every change made in the app a direct database change.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the activity log is in', to_regclass('hospitality_private.audit_event') IS NOT NULL
      AND to_regprocedure('hospitality_private.acting_kind(uuid)') IS NOT NULL),
  ('menu tables are in', to_regclass('public.menu_items') IS NOT NULL AND to_regclass('public.outlet_menu_items') IS NOT NULL),
  ('outlet settings tables are in', to_regclass('public.outlet_hours') IS NOT NULL AND to_regclass('public.outlet_tax_policies') IS NOT NULL),
  ('not applied yet', to_regprocedure('hospitality_private.attach_settings_audit()') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000002_audit_settings_and_menu.sql.
