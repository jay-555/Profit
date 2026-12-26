-- Test only: run on the disposable rehearsal database after customer_loyalty.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
    t uuid := '10000000-0000-0000-0000-000000000d05';
    guest uuid;
    who uuid := '20000000-0000-0000-0000-000000000d05';
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.customer_loyalty_entries', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'Unexpected client access to loyalty entries: %', client_role;
        END IF;
        IF has_function_privilege(client_role, 'hospitality_private.protect_customer_loyalty_entries()', 'EXECUTE') THEN
            RAISE EXCEPTION 'Unexpected client access to the loyalty trigger: %', client_role;
        END IF;
    END LOOP;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.customer_loyalty_entries'::regclass) THEN
        RAISE EXCEPTION 'Loyalty entries must have row level security';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenants WHERE loyalty_enabled) THEN
        RAISE EXCEPTION 'The update itself may not turn loyalty on';
    END IF;

    INSERT INTO public.tenants (id, name, slug) VALUES (t, 'Loyalty fixture', 'loyalty-fixture');
    IF (SELECT (loyalty_spend_per_point_minor, loyalty_point_value_minor, loyalty_min_redeem_points, loyalty_max_redeem_bps)
          IS DISTINCT FROM (5000::bigint, 100::bigint, 50::bigint, 5000) FROM public.tenants WHERE id = t) THEN
        RAISE EXCEPTION 'Unexpected loyalty defaults';
    END IF;
    BEGIN
        UPDATE public.tenants SET loyalty_spend_per_point_minor = 0 WHERE id = t;
        RAISE EXCEPTION 'A point needs some spend';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO public.restaurant_customers (tenant_id, phone) VALUES (t, '+919876543205') RETURNING id INTO guest;
    BEGIN
        INSERT INTO public.customer_loyalty_entries (tenant_id, customer_id, kind, points, spend_per_point_minor, actor)
        VALUES (t, guest, 'earned', 5, 5000, who);
        RAISE EXCEPTION 'Earned points need a bill';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO public.customer_loyalty_entries (tenant_id, customer_id, kind, points, actor) VALUES (t, guest, 'erased', -5, who);
    BEGIN
        UPDATE public.customer_loyalty_entries SET points = -6 WHERE customer_id = guest;
        RAISE EXCEPTION 'Entries must not change';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM public.customer_loyalty_entries WHERE customer_id = guest;
        RAISE EXCEPTION 'Entries must not be deleted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
