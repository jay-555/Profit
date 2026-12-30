-- Takeaway and delivery prices, what a category sets for its dishes, dishes that come back in stock by themselves, and dish photos.
-- Run as one transaction after 20261231000007_menu_extras.sql, before or after the app that goes with it: until then the app keeps
-- today's menu and says that these need a database update. Existing dishes, prices and orders do not change.
DO $guard$
BEGIN
    IF to_regclass('public.menu_combo_items') IS NULL THEN
        RAISE EXCEPTION 'Apply the menu extras update (20261231000007_menu_extras.sql) first';
    END IF;
    IF to_regclass('public.order_menu_prices') IS NOT NULL THEN
        RAISE EXCEPTION 'The menu order prices update is already applied';
    END IF;
END;
$guard$;

-- What a dish, or one size of it, costs as takeaway or delivery. Without an outlet it is for every outlet. No row means the usual price.
CREATE TABLE public.order_menu_prices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    outlet_id uuid REFERENCES public.outlets (id) ON DELETE CASCADE,
    order_type text NOT NULL CHECK (order_type IN ('takeaway', 'delivery')),
    menu_item_id uuid NOT NULL REFERENCES public.menu_items (id) ON DELETE CASCADE,
    variant_id uuid REFERENCES public.menu_item_variants (id) ON DELETE CASCADE,
    price numeric(10, 2) NOT NULL CHECK (price >= 0)
);
CREATE UNIQUE INDEX uq_order_menu_prices ON public.order_menu_prices (menu_item_id, order_type,
    (COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)), (COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX idx_order_menu_prices_tenant ON public.order_menu_prices (tenant_id, outlet_id);

-- A new dish in the category starts with these.
ALTER TABLE public.menu_categories
    ADD COLUMN default_tax_category text CONSTRAINT chk_menu_categories_default_tax CHECK (btrim(default_tax_category) <> ''),
    ADD COLUMN default_prep_minutes integer CONSTRAINT chk_menu_categories_default_prep CHECK (default_prep_minutes > 0);

-- The kitchen that cooks a category at each outlet. It cooks the dishes whose own station is not at that outlet.
CREATE TABLE public.menu_category_stations (
    category_id uuid NOT NULL REFERENCES public.menu_categories (id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL REFERENCES public.outlets (id) ON DELETE CASCADE,
    station_id uuid NOT NULL REFERENCES public.kitchen_stations (id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    PRIMARY KEY (category_id, outlet_id)
);
CREATE INDEX idx_menu_category_stations_station ON public.menu_category_stations (station_id);

-- A sold out dish that the app puts back in stock at a set time. Without an outlet it is sold out everywhere.
CREATE TABLE public.menu_stock_returns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items (id) ON DELETE CASCADE,
    outlet_id uuid REFERENCES public.outlets (id) ON DELETE CASCADE,
    returns_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX uq_menu_stock_returns ON public.menu_stock_returns
    (menu_item_id, (COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX idx_menu_stock_returns_due ON public.menu_stock_returns (returns_at);

-- Any other change of stock wins, so an old return time never puts a dish back that someone sold out again.
CREATE FUNCTION hospitality_private.forget_stock_return()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_TABLE_NAME = 'menu_items' THEN
        DELETE FROM public.menu_stock_returns WHERE menu_item_id = NEW.id AND outlet_id IS NULL;
    ELSE
        DELETE FROM public.menu_stock_returns WHERE menu_item_id = NEW.menu_item_id AND outlet_id = NEW.outlet_id;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER forget_stock_return AFTER UPDATE OF is_available ON public.menu_items
    FOR EACH ROW WHEN (OLD.is_available IS DISTINCT FROM NEW.is_available) EXECUTE FUNCTION hospitality_private.forget_stock_return();
CREATE TRIGGER forget_stock_return AFTER UPDATE OF is_available ON public.outlet_menu_items
    FOR EACH ROW WHEN (OLD.is_available IS DISTINCT FROM NEW.is_available) EXECUTE FUNCTION hospitality_private.forget_stock_return();

-- Photos of dishes, made small by the browser before they are sent. menu_items.image_url holds the address the app serves one at.
CREATE TABLE public.menu_photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1048576),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_menu_photos_tenant ON public.menu_photos (tenant_id, created_at);

-- Backend only.
ALTER TABLE public.order_menu_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_category_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_stock_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_menu_prices, public.menu_category_stations, public.menu_stock_returns, public.menu_photos
    FROM PUBLIC, anon, authenticated;

-- The activity log gets an entry for each change, named after what a person sees on screen.
CREATE FUNCTION hospitality_private.audit_menu_order_price_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    before jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
    after jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
    saved jsonb := COALESCE(after, before);
    differences jsonb := hospitality_private.audit_differences(
        hospitality_private.audit_values(TG_TABLE_NAME, before), hospitality_private.audit_values(TG_TABLE_NAME, after));
    actor uuid := hospitality_private.acting_user();
    subject text;
    detail text;
BEGIN
    IF TG_TABLE_NAME = 'order_menu_prices' THEN
        subject := (SELECT m.name FROM public.menu_items m WHERE m.id = (saved->>'menu_item_id')::uuid);
        detail := concat_ws(' · ', (SELECT v.name FROM public.menu_item_variants v WHERE v.id = (saved->>'variant_id')::uuid),
            initcap(saved->>'order_type'));
    ELSE
        subject := (SELECT c.name FROM public.menu_categories c WHERE c.id = (saved->>'category_id')::uuid);
        detail := (SELECT s.name FROM public.kitchen_stations s WHERE s.id = (saved->>'station_id')::uuid);
    END IF;
    -- Rows that only go because what they belong to went. That removal has its own entry.
    IF TG_OP = 'DELETE' AND (subject IS NULL
        OR (saved->>'variant_id' IS NOT NULL AND NOT EXISTS (SELECT FROM public.menu_item_variants v WHERE v.id = (saved->>'variant_id')::uuid))
        OR (saved->>'outlet_id' IS NOT NULL AND NOT EXISTS (SELECT FROM public.outlets o WHERE o.id = (saved->>'outlet_id')::uuid))
        OR NOT EXISTS (SELECT FROM public.tenants t WHERE t.id = (saved->>'tenant_id')::uuid)) THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND differences = '{}'::jsonb THEN
        RETURN NULL;
    END IF;
    PERFORM hospitality_private.write_audit('menu',
        TG_ARGV[0] || '.' || CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'DELETE' THEN 'removed' ELSE 'changed' END,
        (saved->>'tenant_id')::uuid, (saved->>'outlet_id')::uuid, hospitality_private.acting_kind(actor), actor,
        COALESCE((saved->>'menu_item_id')::uuid, (saved->>'category_id')::uuid), concat_ws(' · ', subject, detail),
        CASE WHEN differences = '{}'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('changes', differences) END);
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_menu_order_prices_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.order_menu_prices
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_order_price_change('order_price');
CREATE TRIGGER write_menu_order_prices_to_audit_log AFTER INSERT OR UPDATE OR DELETE ON public.menu_category_stations
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_menu_order_price_change('category_kitchen');

REVOKE EXECUTE ON FUNCTION hospitality_private.forget_stock_return(), hospitality_private.audit_menu_order_price_change()
    FROM PUBLIC, anon, authenticated;
