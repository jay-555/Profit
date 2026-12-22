-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261222000001_open_price_items.sql instead.
BEGIN;

DO $$
DECLARE
    tenant uuid := '10000000-0000-0000-0000-000000000c31';
    category uuid;
    dish uuid;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the open_price_items migration instead.';
    END IF;
    INSERT INTO public.tenants (id, name, slug) VALUES (tenant, 'Open price fixture', 'open-price-fixture');
    INSERT INTO public.menu_categories (tenant_id, name, slug) VALUES (tenant, 'Open price', 'open-price') RETURNING id INTO category;
    INSERT INTO public.menu_items (tenant_id, category_id, name, base_price) VALUES (tenant, category, 'Fresh fish', 0) RETURNING id INTO dish;
    IF (SELECT is_open_price FROM public.menu_items WHERE id = dish) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'New dishes must start with a fixed price';
    END IF;
    UPDATE public.menu_items SET is_open_price = true WHERE id = dish;
    BEGIN
        UPDATE public.menu_items SET is_open_price = NULL WHERE id = dish;
        RAISE EXCEPTION 'Open price accepted NULL';
    EXCEPTION WHEN not_null_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
