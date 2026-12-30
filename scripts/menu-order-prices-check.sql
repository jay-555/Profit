-- Step 1 of 3. Read only: run in the Supabase SQL editor before the menu order prices update.
-- Every row should say true in "ok". If "menu extras is in" says false, run the three menu-extras steps first.
-- If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('menu extras is in', to_regclass('public.menu_combo_items') IS NOT NULL),
  ('the activity log is in', to_regprocedure('hospitality_private.audit_differences(jsonb,jsonb)') IS NOT NULL
      AND to_regprocedure('hospitality_private.acting_user()') IS NOT NULL),
  ('not applied yet', to_regclass('public.order_menu_prices') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000011_menu_order_prices.sql.
