-- Step 1 of 3. Read only: run in the Supabase SQL editor before the menu extras update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the menu is in', to_regclass('public.modifier_options') IS NOT NULL AND to_regclass('public.menu_item_variants') IS NOT NULL),
  ('dining areas are in', to_regclass('public.dining_areas') IS NOT NULL),
  ('the activity log is in', to_regprocedure('hospitality_private.audit_differences(jsonb,jsonb)') IS NOT NULL
      AND to_regprocedure('hospitality_private.acting_user()') IS NOT NULL),
  ('not applied yet', to_regclass('public.shared_addon_groups') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000007_menu_extras.sql.
