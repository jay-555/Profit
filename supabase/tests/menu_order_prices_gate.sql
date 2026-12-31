-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261231000011_menu_order_prices.sql instead.
BEGIN;

DO $$
DECLARE
    tenant uuid := '10000000-0000-0000-0000-000000000c41';
    category uuid;
    dish uuid;
    size uuid;
    outlet uuid;
    station uuid;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the menu_order_prices migration instead.';
    END IF;
    INSERT INTO public.tenants (id, name, slug) VALUES (tenant, 'Order prices fixture', 'order-prices-fixture');
    INSERT INTO public.outlets (tenant_id, name) VALUES (tenant, 'Main') RETURNING id INTO outlet;
    INSERT INTO public.kitchen_stations (tenant_id, outlet_id, name) VALUES (tenant, outlet, 'Hot') RETURNING id INTO station;
    INSERT INTO public.menu_categories (tenant_id, name, slug) VALUES (tenant, 'Mains', 'mains') RETURNING id INTO category;
    INSERT INTO public.menu_items (tenant_id, category_id, name, base_price) VALUES (tenant, category, 'Dal', 180) RETURNING id INTO dish;
    INSERT INTO public.menu_item_variants (tenant_id, menu_item_id, name, price) VALUES (tenant, dish, 'Half', 100) RETURNING id INTO size;

    -- One price for each dish, size, order type and outlet.
    INSERT INTO public.order_menu_prices (tenant_id, order_type, menu_item_id, price) VALUES (tenant, 'delivery', dish, 200);
    INSERT INTO public.order_menu_prices (tenant_id, outlet_id, order_type, menu_item_id, price) VALUES (tenant, outlet, 'delivery', dish, 210);
    INSERT INTO public.order_menu_prices (tenant_id, order_type, menu_item_id, variant_id, price) VALUES (tenant, 'delivery', dish, size, 110);
    BEGIN
        INSERT INTO public.order_menu_prices (tenant_id, order_type, menu_item_id, price) VALUES (tenant, 'delivery', dish, 205);
        RAISE EXCEPTION 'A dish got two delivery prices for every outlet';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.order_menu_prices (tenant_id, order_type, menu_item_id, price) VALUES (tenant, 'dine_in', dish, 205);
        RAISE EXCEPTION 'An unknown order type was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    DELETE FROM public.menu_item_variants WHERE id = size;
    IF (SELECT count(*) FROM public.order_menu_prices WHERE menu_item_id = dish) <> 2 THEN
        RAISE EXCEPTION 'The price of a deleted size must go with it, and the others must stay';
    END IF;

    -- A stock change made by hand cancels the return time. Marking the same dish sold out again does not.
    UPDATE public.menu_items SET is_available = false WHERE id = dish;
    INSERT INTO public.menu_stock_returns (tenant_id, menu_item_id, returns_at) VALUES (tenant, dish, now() + interval '1 hour');
    UPDATE public.menu_items SET is_available = false, name = 'Dal Fry' WHERE id = dish;
    IF NOT EXISTS (SELECT FROM public.menu_stock_returns WHERE menu_item_id = dish) THEN
        RAISE EXCEPTION 'An edit that leaves the stock alone must keep the return time';
    END IF;
    UPDATE public.menu_items SET is_available = true WHERE id = dish;
    IF EXISTS (SELECT FROM public.menu_stock_returns WHERE menu_item_id = dish) THEN
        RAISE EXCEPTION 'A dish restored by hand must forget its return time';
    END IF;

    INSERT INTO public.menu_category_stations (category_id, outlet_id, station_id, tenant_id) VALUES (category, outlet, station, tenant);
    DELETE FROM public.kitchen_stations WHERE id = station;
    IF EXISTS (SELECT FROM public.menu_category_stations WHERE category_id = category) THEN
        RAISE EXCEPTION 'A deleted station must leave the category';
    END IF;

    IF has_table_privilege('authenticated', 'public.order_menu_prices', 'SELECT') OR has_table_privilege('anon', 'public.menu_photos', 'SELECT') THEN
        RAISE EXCEPTION 'These tables must be for the backend only';
    END IF;
    IF NOT EXISTS (SELECT FROM hospitality_private.audit_event WHERE tenant_id = tenant AND action = 'order_price.added') THEN
        RAISE EXCEPTION 'A new delivery price must be in the activity log';
    END IF;
    DELETE FROM public.tenants WHERE id = tenant;
END;
$$;

ROLLBACK;
