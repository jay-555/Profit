-- Shared add-on groups, HSN codes, packing charges, prices by dining area, timed menus and combos.
-- Run as one transaction after 20261231000005_limited_app_login.sql, before or after the app that goes with it: until then the
-- app keeps today's menu and says that these need a database update. Existing dishes, prices and orders do not change.
DO $guard$
BEGIN
    IF to_regclass('public.shared_addon_groups') IS NOT NULL THEN
        RAISE EXCEPTION 'The menu extras update is already applied';
    END IF;
END;
$guard$;

ALTER TABLE public.menu_items
    -- Printed on the bill beside the dish. Goods use 4, 6 or 8 digits and services use 6.
    ADD COLUMN hsn_code text CONSTRAINT chk_menu_items_hsn_code CHECK (hsn_code ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
    -- Added for each one sold as takeaway or delivery, and taxed like the dish.
    ADD COLUMN packing_charge numeric(10, 2) NOT NULL DEFAULT 0 CONSTRAINT chk_menu_items_packing_charge CHECK (packing_charge >= 0);

-- A shared group is edited in one place. Each dish that uses it holds a copy in modifier_groups, so orders, guest menus and
-- outlet prices read add-ons as they always did, and an edit here is written to every copy.
CREATE TABLE public.shared_addon_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
    min_selections integer NOT NULL DEFAULT 0 CHECK (min_selections >= 0),
    max_selections integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (max_selections >= 1 AND max_selections >= min_selections)
);
CREATE UNIQUE INDEX uq_shared_addon_groups_name ON public.shared_addon_groups (tenant_id, lower(name));

