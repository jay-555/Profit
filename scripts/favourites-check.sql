-- Step 1 of 3. Read only: run in the Supabase SQL editor before the favourites update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('outlets table exists',     to_regclass('public.outlets') IS NOT NULL),
  ('menu_items table exists',  to_regclass('public.menu_items') IS NOT NULL),
  ('tenants table exists',     to_regclass('public.tenants') IS NOT NULL),
  ('not applied yet',          to_regclass('public.outlet_favourite_items') IS NULL)
) AS checks(check_name, ok);
