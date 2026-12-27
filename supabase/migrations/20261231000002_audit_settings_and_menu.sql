-- Menu, price and settings changes join the activity log, each with its old and new value.
-- Run as one transaction after 20261231000001_audit_log.sql. Written by the database, so a change made around the app is
-- kept as well. Never written here: payment keys, sign-in grants, QR ordering codes.
ALTER TABLE hospitality_private.audit_event
    DROP CONSTRAINT audit_event_category_check,
    ADD CONSTRAINT audit_event_category_check
        CHECK (category IN ('sign_in', 'team', 'customers', 'menu', 'settings', 'platform', 'log')),
    DROP CONSTRAINT audit_event_actor_kind_check,
    -- "system" is the app working on its own, such as a payment company telling it that an account was unlinked.
    ADD CONSTRAINT audit_event_actor_kind_check CHECK (actor_kind IN ('member', 'platform', 'system', 'database'));

CREATE OR REPLACE FUNCTION hospitality_private.acting_kind(actor uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE WHEN actor IS NULL THEN CASE WHEN current_setting('app.source', true) = 'app' THEN 'system' ELSE 'database' END
        WHEN EXISTS (SELECT FROM public.platform_admins p WHERE p.user_id = actor) THEN 'platform' ELSE 'member' END;
$$;

-- What an entry may show of a row: names instead of ids, and nothing that is only bookkeeping.
CREATE FUNCTION hospitality_private.audit_values(source_table text, saved jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    shown jsonb;
BEGIN
    IF saved IS NULL THEN
        RETURN '{}'::jsonb;
    END IF;
    -- Payment tables also hold keys, so only these columns ever leave them.
    IF source_table = 'payment_connections' THEN
        RETURN jsonb_build_object('mode', saved->'mode', 'active', saved->'active',
            'merchant', CASE WHEN saved->>'auth_type' <> 'api_key' THEN saved->'merchant' END);
    ELSIF source_table IN ('cashfree_partner_merchants', 'cashfree_oauth_connections') THEN
        RETURN jsonb_build_object('mode', saved->'environment', 'active', saved->'active',
            'merchant', saved->'merchant_id', 'status', saved->'onboarding_status');
    ELSIF source_table = 'dining_table_qr_codes' THEN
        RETURN '{}'::jsonb;
    ELSIF source_table = 'outlet_payment_preferences' THEN
        saved := saved->'policy';
    END IF;

    SELECT COALESCE(jsonb_object_agg(f.key, CASE WHEN jsonb_typeof(f.value) = 'string' THEN to_jsonb(left(f.value #>> '{}', 500)) ELSE f.value END), '{}')
    INTO shown FROM jsonb_each(saved) f
    WHERE f.key !~ '(^|_)(id|at|by)$' AND f.key !~* '(token|secret|password|credential|grant)'
      AND f.key NOT IN ('sort_order', 'slug', 'version', 'Version', 'image_url');
    -- Only that the photo changed: some addresses are the whole picture.
    IF saved ? 'image_url' THEN
        shown := shown || jsonb_build_object('photo', CASE WHEN saved->>'image_url' <> '' THEN left(md5(saved->>'image_url'), 6) END);
    END IF;
    -- A discount's number means nothing without its kind, so it is kept as hundredths of a percent or as paise.
    IF source_table = 'restaurant_coupons' THEN
        shown := shown - ARRAY['kind', 'value'] || jsonb_build_object(
            CASE WHEN saved->>'kind' = 'percentage' THEN 'discount_bps' ELSE 'discount_minor' END, saved->'value');
    ELSIF saved ? 'discount_kind' THEN
        shown := shown - ARRAY['discount_kind', 'discount_value'] || CASE WHEN saved->>'discount_kind' IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object(CASE WHEN saved->>'discount_kind' = 'percentage' THEN 'discount_bps' ELSE 'discount_minor' END, saved->'discount_value') END;
    END IF;
    IF saved ? 'category_id' THEN
        shown := shown || jsonb_build_object('category', (SELECT c.name FROM public.menu_categories c WHERE c.id = (saved->>'category_id')::uuid));
    END IF;
    IF saved ? 'station_id' THEN
        shown := shown || jsonb_build_object('station', (SELECT k.name FROM public.kitchen_stations k WHERE k.id = (saved->>'station_id')::uuid));
    END IF;
    IF saved ? 'area_id' THEN
        shown := shown || jsonb_build_object('area', (SELECT a.name FROM public.dining_areas a WHERE a.id = (saved->>'area_id')::uuid));
    END IF;
    RETURN shown;
END;
$$;

-- Every value that differs, as {"base_price": [180, 200]}.
CREATE FUNCTION hospitality_private.audit_differences(old_values jsonb, new_values jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT COALESCE(jsonb_object_agg(key, jsonb_build_array(old_values->key, new_values->key)), '{}'::jsonb)
    FROM (SELECT jsonb_object_keys(old_values || new_values) AS key) k
    WHERE COALESCE(old_values->key, 'null') <> COALESCE(new_values->key, 'null');
$$;

-- One entry per changed row of a menu or settings table. The trigger names the category and the kind of thing.
CREATE FUNCTION hospitality_private.audit_settings_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    before jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
    after jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
    saved jsonb := COALESCE(after, before);
    differences jsonb := hospitality_private.audit_differences(
        hospitality_private.audit_values(TG_TABLE_NAME, before), hospitality_private.audit_values(TG_TABLE_NAME, after));
    verb text := CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'DELETE' THEN 'removed' ELSE 'changed' END;
    actor uuid := hospitality_private.acting_user();
    restaurant uuid := (saved->>'tenant_id')::uuid;
    outlet uuid := (saved->>'outlet_id')::uuid;
    subject uuid := (saved->>'id')::uuid;
    label text;
    parent_is_there boolean := true;
BEGIN
    IF TG_TABLE_NAME = 'outlets' THEN
        outlet := subject;
    ELSIF restaurant IS NULL THEN
        restaurant := (SELECT o.tenant_id FROM public.outlets o WHERE o.id = outlet);
    END IF;

    CASE TG_TABLE_NAME
        WHEN 'menu_item_variants', 'modifier_groups' THEN
            SELECT m.name || ' · ' || (saved->>'name') INTO label FROM public.menu_items m WHERE m.id = (saved->>'menu_item_id')::uuid;
            parent_is_there := FOUND;
        WHEN 'modifier_options' THEN
            SELECT m.name || ' · ' || (saved->>'name') INTO label
            FROM public.modifier_groups g JOIN public.menu_items m ON m.id = g.menu_item_id WHERE g.id = (saved->>'modifier_group_id')::uuid;
            parent_is_there := FOUND;
        WHEN 'outlet_menu_items' THEN
            SELECT m.name, m.id INTO label, subject FROM public.menu_items m WHERE m.id = (saved->>'menu_item_id')::uuid;
            parent_is_there := FOUND;
        WHEN 'outlet_variant_overrides' THEN
            SELECT m.name || ' · ' || v.name, v.id INTO label, subject
            FROM public.menu_item_variants v JOIN public.menu_items m ON m.id = v.menu_item_id WHERE v.id = (saved->>'variant_id')::uuid;
            parent_is_there := FOUND;
        WHEN 'outlet_modifier_overrides' THEN
            SELECT m.name || ' · ' || x.name, x.id INTO label, subject
            FROM public.modifier_options x JOIN public.modifier_groups g ON g.id = x.modifier_group_id
            JOIN public.menu_items m ON m.id = g.menu_item_id WHERE x.id = (saved->>'modifier_option_id')::uuid;
            parent_is_there := FOUND;
        WHEN 'dining_tables' THEN
            label := saved->>'label';
            parent_is_there := EXISTS (SELECT FROM public.dining_areas a WHERE a.id = (saved->>'area_id')::uuid);
        WHEN 'dining_table_qr_codes' THEN
            SELECT t.label, t.id INTO label, subject FROM public.dining_tables t WHERE t.id = (saved->>'table_id')::uuid;
            verb := 'replaced';
        WHEN 'outlet_closures' THEN
            label := saved->>'closed_on';
            differences := differences - 'closed_on';
        WHEN 'outlet_tax_policies' THEN
            label := saved->>'tax_category';
            differences := differences - 'tax_category';
        WHEN 'restaurant_coupons' THEN
            label := saved->>'code';
        WHEN 'payment_connections' THEN
            label := CASE WHEN saved->>'mode' LIKE 'cashfree%' THEN 'Cashfree' ELSE 'Razorpay' END;
        WHEN 'cashfree_partner_merchants', 'cashfree_oauth_connections' THEN
            label := 'Cashfree';
        ELSE
            label := saved->>'name';
    END CASE;

    -- Rows that only go because the restaurant, outlet, dish or area went. That removal has its own entry.
    IF TG_OP = 'DELETE' AND (NOT parent_is_there OR NOT EXISTS (SELECT FROM public.tenants t WHERE t.id = restaurant)
        OR (TG_TABLE_NAME <> 'outlets' AND outlet IS NOT NULL AND NOT EXISTS (SELECT FROM public.outlets o WHERE o.id = outlet))) THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF (before->>'archived_at' IS NULL) <> (after->>'archived_at' IS NULL) THEN
            verb := CASE WHEN after->>'archived_at' IS NULL THEN 'restored' ELSE 'archived' END;
        ELSIF differences = '{}'::jsonb AND verb = 'changed' THEN
            RETURN NULL;
        END IF;
    END IF;
    PERFORM hospitality_private.write_audit(TG_ARGV[0], TG_ARGV[1] || '.' || verb, restaurant, outlet,
        hospitality_private.acting_kind(actor), actor, subject, label,
        CASE WHEN differences = '{}'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('changes', differences) END);
    RETURN NULL;
END;
$$;

-- Settings kept on the restaurant itself, with one entry per settings page. A column added later lands in one of these too.
CREATE FUNCTION hospitality_private.audit_restaurant_settings_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := hospitality_private.acting_user();
    page record;
BEGIN
    FOR page IN
        SELECT CASE WHEN d.key LIKE 'payment\_%' THEN 'payment_methods' WHEN d.key LIKE 'receipt\_%' THEN 'receipt'
                    WHEN d.key ~ '^(bill|cashier)_' THEN 'bill_rules' WHEN d.key LIKE 'loyalty\_%' THEN 'loyalty'
                    ELSE 'restaurant_details' END AS name, jsonb_object_agg(d.key, d.value) AS changes
        FROM jsonb_each(hospitality_private.audit_differences(
            hospitality_private.audit_values('tenants', to_jsonb(OLD)), hospitality_private.audit_values('tenants', to_jsonb(NEW)))) d
        -- Switching a restaurant on or off already has its own entry.
        WHERE d.key <> 'is_active' GROUP BY 1 ORDER BY 1
    LOOP
        PERFORM hospitality_private.write_audit('settings', page.name || '.changed', NEW.id, NULL,
            hospitality_private.acting_kind(actor), actor, NULL, NULL, jsonb_build_object('changes', page.changes));
    END LOOP;
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_settings_to_audit_log AFTER UPDATE ON public.tenants
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_restaurant_settings_change();

-- The hours page saves the whole week at once, so this writes one entry for the week instead of one per day.
CREATE FUNCTION hospitality_private.audit_opening_hours_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := hospitality_private.acting_user();
    week record;
    before_rows jsonb := '[]';
    after_rows jsonb := '[]';
BEGIN
    IF TG_OP <> 'INSERT' THEN
        SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]') INTO before_rows FROM old_hours r;
    END IF;
    IF TG_OP <> 'DELETE' THEN
        SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]') INTO after_rows FROM new_hours r;
    END IF;
    FOR week IN
        SELECT o.id AS outlet, o.tenant_id AS restaurant, jsonb_object_agg(
            (ARRAY['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'])[d.day_of_week + 1],
            jsonb_build_array(d.before_time, d.after_time)) AS changes
        FROM (
            SELECT COALESCE(b.outlet_id, a.outlet_id) AS outlet_id, COALESCE(b.day_of_week, a.day_of_week) AS day_of_week,
                b.open_time || ' to ' || b.close_time AS before_time, a.open_time || ' to ' || a.close_time AS after_time
            FROM jsonb_to_recordset(before_rows) AS b(outlet_id uuid, day_of_week int, open_time text, close_time text)
            FULL JOIN jsonb_to_recordset(after_rows) AS a(outlet_id uuid, day_of_week int, open_time text, close_time text)
                ON a.outlet_id = b.outlet_id AND a.day_of_week = b.day_of_week
        ) d
        -- Hours that went with their outlet are part of that removal.
        JOIN public.outlets o ON o.id = d.outlet_id
        WHERE d.before_time IS DISTINCT FROM d.after_time
        GROUP BY o.id, o.tenant_id
    LOOP
        PERFORM hospitality_private.write_audit('settings', 'opening_hours.changed', week.restaurant, week.outlet,
            hospitality_private.acting_kind(actor), actor, NULL, NULL, jsonb_build_object('changes', week.changes));
    END LOOP;
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_added_hours_to_audit_log AFTER INSERT ON public.outlet_hours REFERENCING NEW TABLE AS new_hours
    FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.audit_opening_hours_change();
CREATE TRIGGER write_changed_hours_to_audit_log AFTER UPDATE ON public.outlet_hours REFERENCING OLD TABLE AS old_hours NEW TABLE AS new_hours
    FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.audit_opening_hours_change();
CREATE TRIGGER write_removed_hours_to_audit_log AFTER DELETE ON public.outlet_hours REFERENCING OLD TABLE AS old_hours
    FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.audit_opening_hours_change();

-- Some of these tables come from separate updates, so this runs from here and again from those. Safe to repeat.
CREATE FUNCTION hospitality_private.attach_settings_audit()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    watched record;
BEGIN
    FOR watched IN SELECT * FROM (VALUES
        ('menu_categories', 'menu', 'menu_category', 'INSERT OR UPDATE OR DELETE'),
        ('kitchen_stations', 'menu', 'kitchen_station', 'INSERT OR UPDATE OR DELETE'),
        ('menu_items', 'menu', 'dish', 'INSERT OR UPDATE OR DELETE'),
        ('menu_item_variants', 'menu', 'dish_size', 'INSERT OR UPDATE OR DELETE'),
        ('modifier_groups', 'menu', 'addon_group', 'INSERT OR UPDATE OR DELETE'),
        ('modifier_options', 'menu', 'addon', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_menu_items', 'menu', 'outlet_dish', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_variant_overrides', 'menu', 'outlet_size', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_modifier_overrides', 'menu', 'outlet_addon', 'INSERT OR UPDATE OR DELETE'),
        ('outlets', 'settings', 'outlet', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_closures', 'settings', 'closed_day', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_tax_policies', 'settings', 'tax', 'INSERT OR UPDATE OR DELETE'),
        ('restaurant_coupons', 'settings', 'coupon', 'INSERT OR UPDATE OR DELETE'),
        ('customer_tags', 'settings', 'customer_tag', 'INSERT OR UPDATE OR DELETE'),
        ('dining_areas', 'settings', 'dining_area', 'INSERT OR UPDATE OR DELETE'),
        ('dining_tables', 'settings', 'dining_table', 'INSERT OR UPDATE OR DELETE'),
        ('outlet_qr_settings', 'settings', 'qr_ordering', 'INSERT OR UPDATE OR DELETE'),
        ('dining_table_qr_codes', 'settings', 'qr_code', 'UPDATE OF replaced_at'),
        ('outlet_payment_preferences', 'settings', 'online_payment', 'INSERT OR UPDATE OR DELETE'),
        ('payment_connections', 'settings', 'payment_account', 'INSERT OR UPDATE OR DELETE'),
        ('cashfree_partner_merchants', 'settings', 'payment_account', 'INSERT OR UPDATE OR DELETE'),
        ('cashfree_oauth_connections', 'settings', 'payment_account', 'INSERT OR UPDATE OR DELETE')
    ) AS w(table_name, category, thing, events) LOOP
        CONTINUE WHEN to_regclass('public.' || watched.table_name) IS NULL OR EXISTS (SELECT FROM pg_catalog.pg_trigger
            WHERE tgrelid = to_regclass('public.' || watched.table_name) AND tgname = 'write_settings_to_audit_log');
        EXECUTE format('CREATE TRIGGER write_settings_to_audit_log AFTER %s ON public.%I FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_settings_change(%L, %L)',
            watched.events, watched.table_name, watched.category, watched.thing);
    END LOOP;
END;
$$;
SELECT hospitality_private.attach_settings_audit();

REVOKE EXECUTE ON FUNCTION hospitality_private.audit_values(text, jsonb), hospitality_private.audit_differences(jsonb, jsonb),
    hospitality_private.audit_settings_change(), hospitality_private.audit_opening_hours_change(),
    hospitality_private.audit_restaurant_settings_change(),
    hospitality_private.attach_settings_audit() FROM PUBLIC, anon, authenticated;
