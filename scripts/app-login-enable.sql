-- Step 4 of 4. Run in the Supabase SQL editor when you are ready to move the app to its limited login.
-- It switches the login on and shows a new password once. Nothing changes until the app's connection setting uses it;
-- docs/hosting.md says how. Running this again makes another password, and the one before stops working.
DO $$
DECLARE
    secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
    EXECUTE format('ALTER ROLE hospitalityos_app LOGIN PASSWORD %L', secret);
    PERFORM set_config('app.shown_once', secret, false);
END;
$$;
SELECT 'hospitalityos_app' AS login, current_setting('app.shown_once') AS new_password;
