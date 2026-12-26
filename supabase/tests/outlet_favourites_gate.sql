-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261224000001_outlet_favourites.sql instead.
BEGIN;

DO $$
DECLARE rel oid := to_regclass('public.outlet_favourite_items'); client text;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the outlet_favourites migration instead.';
    END IF;
    IF rel IS NULL OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = rel) THEN
        RAISE EXCEPTION 'Favourites table must exist with row level security';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = rel) THEN RAISE EXCEPTION 'Favourites table must have no client policy'; END IF;
    FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client, rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
            RAISE EXCEPTION 'Client role % must not reach favourites', client;
        END IF;
    END LOOP;
END;
$$;

ROLLBACK;
