-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES ('20000000-0000-0000-0000-000000000b02', 'settings-owner@example.invalid');
INSERT INTO public.profiles (id, email, full_name) VALUES
    ('20000000-0000-0000-0000-000000000b02', 'settings-owner@example.invalid', 'Omar Owner')
ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000b01', 'Settings fixture', 'settings-fixture');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
    ('10000000-0000-0000-0000-000000000b01', '20000000-0000-0000-0000-000000000b02', 'owner');

-- What the entries added since the last call say, oldest first.
CREATE FUNCTION pg_temp.new_entries() RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE
    seen bigint := COALESCE(NULLIF(current_setting('gate.seen', true), ''), '0')::bigint;
    found text[];
    last_id bigint;
BEGIN
    SELECT array_agg(concat_ws('|', category, action, actor_kind, COALESCE(actor_name, '-'), COALESCE(outlet_name, '-'),
        COALESCE(subject_name, '-'), details->'changes') ORDER BY id), max(id)
    INTO found, last_id FROM hospitality_private.audit_event WHERE id > seen AND tenant_id = '10000000-0000-0000-0000-000000000b01';
    PERFORM set_config('gate.seen', COALESCE(last_id, seen)::text, true);
    RETURN found;
END;
$$;
CREATE FUNCTION pg_temp.expect(what text, VARIADIC wanted text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF found IS DISTINCT FROM wanted THEN
        RAISE EXCEPTION E'%: expected\n%\nbut found\n%', what, array_to_string(wanted, E'\n'), array_to_string(found, E'\n');
    END IF;
END;
$$;

SELECT pg_temp.new_entries();
SELECT set_config('app.actor', '20000000-0000-0000-0000-000000000b02', true), set_config('app.source', 'app', true);
INSERT INTO public.outlets (id, tenant_id, name) VALUES
    ('40000000-0000-0000-0000-000000000b01', '10000000-0000-0000-0000-000000000b01', 'Main'),
    ('40000000-0000-0000-0000-000000000b02', '10000000-0000-0000-0000-000000000b01', 'Second');
INSERT INTO public.menu_categories (id, tenant_id, name, slug) VALUES
    ('60000000-0000-0000-0000-000000000b01', '10000000-0000-0000-0000-000000000b01', 'Starters', 'starters');
INSERT INTO public.menu_items (id, tenant_id, category_id, name, base_price, tax_category, image_url) VALUES
    ('61000000-0000-0000-0000-000000000b01', '10000000-0000-0000-0000-000000000b01', '60000000-0000-0000-0000-000000000b01', 'Paneer Tikka', 180, 'food', 'https://example.invalid/a.png');
INSERT INTO public.menu_item_variants (id, tenant_id, menu_item_id, name, price) VALUES
    ('62000000-0000-0000-0000-000000000b01', '10000000-0000-0000-0000-000000000b01', '61000000-0000-0000-0000-000000000b01', 'Half', 100);
DO $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF (SELECT array_agg(split_part(x, '|', 2) || '|' || split_part(x, '|', 4) || '|' || split_part(x, '|', 6) ORDER BY n) FROM unnest(found) WITH ORDINALITY AS f(x, n))
       IS DISTINCT FROM ARRAY['outlet.added|Omar Owner|Main', 'outlet.added|Omar Owner|Second', 'menu_category.added|Omar Owner|Starters',
           'dish.added|Omar Owner|Paneer Tikka', 'dish_size.added|Omar Owner|Paneer Tikka · Half'] THEN
        RAISE EXCEPTION 'New menu and outlet rows were recorded as %', found;
    END IF;
    IF found::text ~ 'example.invalid/a.png|60000000-0000' THEN
        RAISE EXCEPTION 'A photo address or an id was kept: %', found;
    END IF;
END;
$$;

UPDATE public.menu_items SET base_price = 200, updated_at = clock_timestamp() WHERE id = '61000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('A new price', 'menu|dish.changed|member|Omar Owner|-|Paneer Tikka|{"base_price": [180.00, 200.00]}');
UPDATE public.menu_items SET base_price = 200.00, updated_at = clock_timestamp() WHERE id = '61000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('The same price saved again', VARIADIC NULL::text[]);
UPDATE public.menu_items SET archived_at = now() WHERE id = '61000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('An archived dish', 'menu|dish.archived|member|Omar Owner|-|Paneer Tikka');
UPDATE public.menu_items SET archived_at = NULL WHERE id = '61000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('A restored dish', 'menu|dish.restored|member|Omar Owner|-|Paneer Tikka');

INSERT INTO public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, price_override) VALUES
    ('10000000-0000-0000-0000-000000000b01', '40000000-0000-0000-0000-000000000b02', '61000000-0000-0000-0000-000000000b01', 220);
