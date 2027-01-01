-- Test only: run on the disposable rehearsal database after crm_customer_consent.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
    t uuid := '10000000-0000-0000-0000-000000000c45';
    c uuid;
    actor uuid := '20000000-0000-0000-0000-000000000c45';
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.customer_data_events', 'SELECT,INSERT,UPDATE,DELETE') THEN
            RAISE EXCEPTION 'Unexpected client access to customer data events: %', client_role;
        END IF;
        IF has_function_privilege(client_role, 'hospitality_private.grant_customer_data_rights()', 'EXECUTE') THEN
            RAISE EXCEPTION 'Unexpected client execute on grant_customer_data_rights: %', client_role;
        END IF;
    END LOOP;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.customer_data_events'::regclass) THEN
        RAISE EXCEPTION 'Row level security must be on for customer data events';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key = 'owner' AND is_system
               AND NOT permission_keys @> ARRAY['customers:export','customers:erase']) THEN
        RAISE EXCEPTION 'Existing owner roles were not given export and erase';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key <> 'owner'
               AND permission_keys && ARRAY['customers:export','customers:erase']) THEN
        RAISE EXCEPTION 'Only owners get export and erase by default';
    END IF;

    INSERT INTO auth.users (id, email) VALUES (actor, 'crm4-owner@example.invalid');
    INSERT INTO public.tenants (id, name, slug) VALUES (t, 'CRM4 fixture', 'crm4-fixture');
    IF NOT EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id = t AND role_key = 'owner'
                   AND permission_keys @> ARRAY['customers:export','customers:erase']) THEN
        RAISE EXCEPTION 'A new restaurant''s owner lacks export and erase';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id = t AND role_key <> 'owner'
               AND permission_keys && ARRAY['customers:export','customers:erase']) THEN
        RAISE EXCEPTION 'A new restaurant gave export or erase beyond the owner';
    END IF;

    INSERT INTO public.restaurant_customers (tenant_id, phone, display_name) VALUES (t, '+919800000945', 'Gate guest') RETURNING id INTO c;
    BEGIN
        UPDATE public.restaurant_customers SET marketing_consent = true WHERE id = c;
        RAISE EXCEPTION 'Consent needs a time, source and staff member';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.restaurant_customers SET marketing_consent = true, consent_at = now(), consent_source = 'ticket', consent_by = actor WHERE id = c;
    BEGIN
        UPDATE public.restaurant_customers SET phone = NULL WHERE id = c;
        RAISE EXCEPTION 'Only an erased customer may lose the phone';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.restaurant_customers SET erased_at = now(), phone = NULL WHERE id = c;
        RAISE EXCEPTION 'An erased customer must have no personal fields or consent';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.restaurant_customers SET erased_at = now(), phone = NULL, display_name = NULL, marketing_consent = false WHERE id = c;
    -- The phone can be used again by a new customer.
    INSERT INTO public.restaurant_customers (tenant_id, phone) VALUES (t, '+919800000945');

    INSERT INTO public.customer_data_events (tenant_id, customer_id, action, actor) VALUES (t, c, 'erased', actor);
    INSERT INTO public.customer_data_events (tenant_id, action, actor, detail) VALUES (t, 'exported', actor, '{"rows":1}');
    IF to_regclass('hospitality_private.audit_event') IS NOT NULL AND (
        SELECT array_agg(e.action || ' ' || e.details::text ORDER BY e.id) FROM hospitality_private.audit_event e
        WHERE e.tenant_id = t AND e.actor_id = actor AND e.category = 'customers')
        IS DISTINCT FROM ARRAY['customer.erased ' || jsonb_build_object('customerId', c)::text, 'customer.exported {"rows": 1}'] THEN
        RAISE EXCEPTION 'Customer data events must reach the activity log, as a reference and never a name';
    END IF;
    BEGIN
        INSERT INTO public.customer_data_events (tenant_id, action, actor) VALUES (t, 'erased', actor);
        RAISE EXCEPTION 'Erasure events name the customer';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.customer_data_events SET actor = gen_random_uuid() WHERE tenant_id = t;
        RAISE EXCEPTION 'Customer data events must be append-only';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM public.customer_data_events WHERE tenant_id = t;
        RAISE EXCEPTION 'Customer data events must not be deleted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
