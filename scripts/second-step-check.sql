-- Step 1 of 3. Read only: run in the Supabase SQL editor before the second sign-in step update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('sign-in history update is in', to_regclass('hospitality_private.sign_in_event') IS NOT NULL),
  ('not applied yet', to_regclass('hospitality_private.second_step') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261229000001_second_step.sql.