SELECT pg_temp.expect('A price at one outlet',
    'menu|outlet_dish.added|member|Omar Owner|Second|Paneer Tikka|{"is_enabled": [null, true], "is_available": [null, true], "price_override": [null, 220.00]}');

INSERT INTO public.outlet_tax_policies (tenant_id, outlet_id, tax_category, treatment, price_mode, cgst_bps, sgst_bps, igst_bps, is_approved, updated_by)
VALUES ('10000000-0000-0000-0000-000000000b01', '40000000-0000-0000-0000-000000000b01', 'food', 'intra_state', 'inclusive', 250, 250, 0, true, '20000000-0000-0000-0000-000000000b02');
SELECT pg_temp.new_entries();
UPDATE public.outlet_tax_policies SET cgst_bps = 900, sgst_bps = 900 WHERE outlet_id = '40000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('GST at one outlet', 'settings|tax.changed|member|Omar Owner|Main|food|{"cgst_bps": [250, 900], "sgst_bps": [250, 900]}');

INSERT INTO public.outlet_hours (outlet_id, day_of_week, open_time, close_time) VALUES
    ('40000000-0000-0000-0000-000000000b01', 0, '10:00', '22:00'), ('40000000-0000-0000-0000-000000000b01', 1, '10:00', '22:00');
SELECT pg_temp.expect('New hours',
    'settings|opening_hours.changed|member|Omar Owner|Main|-|{"monday": [null, "10:00 to 22:00"], "sunday": [null, "10:00 to 22:00"]}');
INSERT INTO public.outlet_hours (outlet_id, day_of_week, open_time, close_time) VALUES
    ('40000000-0000-0000-0000-000000000b01', 0, '11:00', '22:00'), ('40000000-0000-0000-0000-000000000b01', 1, '10:00', '22:00')
ON CONFLICT (outlet_id, day_of_week) DO UPDATE SET open_time = excluded.open_time, close_time = excluded.close_time;
SELECT pg_temp.expect('Later hours on Sunday', 'settings|opening_hours.changed|member|Omar Owner|Main|-|{"sunday": ["10:00 to 22:00", "11:00 to 22:00"]}');

INSERT INTO public.dining_areas (id, outlet_id, name) VALUES ('63000000-0000-0000-0000-000000000b01', '40000000-0000-0000-0000-000000000b01', 'Hall');
INSERT INTO public.dining_tables (outlet_id, area_id, label, seats) VALUES
    ('40000000-0000-0000-0000-000000000b01', '63000000-0000-0000-0000-000000000b01', 'T1', 4);
SELECT pg_temp.expect('A new area and table', 'settings|dining_area.added|member|Omar Owner|Main|Hall|{"name": [null, "Hall"]}',
    'settings|dining_table.added|member|Omar Owner|Main|T1|{"area": [null, "Hall"], "label": [null, "T1"], "seats": [null, 4]}');

