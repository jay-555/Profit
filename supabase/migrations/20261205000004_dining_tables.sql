-- Dining areas and tables for the primary outlet.

CREATE TABLE IF NOT EXISTS public.dining_areas (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_dining_areas_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 80)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dining_areas_outlet_name
    ON public.dining_areas (outlet_id, lower(name));

CREATE INDEX IF NOT EXISTS idx_dining_areas_outlet_id ON public.dining_areas(outlet_id);

CREATE TABLE IF NOT EXISTS public.dining_tables (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    area_id uuid NOT NULL REFERENCES public.dining_areas(id) ON DELETE CASCADE,
    label text NOT NULL,
    seats integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_dining_tables_label CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
    CONSTRAINT chk_dining_tables_seats CHECK (seats BETWEEN 1 AND 99)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dining_tables_outlet_label
    ON public.dining_tables (outlet_id, lower(label));

CREATE INDEX IF NOT EXISTS idx_dining_tables_area_id ON public.dining_tables(area_id);

ALTER TABLE public.dining_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dining_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view dining areas" ON public.dining_areas;
CREATE POLICY "Members can view dining areas"
    ON public.dining_areas
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.outlets o
            WHERE o.id = outlet_id
              AND public.is_tenant_member(o.tenant_id)
        )
    );

DROP POLICY IF EXISTS "Members can view dining tables" ON public.dining_tables;
CREATE POLICY "Members can view dining tables"
    ON public.dining_tables
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.outlets o
            WHERE o.id = outlet_id
              AND public.is_tenant_member(o.tenant_id)
        )
    );
