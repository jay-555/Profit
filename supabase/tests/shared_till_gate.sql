-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261227000001_shared_till.sql instead.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the shared_till migration instead.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES ('20000000-0000-0000-0000-000000000d91', 'till-one@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000d91', 'Till fixture', 'till-fixture');
INSERT INTO public.tenant_members (id, tenant_id, user_id, role) VALUES
    ('30000000-0000-0000-0000-000000000d91', '10000000-0000-0000-0000-000000000d91', '20000000-0000-0000-0000-000000000d91', 'waiter');
INSERT INTO hospitality_private.staff_pin (member_id, tenant_id, employee_id, pin_hash, pairing_hash, changed_by) VALUES
    ('30000000-0000-0000-0000-000000000d91', '10000000-0000-0000-0000-000000000d91', 'W01', 'x', '\x0d91', '20000000-0000-0000-0000-000000000d91');
INSERT INTO hospitality_private.staff_device (member_id, device_hash, session_hash, expires_at) VALUES
    ('30000000-0000-0000-0000-000000000d91', '\x0d92', '\x0d93', now() + interval '1 hour'),
    ('30000000-0000-0000-0000-000000000d91', '\x0d94', '\x0d95', now() + interval '1 hour');

-- Deactivating a person signs out every device and keeps them paired.
UPDATE public.tenant_members SET is_active = false WHERE id = '30000000-0000-0000-0000-000000000d91';
DO $$
BEGIN
    IF (SELECT count(*) FROM hospitality_private.staff_device
        WHERE member_id = '30000000-0000-0000-0000-000000000d91' AND session_hash IS NULL) <> 2 THEN
        RAISE EXCEPTION 'A deactivated person kept a session or lost a device';
    END IF;
END;
$$;

ROLLBACK;
