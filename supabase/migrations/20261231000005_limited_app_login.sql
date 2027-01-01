-- A login for the app that can read and write its data but owns nothing, so it can't take the locks off the activity log.
-- Run as one transaction after 20261231000004_audit_seals_and_export.sql, and before the app that goes with it.
-- The app keeps its present login until scripts/app-login-enable.sql is run and one setting is changed.

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hospitalityos_app') THEN
        -- The app checks each person's restaurant and outlet itself, as it does today, so row rules don't apply to it.
        CREATE ROLE hospitalityos_app NOLOGIN BYPASSRLS;
    ELSIF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hospitalityos_app' AND rolbypassrls AND NOT rolsuper AND NOT rolcreaterole) THEN
        RAISE EXCEPTION 'A login named hospitalityos_app is there already with other rights. Look at it before going on.';
    END IF;
END;
$$;

-- Supabase lets nobody but its own logins into the auth schema. The view reads it with its owner's rights, and shows no password.
CREATE VIEW hospitality_private.login_user AS
SELECT u.id, u.email, u.raw_user_meta_data ->> 'full_name' AS full_name, u.created_at, u.email_confirmed_at,
    COALESCE(u.encrypted_password, '') <> '' AS has_password
FROM auth.users u;
REVOKE ALL ON hospitality_private.login_user FROM PUBLIC, anon, authenticated;

-- These two read the auth schema as well.
ALTER FUNCTION hospitality_private.acting_user() SECURITY DEFINER;
ALTER FUNCTION hospitality_private.person_name(uuid, uuid) SECURITY DEFINER;

GRANT USAGE ON SCHEMA public, hospitality_private TO hospitalityos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, hospitality_private TO hospitalityos_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, hospitality_private TO hospitalityos_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, hospitality_private TO hospitalityos_app;
-- Tables and functions that later updates add.
ALTER DEFAULT PRIVILEGES IN SCHEMA public, hospitality_private GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hospitalityos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, hospitality_private GRANT USAGE, SELECT ON SEQUENCES TO hospitalityos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, hospitality_private GRANT EXECUTE ON FUNCTIONS TO hospitalityos_app;

REVOKE UPDATE, DELETE ON hospitality_private.audit_event, hospitality_private.audit_seal, hospitality_private.audit_seal_entry FROM hospitalityos_app;
REVOKE INSERT, UPDATE, DELETE ON hospitality_private.login_user FROM hospitalityos_app;