UPDATE public.tenants SET bill_round_to_rupee = NOT bill_round_to_rupee, payment_upi = NOT payment_upi, updated_at = clock_timestamp()
WHERE id = '10000000-0000-0000-0000-000000000b01';
DO $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF cardinality(found) <> 2 OR found[1] NOT LIKE 'settings|bill\_rules.changed|member|Omar Owner|-|-|{"bill\_round\_to\_rupee": [%'
       OR found[2] NOT LIKE 'settings|payment\_methods.changed|member|Omar Owner|-|-|{"payment\_upi": [%' THEN
        RAISE EXCEPTION 'Restaurant settings were recorded as %', found;
    END IF;
END;
$$;

-- Around the app, and by the app on its own.
SELECT set_config('app.actor', '', true), set_config('app.source', '', true);
UPDATE public.menu_item_variants SET price = 1 WHERE id = '62000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('A price changed in the database', 'menu|dish_size.changed|database|-|-|Paneer Tikka · Half|{"price": [100.00, 1.00]}');
SELECT set_config('app.source', 'app', true);
UPDATE public.menu_item_variants SET price = 100 WHERE id = '62000000-0000-0000-0000-000000000b01';
SELECT pg_temp.expect('A price changed by the app itself', 'menu|dish_size.changed|system|-|-|Paneer Tikka · Half|{"price": [1.00, 100.00]}');

-- One removal, one entry: what goes with it is not listed again.
DELETE FROM public.menu_items WHERE id = '61000000-0000-0000-0000-000000000b01';
DELETE FROM public.outlets WHERE id = '40000000-0000-0000-0000-000000000b01';
DO $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF cardinality(found) <> 2 OR found[1] NOT LIKE 'menu|dish.removed|system|-|-|Paneer Tikka|%"base\_price": [200%, null]%'
       OR found[2] NOT LIKE 'settings|outlet.removed|system|-|-|Main|%' THEN
        RAISE EXCEPTION 'Removals were recorded as %', found;
    END IF;
END;
$$;
DELETE FROM public.tenants WHERE id = '10000000-0000-0000-0000-000000000b01';
DO $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF cardinality(found) <> 1 OR found[1] NOT LIKE 'platform|restaurant.removed|%' THEN
        RAISE EXCEPTION 'Removing the restaurant was recorded as %', found;
    END IF;
END;
$$;

-- Payment tables hold keys. Only the listed columns may leave them.
DO $$
BEGIN
    IF hospitality_private.audit_values('payment_connections', '{"mode": "live", "active": true, "merchant": "acc_1", "auth_type": "oauth", "credentials": "hidden", "expires_at": "x"}')
       IS DISTINCT FROM '{"mode": "live", "active": true, "merchant": "acc_1"}'::jsonb
       OR hospitality_private.audit_values('payment_connections', '{"mode": "test", "active": true, "merchant": "test-key:AB", "auth_type": "api_key"}')
       IS DISTINCT FROM '{"mode": "test", "active": true, "merchant": null}'::jsonb
       OR hospitality_private.audit_values('restaurant_coupons', '{"code": "TEN", "kind": "percentage", "value": 1000}')
       IS DISTINCT FROM '{"code": "TEN", "discount_bps": 1000}'::jsonb
       OR hospitality_private.audit_values('customer_tags', '{"name": "VIP", "kind": "vip", "discount_kind": "fixed", "discount_value": 5000}')
       IS DISTINCT FROM '{"name": "VIP", "kind": "vip", "discount_minor": 5000}'::jsonb
       OR hospitality_private.audit_values('dining_table_qr_codes', '{"token": "hidden"}') <> '{}'::jsonb THEN
        RAISE EXCEPTION 'A payment key or a QR code would reach the log, or a discount would lose its kind';
    END IF;
    IF has_function_privilege('authenticated', 'hospitality_private.attach_settings_audit()', 'EXECUTE')
       OR has_function_privilege('anon', 'hospitality_private.audit_values(text,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'App users can call the settings log functions';
    END IF;
END;
$$;
ROLLBACK;
