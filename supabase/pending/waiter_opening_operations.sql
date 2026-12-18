-- Additive candidate. Requires scoped live dining sessions and customer foundation.
CREATE TABLE public.waiter_opening_operations (
    operation_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    table_id uuid NOT NULL,
    session_id uuid NOT NULL,
    expected_version bigint NOT NULL CHECK (expected_version >= 0),
    request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, outlet_id, actor_id, operation_id),
    UNIQUE (session_id),
    FOREIGN KEY (table_id, outlet_id, tenant_id)
        REFERENCES public.live_dining_tables(table_id, outlet_id, tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY (session_id, outlet_id, tenant_id)
        REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE RESTRICT,
    CHECK (operation_id <> '00000000-0000-0000-0000-000000000000'::uuid)
);
ALTER TABLE public.waiter_opening_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.waiter_opening_operations FROM PUBLIC, anon, authenticated;
-- Backend-only receipts. No customer name or phone stored in the receipt.
