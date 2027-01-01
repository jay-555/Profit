-- Step 3 of 3. Read only: run in the Supabase SQL editor after the 4-digit PIN update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('PIN length is stored', EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'pin_length' AND is_nullable = 'NO')),
  ('only 4 or 6 digits are allowed', EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'hospitality_private.staff_pin'::regclass AND conname = 'staff_pin_length')),
  ('app users cannot touch staff PINs', NOT has_table_privilege('anon', 'hospitality_private.staff_pin', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.staff_pin', 'SELECT,INSERT,UPDATE,DELETE'))
) AS checks(check_name, ok);
