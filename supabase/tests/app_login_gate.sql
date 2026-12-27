-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
BEGIN;

DO $$
DECLARE
    missing text;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'hospitalityos_app' AND (rolsuper OR rolcreaterole OR rolcreatedb OR NOT rolbypassrls))
       OR EXISTS (SELECT FROM pg_auth_members WHERE member = 'hospitalityos_app'::regrole)
       OR EXISTS (SELECT FROM pg_class WHERE relowner = 'hospitalityos_app'::regrole)
       OR EXISTS (SELECT FROM pg_proc WHERE proowner = 'hospitalityos_app'::regrole) THEN
        RAISE EXCEPTION 'The app login has more rights than it should';
    END IF;
    -- Tables and functions made after the login must work too, or a later update breaks the live app.
    SELECT string_agg(c.oid::regclass::text, ', ') INTO missing FROM pg_class c
    WHERE c.relnamespace IN ('public'::regnamespace, 'hospitality_private'::regnamespace) AND c.relkind IN ('r', 'p')
      AND c.relname NOT IN ('audit_event', 'audit_seal', 'audit_seal_entry')
      AND NOT (has_table_privilege('hospitalityos_app', c.oid, 'SELECT') AND has_table_privilege('hospitalityos_app', c.oid, 'INSERT')
        AND has_table_privilege('hospitalityos_app', c.oid, 'UPDATE') AND has_table_privilege('hospitalityos_app', c.oid, 'DELETE'));
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'The app login cannot use: %', missing;
    END IF;
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO missing FROM pg_proc p
    WHERE p.pronamespace IN ('public'::regnamespace, 'hospitality_private'::regnamespace) AND NOT has_function_privilege('hospitalityos_app', p.oid, 'EXECUTE');
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'The app login cannot run: %', missing;
    END IF;
END;
$$;

INSERT INTO auth.users (id, email, encrypted_password) VALUES ('20000000-0000-0000-0000-000000000d02', 'app-login@example.invalid', 'x');
SET LOCAL ROLE hospitalityos_app;
DO $$
DECLARE
    statement text;
BEGIN
    IF NOT (SELECT has_password FROM hospitality_private.login_user WHERE id = '20000000-0000-0000-0000-000000000d02')
       OR hospitality_private.person_name('20000000-0000-0000-0000-000000000d02', NULL) <> 'app-login@example.invalid' THEN
        RAISE EXCEPTION 'The app login cannot find a person by their sign-in';
    END IF;
    PERFORM hospitality_private.write_audit('log', 'log.viewed', NULL, NULL, 'database', NULL);
    PERFORM hospitality_private.seal_audit_log();
    FOREACH statement IN ARRAY ARRAY[
        'UPDATE hospitality_private.audit_event SET reason = ''x''', 'DELETE FROM hospitality_private.audit_event',
        'DELETE FROM hospitality_private.audit_seal', 'UPDATE hospitality_private.audit_seal_entry SET number = 1',
        'TRUNCATE hospitality_private.audit_event', 'TRUNCATE public.restaurant_orders',
        'ALTER TABLE hospitality_private.audit_event DISABLE TRIGGER ALL', 'DROP TABLE hospitality_private.audit_seal CASCADE',
        'CREATE OR REPLACE FUNCTION hospitality_private.refuse_history_change() RETURNS trigger LANGUAGE plpgsql AS ''BEGIN RETURN NULL; END''',
        'SET LOCAL session_replication_role = replica', 'SELECT encrypted_password FROM auth.users',
        'UPDATE hospitality_private.login_user SET email = ''x''', 'CREATE TABLE hospitality_private.mine (id int)'] LOOP
        BEGIN
            EXECUTE statement;
            RAISE EXCEPTION 'The app login could run: %', statement USING ERRCODE = 'P0004';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
    END LOOP;
END;
$$;
ROLLBACK;
\echo Limited app login passed
