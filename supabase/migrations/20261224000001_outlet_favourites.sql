-- Favourite dishes on the order screen: one shared list for each outlet.
-- Run as one transaction. Nothing existing changes; every outlet starts with an empty list.
DO $guard$
BEGIN
    IF to_regclass('public.outlet_favourite_items') IS NOT NULL THEN
        RAISE EXCEPTION 'Table outlet_favourite_items already exists; the favourites update is already applied';
    END IF;
END;
$guard$;

CREATE TABLE public.outlet_favourite_items (
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (outlet_id, menu_item_id)
);

-- Only the API reads and writes this table.
ALTER TABLE public.outlet_favourite_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlet_favourite_items FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.outlet_favourite_items IS 'Dishes starred for an outlet, shown under Favourites on the order screen.';
