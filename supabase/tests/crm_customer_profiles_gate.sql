-- Test only: run on the disposable rehearsal database after crm_customer_profiles.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.restaurant_customers', 'SELECT,INSERT,UPDATE,DELETE') THEN
            RAISE EXCEPTION 'Unexpected client access to customers: %', client_role;
        END IF;
        IF has_function_privilege(client_role, 'hospitality_private.grant_customer_profiles()', 'EXECUTE') THEN
            RAISE EXCEPTION 'Unexpected client execute on grant_customer_profiles: %', client_role;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                   AND table_name = 'restaurant_customers' AND column_name = 'version') THEN
        RAISE EXCEPTION 'Customer version column is missing';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES ('20000000-0000-0000-0000-000000000c42', 'crm2-owner@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000c42', 'CRM2 fixture', 'crm2-fixture');

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000c42' AND is_system
                 AND role_key IN ('owner','admin','manager')
                 AND NOT permission_keys @> ARRAY['customers:read','customers:manage']) THEN
        RAISE EXCEPTION 'Seeded owner, admin or manager lacks customer profiles';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.tenant_roles
                   WHERE tenant_id = '10000000-0000-0000-0000-000000000c42' AND role_key = 'viewer'
                     AND permission_keys @> ARRAY['customers:read'] AND NOT permission_keys @> ARRAY['customers:manage']) THEN
        RAISE EXCEPTION 'Seeded viewer must read but not manage customers';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000c42'
                 AND role_key IN ('cashier','waiter','kitchen_staff','accountant','staff')
                 AND permission_keys && ARRAY['customers:read','customers:manage']) THEN
        RAISE EXCEPTION 'A frontline role received customer profiles';
    END IF;
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES ('10000000-0000-0000-0000-000000000c42', 'host', 'Host', false, ARRAY['tables:read']);
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key = 'host' AND permission_keys && ARRAY['customers:read']) THEN
        RAISE EXCEPTION 'Custom role received customer profiles';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE role_key IN ('owner','admin','manager') AND is_system
                 AND NOT permission_keys @> ARRAY['customers:read','customers:manage']) THEN
        RAISE EXCEPTION 'An existing seeded role was not upgraded';
    END IF;
END;
$$;

ROLLBACK;
