-- Step 1 of 3. Read only: run in the Supabase SQL editor before the shared till update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('employee codes update is in', EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'approval_failures')),
  ('outlets table exists', to_regclass('public.outlets') IS NOT NULL),
  ('not applied yet', to_regclass('hospitality_private.staff_device') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261227000001_shared_till.sql.
