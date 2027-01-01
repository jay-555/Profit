-- Step 1 of 3. Read only: run in the Supabase SQL editor before the notifications update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the activity log''s money and orders update is in', to_regprocedure('hospitality_private.audit_visit_place(uuid)') IS NOT NULL),
  ('kitchen tickets are set up', to_regclass('public.restaurant_kot_events') IS NOT NULL),
  ('not applied yet', to_regclass('hospitality_private.notification') IS NULL)
) AS checks(check_name, ok);
