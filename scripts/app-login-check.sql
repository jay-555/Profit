-- Step 1 of 4. Read only: run in the Supabase SQL editor before the limited login update.
-- Every row should say true in "ok". If "not applied yet" says false, the update is already in; skip to step 3.
SELECT * FROM (VALUES
  ('the seals and export update is in', to_regprocedure('hospitality_private.seal_audit_log(boolean)') IS NOT NULL),
  ('this login may create the app''s login', (SELECT rolsuper OR (rolcreaterole AND rolbypassrls) FROM pg_roles WHERE rolname = current_user)),
  ('this login owns every table', NOT EXISTS (SELECT 1 FROM pg_class
      WHERE relnamespace IN ('public'::regnamespace, 'hospitality_private'::regnamespace) AND relkind IN ('r', 'p')
        AND relowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user))),
  ('not applied yet', to_regclass('hospitality_private.login_user') IS NULL)
) AS checks(check_name, ok);
-- Step 2 of 4: run supabase/migrations/20261231000005_limited_app_login.sql.
