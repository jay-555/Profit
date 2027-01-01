-- Open price dishes: the price is not fixed on the menu, so staff enter it each time the dish is ordered.
-- Run as one transaction. Existing dishes keep their fixed price (open price off).
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'menu_items' AND column_name = 'is_open_price') THEN
        RAISE EXCEPTION 'Column menu_items.is_open_price already exists; the open price update is already applied';
    END IF;
END;
$guard$;

ALTER TABLE public.menu_items ADD COLUMN is_open_price boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.menu_items.is_open_price IS 'The price is not fixed: staff must enter it when they add the dish. base_price is only a suggestion.';
