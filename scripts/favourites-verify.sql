-- Step 3 of 3. Read only: run in the Supabase SQL editor after the favourites update.
-- Every row should say true in "ok".
WITH t AS (SELECT to_regclass('public.outlet_favourite_items') AS oid)
SELECT * FROM (VALUES
  ('table exists',              (SELECT oid IS NOT NULL FROM t)),
  ('row level security is on',  (SELECT COALESCE((SELECT relrowsecurity FROM pg_class WHERE pg_class.oid = t.oid), false) FROM t)),
  ('app users cannot touch it', (SELECT CASE WHEN oid IS NULL THEN false ELSE
        NOT has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE') END FROM t)),
  ('one row per outlet and dish', (SELECT EXISTS (SELECT 1 FROM pg_constraint, t WHERE conrelid = t.oid AND contype = 'p' AND cardinality(conkey) = 2)))
) AS checks(check_name, ok);
