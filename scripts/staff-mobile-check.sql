-- Step 1 of 3. Read only: run in the Supabase SQL editor before the mobile number update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('4-digit PIN update is in', EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'pin_length')),
  ('not applied yet', NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'mobile'))
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261231000009_staff_mobile.sql.
