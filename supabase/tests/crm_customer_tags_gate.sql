-- Test only: run on the disposable rehearsal database after crm_customer_tags.sql, never on a real project.
BEGIN;

DO $$
DECLARE
    client_role text;
    t uuid := '10000000-0000-0000-0000-000000000c43';
    other uuid := '10000000-0000-0000-0000-000000000c44';
    c uuid;
    tag uuid;
    foreign_tag uuid;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(client_role, 'public.customer_tags', 'SELECT,INSERT,UPDATE,DELETE')
           OR has_table_privilege(client_role, 'public.customer_tag_links', 'SELECT,INSERT,UPDATE,DELETE') THEN
            RAISE EXCEPTION 'Unexpected client access to customer tags: %', client_role;
        END IF;
    END LOOP;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.customer_tags'::regclass)
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.customer_tag_links'::regclass) THEN
        RAISE EXCEPTION 'Row level security must be on for customer tags';
    END IF;

    INSERT INTO auth.users (id, email) VALUES ('20000000-0000-0000-0000-000000000c43', 'crm3-owner@example.invalid');
    INSERT INTO public.tenants (id, name, slug) VALUES (t, 'CRM3 fixture', 'crm3-fixture'), (other, 'CRM3 other', 'crm3-other');
    INSERT INTO public.restaurant_customers (tenant_id, phone, display_name) VALUES (t, '+919800000943', 'Gate guest') RETURNING id INTO c;
    INSERT INTO public.customer_tags (tenant_id, name, kind) VALUES (t, 'VIP', 'vip') RETURNING id INTO tag;
    INSERT INTO public.customer_tags (tenant_id, name) VALUES (other, 'VIP') RETURNING id INTO foreign_tag;

    BEGIN
        INSERT INTO public.customer_tags (tenant_id, name) VALUES (t, 'vip');
        RAISE EXCEPTION 'Tag names must be unique per restaurant ignoring case';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.customer_tags (tenant_id, name) VALUES (t, ' padded ');
        RAISE EXCEPTION 'Tag names must be trimmed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.customer_tags (tenant_id, name, kind) VALUES (t, 'Odd', 'gold');
        RAISE EXCEPTION 'Unknown tag kinds must be refused';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO public.customer_tag_links (tenant_id, customer_id, tag_id) VALUES (t, c, tag);
    BEGIN
        INSERT INTO public.customer_tag_links (tenant_id, customer_id, tag_id) VALUES (t, c, foreign_tag);
        RAISE EXCEPTION 'A customer must not carry another restaurant''s tag';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    BEGIN
        UPDATE public.restaurant_customers SET allergy_note = repeat('x', 201) WHERE id = c;
        RAISE EXCEPTION 'Allergy note must be at most 200 characters';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.restaurant_customers SET notes = 'Prefers the window table', allergy_note = 'Peanuts' WHERE id = c;

    DELETE FROM public.customer_tags WHERE id = tag;
    IF EXISTS (SELECT 1 FROM public.customer_tag_links WHERE tag_id = tag) THEN
        RAISE EXCEPTION 'Deleting a tag must remove its links';
    END IF;
END;
$$;

ROLLBACK;
