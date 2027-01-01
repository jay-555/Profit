-- Step 3 of 3. Read only: run in the Supabase SQL editor after the mobile number update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('mobile number is stored', EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hospitality_private' AND table_name = 'staff_pin' AND column_name = 'mobile')),
  ('number format is enforced', EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'hospitality_private.staff_pin'::regclass AND conname = 'staff_pin_mobile_format')),
  ('numbers are unique per restaurant', EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'hospitality_private.staff_pin'::regclass AND conname = 'staff_pin_tenant_mobile_key')),
  ('app users cannot touch staff PINs', NOT has_table_privilege('anon', 'hospitality_private.staff_pin', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.staff_pin', 'SELECT,INSERT,UPDATE,DELETE'))
) AS checks(check_name, ok);
