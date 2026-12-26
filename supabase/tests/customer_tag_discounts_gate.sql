-- Test only: run on the disposable rehearsal database after customer_tag_discounts.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
    t uuid := '10000000-0000-0000-0000-000000000d04';
    vip uuid;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.customer_tags', 'SELECT,INSERT,UPDATE,DELETE') THEN
            RAISE EXCEPTION 'Unexpected client access to customer tags: %', client_role;
        END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.customer_tags WHERE discount_kind IS NOT NULL) THEN
        RAISE EXCEPTION 'No tag may get a discount from the update itself';
    END IF;

    INSERT INTO public.tenants (id, name, slug) VALUES (t, 'Tag discount fixture', 'tag-discount-fixture');
    INSERT INTO public.customer_tags (tenant_id, name, kind) VALUES (t, 'VIP', 'vip') RETURNING id INTO vip;
    BEGIN
        UPDATE public.customer_tags SET discount_kind = 'percentage' WHERE id = vip;
        RAISE EXCEPTION 'A discount needs a value';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.customer_tags SET discount_kind = 'percentage', discount_value = 10001 WHERE id = vip;
        RAISE EXCEPTION 'A percentage discount cannot be above 100';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.customer_tags SET discount_kind = 'percentage', discount_value = 1000, discount_min_subtotal_minor = 50000 WHERE id = vip;
    UPDATE public.customer_tags SET discount_kind = NULL, discount_value = NULL, discount_min_subtotal_minor = 0 WHERE id = vip;
END;
$$;

ROLLBACK;
