-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261220000001_manager_staff_register.sql instead.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the manager_staff_register migration instead.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000a90', 'register-owner@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000a90', 'Register fixture', 'register-fixture');

DO $$
DECLARE
    grants text[];
BEGIN
    -- New tenants get the grant through the seeding trigger.
    SELECT permission_keys INTO grants FROM public.tenant_roles
    WHERE tenant_id = '10000000-0000-0000-0000-000000000a90' AND role_key = 'manager' AND is_system;
    IF grants IS NULL OR NOT grants @> ARRAY['members:read','staff:register'] THEN
        RAISE EXCEPTION 'Seeded manager lacks members:read or staff:register';
    END IF;
    IF grants && ARRAY['members:manage','roles:manage','tenant:manage'] THEN
        RAISE EXCEPTION 'Seeded manager received member management';
    END IF;
    IF (SELECT count(*) FROM unnest(grants) g WHERE g = 'staff:register') <> 1 THEN
        RAISE EXCEPTION 'Duplicate staff:register grant';
    END IF;
    -- Frontline roles never receive it.
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000a90'
                 AND role_key IN ('waiter','cashier','kitchen_staff','accountant')
                 AND permission_keys && ARRAY['staff:register','members:read','members:manage']) THEN
        RAISE EXCEPTION 'Frontline role received registration grants';
    END IF;
    -- Custom roles named manager are left alone.
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES ('10000000-0000-0000-0000-000000000a90', 'shift_lead', 'Shift lead', false, ARRAY['tables:read']);
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key = 'shift_lead' AND 'staff:register' = ANY(permission_keys)) THEN
        RAISE EXCEPTION 'Custom role received staff:register';
    END IF;
END;
$$;

-- Every existing seeded manager was upgraded.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE role_key = 'manager' AND is_system
                 AND NOT permission_keys @> ARRAY['members:read','staff:register']) THEN
        RAISE EXCEPTION 'An existing seeded manager was not upgraded';
    END IF;
END;
$$;

ROLLBACK;
