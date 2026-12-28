-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261231000007_menu_extras.sql instead.
BEGIN;

DO $$
DECLARE
    tenant uuid := '10000000-0000-0000-0000-000000000c37';
    category uuid;
    naan uuid;
    meal uuid;
    shared uuid;
    copy uuid;
    weekdays smallint[] := ARRAY[1, 2, 3, 4, 5];
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the menu_extras migration instead.';
    END IF;
    INSERT INTO public.tenants (id, name, slug) VALUES (tenant, 'Menu extras fixture', 'menu-extras-fixture');
    INSERT INTO public.menu_categories (tenant_id, name, slug) VALUES (tenant, 'Extras', 'extras') RETURNING id INTO category;
    INSERT INTO public.menu_items (tenant_id, category_id, name, base_price) VALUES (tenant, category, 'Naan', 40) RETURNING id INTO naan;
    INSERT INTO public.menu_items (tenant_id, category_id, name, base_price) VALUES (tenant, category, 'Meal', 180) RETURNING id INTO meal;
    IF (SELECT packing_charge <> 0 OR hsn_code IS NOT NULL FROM public.menu_items WHERE id = naan) THEN
        RAISE EXCEPTION 'A new dish must start with no packing charge and no HSN code';
    END IF;
    BEGIN
        UPDATE public.menu_items SET hsn_code = '12345' WHERE id = naan;
        RAISE EXCEPTION 'A five digit HSN code was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Friday night until 2 AM is still Friday's menu on Saturday morning (25 December 2026 is a Friday).
    IF NOT hospitality_private.timed_menu_is_on(weekdays, '07:00', '11:00', '2026-12-25 07:00')
        OR hospitality_private.timed_menu_is_on(weekdays, '07:00', '11:00', '2026-12-25 11:00')
        OR hospitality_private.timed_menu_is_on(weekdays, '07:00', '11:00', '2026-12-26 08:00')
        OR NOT hospitality_private.timed_menu_is_on(weekdays, '22:00', '02:00', '2026-12-26 01:59')
        OR hospitality_private.timed_menu_is_on(weekdays, '22:00', '02:00', '2026-12-26 22:30') THEN
        RAISE EXCEPTION 'A timed menu is on at the wrong time';
    END IF;

    INSERT INTO public.menu_combo_items (tenant_id, combo_id, menu_item_id, quantity) VALUES (tenant, meal, naan, 2);
    BEGIN
        DELETE FROM public.menu_items WHERE id = naan;
        RAISE EXCEPTION 'A dish inside a combo was deleted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO public.shared_addon_groups (tenant_id, name) VALUES (tenant, 'Dips') RETURNING id INTO shared;
    INSERT INTO public.modifier_groups (tenant_id, menu_item_id, name, shared_group_id) VALUES (tenant, naan, 'Dips', shared) RETURNING id INTO copy;
    DELETE FROM public.shared_addon_groups WHERE id = shared;
    IF NOT EXISTS (SELECT FROM public.modifier_groups WHERE id = copy AND shared_group_id IS NULL) THEN
        RAISE EXCEPTION 'Deleting a shared group must leave its copy on the dish';
    END IF;

    IF has_table_privilege('authenticated', 'public.area_menu_prices', 'SELECT') THEN
        RAISE EXCEPTION 'Area prices must be for the backend only';
    END IF;
    -- Removing the whole restaurant still works with a combo in it.
    DELETE FROM public.tenants WHERE id = tenant;
END;
$$;

ROLLBACK;
