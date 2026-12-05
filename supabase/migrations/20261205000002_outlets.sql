-- Restaurant identity stays on the tenant. Address, tax, and hours live on an outlet.

ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS legal_name text,
    ADD COLUMN IF NOT EXISTS pan text,
    ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Kolkata';

ALTER TABLE public.tenants
    DROP CONSTRAINT IF EXISTS chk_tenants_currency;

ALTER TABLE public.tenants
    ADD CONSTRAINT chk_tenants_currency
    CHECK (currency ~ '^[A-Z]{3}$');

ALTER TABLE public.tenants
    DROP CONSTRAINT IF EXISTS chk_tenants_pan;

ALTER TABLE public.tenants
    ADD CONSTRAINT chk_tenants_pan
    CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');

CREATE TABLE IF NOT EXISTS public.outlets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name text NOT NULL,
    address text,
    city text,
    state text,
    pincode text,
    phone text,
    country text NOT NULL DEFAULT 'IN',
    gst_number text,
    fssai_number text,
    gst_scheme text NOT NULL DEFAULT 'regular',
    tax_mode text NOT NULL DEFAULT 'inclusive',
    invoice_prefix text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_outlets_gst_scheme CHECK (gst_scheme IN ('regular', 'composition')),
    CONSTRAINT chk_outlets_tax_mode CHECK (tax_mode IN ('inclusive', 'exclusive')),
    CONSTRAINT chk_outlets_invoice_prefix CHECK (invoice_prefix IS NULL OR invoice_prefix ~ '^[A-Z0-9]{1,4}$')
);

CREATE INDEX IF NOT EXISTS idx_outlets_tenant_id ON public.outlets(tenant_id);

CREATE TABLE IF NOT EXISTS public.outlet_hours (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL,
    open_time text NOT NULL,
    close_time text NOT NULL,
    CONSTRAINT uq_outlet_hours_day UNIQUE (outlet_id, day_of_week),
    CONSTRAINT chk_outlet_hours_day CHECK (day_of_week BETWEEN 0 AND 6),
    CONSTRAINT chk_outlet_hours_open CHECK (open_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT chk_outlet_hours_close CHECK (close_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

CREATE TABLE IF NOT EXISTS public.outlet_closures (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    closed_on date NOT NULL,
    reason text,
    CONSTRAINT uq_outlet_closures_day UNIQUE (outlet_id, closed_on)
);

-- Move the one-outlet columns captured by the first setup form.
INSERT INTO public.outlets (tenant_id, name, city, phone, gst_number, fssai_number)
SELECT
    id,
    COALESCE(NULLIF(btrim(outlet_name), ''), name),
    NULLIF(btrim(city), ''),
    NULLIF(btrim(phone), ''),
    NULLIF(btrim(gst_number), ''),
    NULLIF(btrim(fssai_number), '')
FROM public.tenants
WHERE outlet_name IS NOT NULL
   OR city IS NOT NULL
   OR phone IS NOT NULL
   OR gst_number IS NOT NULL
   OR fssai_number IS NOT NULL;

ALTER TABLE public.tenants
    DROP COLUMN IF EXISTS city,
    DROP COLUMN IF EXISTS phone,
    DROP COLUMN IF EXISTS outlet_name,
    DROP COLUMN IF EXISTS gst_number,
    DROP COLUMN IF EXISTS fssai_number;

ALTER TABLE public.outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outlet_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outlet_closures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view outlets" ON public.outlets;
CREATE POLICY "Members can view outlets"
    ON public.outlets
    FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Members can view outlet hours" ON public.outlet_hours;
CREATE POLICY "Members can view outlet hours"
    ON public.outlet_hours
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.outlets o
            WHERE o.id = outlet_id
              AND public.is_tenant_member(o.tenant_id)
        )
    );

DROP POLICY IF EXISTS "Members can view outlet closures" ON public.outlet_closures;
CREATE POLICY "Members can view outlet closures"
    ON public.outlet_closures
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.outlets o
            WHERE o.id = outlet_id
              AND public.is_tenant_member(o.tenant_id)
        )
    );
