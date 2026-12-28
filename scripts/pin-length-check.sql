-- Step 1 of 3. Read only: run in the Supabase SQL editor before the 4-digit PIN update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('staff PIN table exists', to_regclass('hospitality_private.staff_pin') IS NOT NULL),
  ('shared till update is in', to_regclass('hospitality_private.till') IS NOT NULL),
  ('not applied yet', NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'pin_length'))
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000008_pin_length.sql.
