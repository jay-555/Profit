-- Rehearsal only. Apply after waiter_assignment in one transaction.
-- An open item is a one-off line with a custom name and price that is not on the menu.
-- Order lines previously required a menu item id, so that column becomes optional for these lines.
-- Kitchen routing uses the station staff chose. Existing menu lines keep a menu item id and no station of their own.

ALTER TABLE public.restaurant_order_items
  ALTER COLUMN menu_item_id DROP NOT NULL;

ALTER TABLE public.restaurant_order_items
  ADD COLUMN IF NOT EXISTS is_open_item boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS station_id uuid;

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.restaurant_order_items'::regclass AND conname = 'restaurant_order_items_open_item_check'
  ) THEN
    ALTER TABLE public.restaurant_order_items
      ADD CONSTRAINT restaurant_order_items_open_item_check CHECK (
        (NOT is_open_item AND menu_item_id IS NOT NULL AND station_id IS NULL)
        OR (is_open_item AND menu_item_id IS NULL AND variant_id IS NULL AND variant_name IS NULL AND station_id IS NOT NULL)
      );
  END IF;
END
$check$;

COMMENT ON COLUMN public.restaurant_order_items.is_open_item IS 'True for a one-off item with a custom name and price that is not on the menu.';
COMMENT ON COLUMN public.restaurant_order_items.station_id IS 'Kitchen station chosen for an open item. Null on menu dishes, which route from the catalog.';
COMMENT ON COLUMN public.restaurant_order_items.menu_item_id IS 'Catalog dish this line came from. Null on an open item.';

-- Let the seeded restaurant roles add open items. Custom roles stay as the restaurant set them.
CREATE FUNCTION hospitality_private.grant_open_items()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.role_key IN ('owner','manager','waiter') AND NEW.is_system THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['orders:open_item']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_open_items() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_open_items BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_open_items();

LOCK TABLE public.tenant_roles IN SHARE ROW EXCLUSIVE MODE;
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['orders:open_item']) ORDER BY 1),
    revision = revision + 1
WHERE role_key IN ('owner','manager','waiter') AND is_system
  AND NOT permission_keys @> ARRAY['orders:open_item'];
