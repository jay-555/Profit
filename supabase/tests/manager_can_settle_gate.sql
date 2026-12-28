-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261231000010_manager_can_settle.sql instead.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the manager_can_settle migration instead.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000a91', 'settle-owner@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000a91', 'Settle fixture', 'settle-fixture');

DO $$
DECLARE
    grants text[];
    billing constant text[] := ARRAY['billing:read','billing:checkout','payments:collect','billing:settle'];
BEGIN
    SELECT permission_keys INTO grants FROM public.tenant_roles
    WHERE tenant_id = '10000000-0000-0000-0000-000000000a91' AND role_key = 'manager' AND is_system;
    IF grants IS NULL OR NOT grants @> billing THEN
        RAISE EXCEPTION 'Seeded manager cannot bill, collect or settle';
    END IF;
    IF NOT grants @> ARRAY['members:read','staff:register','tables:manage'] THEN
        RAISE EXCEPTION 'Seeded manager lost an earlier grant';
    END IF;
    IF grants && ARRAY['members:manage','roles:manage','tenant:manage'] THEN
        RAISE EXCEPTION 'Seeded manager received owner grants';
    END IF;
    IF (SELECT count(*) FROM unnest(grants) g) <> (SELECT count(DISTINCT g) FROM unnest(grants) g) THEN
        RAISE EXCEPTION 'Duplicate manager grant';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000a91'
                 AND role_key IN ('waiter','kitchen_staff','accountant')
                 AND permission_keys && ARRAY['billing:checkout','payments:collect','billing:settle']) THEN
        RAISE EXCEPTION 'Another role received billing grants';
    END IF;
    -- Every manager role that existed before the migration was upgraded.
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE role_key = 'manager' AND is_system AND NOT permission_keys @> billing) THEN
        RAISE EXCEPTION 'An existing seeded manager was not upgraded';
    END IF;
END;
$$;

ROLLBACK;
