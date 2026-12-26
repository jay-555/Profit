-- Step 3 of 3. Read only: run in the Supabase SQL editor after the sign-in history update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('history and sign-out tables exist', to_regclass('hospitality_private.sign_in_event') IS NOT NULL
      AND to_regclass('hospitality_private.user_signout') IS NOT NULL),
  ('row level security is on', (SELECT count(*) = 2 FROM pg_class
      WHERE oid IN (to_regclass('hospitality_private.sign_in_event'), to_regclass('hospitality_private.user_signout')) AND relrowsecurity)),
  ('app users cannot touch them', NOT has_table_privilege('anon', 'hospitality_private.sign_in_event', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.sign_in_event', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'hospitality_private.user_signout', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.user_signout', 'SELECT,INSERT,UPDATE,DELETE'))
) AS checks(check_name, ok);
