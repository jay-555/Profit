-- Step 3 of 3. Read only: run in the Supabase SQL editor after the second sign-in step update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('table exists', to_regclass('hospitality_private.second_step') IS NOT NULL),
  ('row level security is on', (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('hospitality_private.second_step'))),
  ('app users cannot touch it', NOT has_table_privilege('anon', 'hospitality_private.second_step', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.second_step', 'SELECT,INSERT,UPDATE,DELETE'))
) AS checks(check_name, ok);
