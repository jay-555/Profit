-- One-time restaurant setup captured on the tenant row.

ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS city text,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS outlet_name text,
    ADD COLUMN IF NOT EXISTS gst_number text,
    ADD COLUMN IF NOT EXISTS fssai_number text,
    ADD COLUMN IF NOT EXISTS setup_completed_at timestamptz;
