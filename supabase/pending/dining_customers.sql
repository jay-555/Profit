-- Apply after dining_session_table_assignments, which adds the scoped session key.
BEGIN;

CREATE TABLE public.restaurant_customers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    display_name text CHECK (char_length(display_name) BETWEEN 1 AND 120),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, phone),
    UNIQUE (id, tenant_id)
);

CREATE TABLE public.dining_session_customers (
    session_id uuid PRIMARY KEY,
    outlet_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    linked_by uuid NOT NULL,
    linked_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (session_id, outlet_id, tenant_id)
        REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY (customer_id, tenant_id)
        REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE RESTRICT
);

CREATE INDEX idx_dining_session_customers_customer ON public.dining_session_customers (tenant_id, customer_id);

ALTER TABLE public.restaurant_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dining_session_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_customers, public.dining_session_customers FROM PUBLIC, anon, authenticated;

COMMIT;
