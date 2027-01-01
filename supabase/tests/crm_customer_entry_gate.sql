-- Test only: run on the disposable rehearsal database after crm_customer_entry.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.dining_session_customer_events'::regclass AND relrowsecurity) THEN
        RAISE EXCEPTION 'Customer events table is missing RLS';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.dining_session_customer_events', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
            RAISE EXCEPTION 'Unexpected client access to customer events: %', client_role;
        END IF;
        IF has_function_privilege(client_role, 'hospitality_private.copy_bill_customer()', 'EXECUTE')
           OR has_function_privilege(client_role, 'hospitality_private.log_session_customer_link()', 'EXECUTE')
           OR has_function_privilege(client_role, 'hospitality_private.grant_floor_customer_entry()', 'EXECUTE') THEN
            RAISE EXCEPTION 'Unexpected client execute on CRM functions: %', client_role;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.restaurant_bills'::regclass AND tgname = 'copy_bill_customer')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.dining_session_customers'::regclass AND tgname = 'log_session_customer_link') THEN
        RAISE EXCEPTION 'CRM triggers are missing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurant_bills_customer_fk'
                   AND confrelid = 'public.restaurant_customers'::regclass AND cardinality(conkey) = 2) THEN
        RAISE EXCEPTION 'Bill customer foreign key must be scoped by tenant';
    END IF;
    IF (SELECT column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'outlets' AND column_name = 'customer_capture') IS DISTINCT FROM '''optional''::text' THEN
        RAISE EXCEPTION 'Outlets must default to optional customer capture';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES ('20000000-0000-0000-0000-000000000c41', 'crm-owner@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000c41', 'CRM fixture', 'crm-fixture');

DO $$
BEGIN
    -- New tenants: seeded floor roles can find and add customers; kitchen and accountant cannot.
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000c41' AND is_system
                 AND role_key IN ('manager','cashier','waiter')
                 AND NOT permission_keys @> ARRAY['guests:read','guests:manage']) THEN
        RAISE EXCEPTION 'Seeded floor role lacks customer entry';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE tenant_id = '10000000-0000-0000-0000-000000000c41'
                 AND role_key IN ('kitchen_staff','accountant') AND permission_keys && ARRAY['guests:read','guests:manage']) THEN
        RAISE EXCEPTION 'Kitchen or accountant received customer entry';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles r, unnest(r.permission_keys) g
               WHERE r.tenant_id = '10000000-0000-0000-0000-000000000c41' AND g = 'guests:manage'
               GROUP BY r.id HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Duplicate guests:manage grant';
    END IF;
    -- Custom roles are left alone.
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES ('10000000-0000-0000-0000-000000000c41', 'host', 'Host', false, ARRAY['tables:read']);
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key = 'host' AND permission_keys && ARRAY['guests:read']) THEN
        RAISE EXCEPTION 'Custom role received customer entry';
    END IF;
    -- Existing tenants were upgraded.
    IF EXISTS (SELECT 1 FROM public.tenant_roles
               WHERE role_key IN ('manager','cashier','waiter') AND is_system
                 AND NOT permission_keys @> ARRAY['guests:read','guests:manage']) THEN
        RAISE EXCEPTION 'An existing seeded floor role was not upgraded';
    END IF;
END;
$$;

ROLLBACK;
