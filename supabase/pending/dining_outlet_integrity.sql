-- Execute in a single transaction using the existing migration runner.
-- Fail without changing data if any historical relationship is inconsistent.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.dining_tables t
        LEFT JOIN public.dining_areas a ON a.id = t.area_id
        WHERE a.id IS NULL OR a.outlet_id IS DISTINCT FROM t.outlet_id
    ) THEN
        RAISE EXCEPTION 'Dining outlet integrity preflight failed; inspect mismatched area/outlet relationships before retrying';
    END IF;
END $$;

ALTER TABLE public.dining_areas
    ADD CONSTRAINT uq_dining_areas_id_outlet UNIQUE (id, outlet_id);

ALTER TABLE public.dining_tables
    ADD CONSTRAINT fk_dining_tables_area_outlet
    FOREIGN KEY (area_id, outlet_id)
    REFERENCES public.dining_areas (id, outlet_id)
    ON DELETE CASCADE;
