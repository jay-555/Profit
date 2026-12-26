-- Step 1 of 3. Read only: run in the Supabase SQL editor before the sign-in history update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('shared till update is in', to_regclass('hospitality_private.staff_device') IS NOT NULL),
  ('not applied yet', to_regclass('hospitality_private.sign_in_event') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261228000001_sign_in_history.sql.
