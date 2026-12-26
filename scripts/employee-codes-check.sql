-- Step 1 of 3. Read only: run in the Supabase SQL editor before the employee codes update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('staff PIN table exists', to_regclass('hospitality_private.staff_pin') IS NOT NULL),
  ('existing codes fit the new format', NOT EXISTS (
      SELECT 1 FROM hospitality_private.staff_pin WHERE employee_id !~ '^([A-Z0-9]{2,12}|EMP[A-F0-9]{10})$')),
  ('not applied yet', NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'approval_failures'))
) AS checks(check_name, ok);
-- Step 2 of 3: run supabase/migrations/20261226000001_employee_codes.sql.
