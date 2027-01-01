-- Test only: run on the disposable rehearsal database after customer_gstin.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
    t uuid := '10000000-0000-0000-0000-000000000d03';
    c uuid;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.restaurant_customers', 'SELECT,INSERT,UPDATE,DELETE') THEN
            RAISE EXCEPTION 'Unexpected client access to customers: %', client_role;
        END IF;
        IF has_function_privilege(client_role, 'hospitality_private.copy_bill_customer()', 'EXECUTE') THEN
            RAISE EXCEPTION 'Unexpected client execute on copy_bill_customer: %', client_role;
        END IF;
    END LOOP;

    INSERT INTO public.tenants (id, name, slug) VALUES (t, 'GSTIN fixture', 'gstin-fixture');
    INSERT INTO public.restaurant_customers (tenant_id, phone, display_name) VALUES (t, '+919800000903', 'Gate guest') RETURNING id INTO c;
    BEGIN
        UPDATE public.restaurant_customers SET gstin = '27AAPFU0939F1ZV' WHERE id = c;
        RAISE EXCEPTION 'A GSTIN needs the business name and address';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.restaurant_customers SET gstin = '27aapfu0939f1zv', business_name = 'Asha Traders', business_address = '12 MG Road' WHERE id = c;
        RAISE EXCEPTION 'A wrongly formatted GSTIN must be refused';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.restaurant_customers SET gstin = '27AAPFU0939F1ZV', business_name = 'Asha Traders', business_address = '12 MG Road' WHERE id = c;
    BEGIN
        UPDATE public.restaurant_customers SET erased_at = now(), phone = NULL, display_name = NULL WHERE id = c;
        RAISE EXCEPTION 'An erased customer must have no business details';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.restaurant_customers SET erased_at = now(), phone = NULL, display_name = NULL,
        gstin = NULL, business_name = NULL, business_address = NULL WHERE id = c;
END;
$$;

ROLLBACK;
