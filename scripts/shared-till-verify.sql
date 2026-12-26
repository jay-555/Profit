-- Step 3 of 3. Read only: run in the Supabase SQL editor after the shared till update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('device and till tables exist', to_regclass('hospitality_private.staff_device') IS NOT NULL
      AND to_regclass('hospitality_private.till') IS NOT NULL),
  ('row level security is on', (SELECT count(*) = 2 FROM pg_class
      WHERE oid IN (to_regclass('hospitality_private.staff_device'), to_regclass('hospitality_private.till')) AND relrowsecurity)),
  ('app users cannot touch them', NOT has_table_privilege('anon', 'hospitality_private.staff_device', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.staff_device', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'hospitality_private.till', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.till', 'SELECT,INSERT,UPDATE,DELETE')),
  ('every paired person has a device', NOT EXISTS (SELECT 1 FROM hospitality_private.staff_pin p
      WHERE NOT p.temporary AND p.changed_at < now() - interval '1 hour'
        AND NOT EXISTS (SELECT 1 FROM hospitality_private.staff_device d WHERE d.member_id = p.member_id)
        AND p.session_hash IS NOT NULL))
) AS checks(check_name, ok);