CREATE TABLE public.shared_addon_options (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    shared_group_id uuid NOT NULL REFERENCES public.shared_addon_groups (id) ON DELETE CASCADE,
    name text NOT NULL CHECK (btrim(name) <> ''),
    price numeric(10, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    dietary_type text NOT NULL DEFAULT 'veg' CHECK (dietary_type IN ('veg', 'non_veg', 'egg', 'vegan')),
    is_available boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX idx_shared_addon_options_group ON public.shared_addon_options (shared_group_id, sort_order);

-- When a shared group is deleted, the dishes keep their add-ons as their own.
ALTER TABLE public.modifier_groups ADD COLUMN shared_group_id uuid REFERENCES public.shared_addon_groups (id) ON DELETE SET NULL;
ALTER TABLE public.modifier_options ADD COLUMN shared_option_id uuid REFERENCES public.shared_addon_options (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX uq_modifier_groups_shared ON public.modifier_groups (shared_group_id, menu_item_id) WHERE shared_group_id IS NOT NULL;
CREATE INDEX idx_modifier_options_shared ON public.modifier_options (shared_option_id) WHERE shared_option_id IS NOT NULL;

-- What a dish, or one size of it, costs at the tables of one area. No row means the usual price.
CREATE TABLE public.area_menu_prices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL REFERENCES public.outlets (id) ON DELETE CASCADE,
    area_id uuid NOT NULL REFERENCES public.dining_areas (id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items (id) ON DELETE CASCADE,
    variant_id uuid REFERENCES public.menu_item_variants (id) ON DELETE CASCADE,
    price numeric(10, 2) NOT NULL CHECK (price >= 0)
);
CREATE UNIQUE INDEX uq_area_menu_prices ON public.area_menu_prices
    (area_id, menu_item_id, (COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX idx_area_menu_prices_outlet ON public.area_menu_prices (tenant_id, outlet_id);
CREATE INDEX idx_area_menu_prices_dish ON public.area_menu_prices (menu_item_id);

-- A dish on one or more timed menus is sold only while one of them is on. Other dishes are sold all day.
CREATE TABLE public.timed_menus (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    -- 0 is Sunday. A menu that ends after midnight belongs to the day it starts on.
    days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
    starts_at time NOT NULL,
    ends_at time NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (starts_at <> ends_at)
);
CREATE UNIQUE INDEX uq_timed_menus_name ON public.timed_menus (tenant_id, lower(name));

CREATE TABLE public.timed_menu_items (
    timed_menu_id uuid NOT NULL REFERENCES public.timed_menus (id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items (id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    PRIMARY KEY (timed_menu_id, menu_item_id)
);
CREATE INDEX idx_timed_menu_items_dish ON public.timed_menu_items (menu_item_id);

-- What one combo holds. The combo itself is an ordinary dish with its own price, tax and kitchen station.
-- A dish or size that a combo uses cannot be deleted; removing the whole restaurant still works.
CREATE TABLE public.menu_combo_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    combo_id uuid NOT NULL REFERENCES public.menu_items (id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items (id),
    variant_id uuid REFERENCES public.menu_item_variants (id),
    quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
    sort_order integer NOT NULL DEFAULT 0,
    CHECK (combo_id <> menu_item_id)
);
CREATE INDEX idx_menu_combo_items_combo ON public.menu_combo_items (combo_id, sort_order);
CREATE INDEX idx_menu_combo_items_dish ON public.menu_combo_items (menu_item_id);
CREATE INDEX idx_menu_combo_items_variant ON public.menu_combo_items (variant_id) WHERE variant_id IS NOT NULL;

-- Whether a timed menu is on at this local date and time.
CREATE FUNCTION hospitality_private.timed_menu_is_on(days smallint[], starts_at time, ends_at time, local_time timestamp)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT CASE WHEN starts_at < ends_at
        THEN local_time::time >= starts_at AND local_time::time < ends_at AND EXTRACT(dow FROM local_time)::smallint = ANY (days)
        ELSE (local_time::time >= starts_at AND EXTRACT(dow FROM local_time)::smallint = ANY (days))
            OR (local_time::time < ends_at AND EXTRACT(dow FROM local_time - interval '1 day')::smallint = ANY (days)) END;
$$;

-- Backend only.
ALTER TABLE public.shared_addon_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_addon_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.area_menu_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timed_menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timed_menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_combo_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shared_addon_groups, public.shared_addon_options, public.area_menu_prices, public.timed_menus,
    public.timed_menu_items, public.menu_combo_items FROM PUBLIC, anon, authenticated;

-- The activity log gets an entry for each change, named after what a person sees on screen.
CREATE FUNCTION hospitality_private.audit_menu_extras_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    before jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
    after jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
    saved jsonb := COALESCE(after, before);
    differences jsonb := hospitality_private.audit_differences(
        hospitality_private.audit_values(TG_TABLE_NAME, before), hospitality_private.audit_values(TG_TABLE_NAME, after));
    actor uuid := hospitality_private.acting_user();
    dish text := (SELECT m.name FROM public.menu_items m WHERE m.id = (saved->>'menu_item_id')::uuid);
    size text := (SELECT v.name FROM public.menu_item_variants v WHERE v.id = (saved->>'variant_id')::uuid);
    parent text;
BEGIN
    parent := CASE TG_TABLE_NAME
        WHEN 'shared_addon_options' THEN (SELECT g.name FROM public.shared_addon_groups g WHERE g.id = (saved->>'shared_group_id')::uuid)
        WHEN 'area_menu_prices' THEN (SELECT a.name FROM public.dining_areas a WHERE a.id = (saved->>'area_id')::uuid)
        WHEN 'timed_menu_items' THEN (SELECT t.name FROM public.timed_menus t WHERE t.id = (saved->>'timed_menu_id')::uuid)
        WHEN 'menu_combo_items' THEN (SELECT m.name FROM public.menu_items m WHERE m.id = (saved->>'combo_id')::uuid)
        ELSE saved->>'name' END;
    -- Rows that only go because what they belong to went. That removal has its own entry.
    IF TG_OP = 'DELETE' AND (parent IS NULL OR (saved ? 'menu_item_id' AND dish IS NULL)
        OR NOT EXISTS (SELECT FROM public.tenants t WHERE t.id = (saved->>'tenant_id')::uuid)) THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND differences = '{}'::jsonb THEN
        RETURN NULL;
    END IF;
    PERFORM hospitality_private.write_audit('menu',
        TG_ARGV[0] || '.' || CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'DELETE' THEN 'removed' ELSE 'changed' END,
        (saved->>'tenant_id')::uuid, (saved->>'outlet_id')::uuid, hospitality_private.acting_kind(actor), actor,
        COALESCE((saved->>'id')::uuid, (saved->>'menu_item_id')::uuid),
        concat_ws(' · ', parent, COALESCE(dish, CASE WHEN TG_TABLE_NAME = 'shared_addon_options' THEN saved->>'name' END), size),
        CASE WHEN differences = '{}'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('changes', differences) END);
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.shared_addon_groups
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('shared_addon_group');
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.shared_addon_options
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('shared_addon');
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.area_menu_prices
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('area_price');
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.timed_menus
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('timed_menu');
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR DELETE ON public.timed_menu_items
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('timed_menu_dish');
CREATE TRIGGER write_menu_extras_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.menu_combo_items
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_extras_change('combo_dish');

REVOKE EXECUTE ON FUNCTION hospitality_private.timed_menu_is_on(smallint[], time, time, timestamp),
    hospitality_private.audit_menu_extras_change() FROM PUBLIC, anon, authenticated;
