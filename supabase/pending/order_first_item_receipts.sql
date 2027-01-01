CREATE TABLE public.restaurant_order_first_item_receipts (
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    session_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL UNIQUE,
    order_version bigint NOT NULL CHECK (order_version > 0),
    created_draft boolean NOT NULL,
    request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
    PRIMARY KEY (tenant_id, outlet_id, actor_id, operation_id),
    FOREIGN KEY (session_id,outlet_id,tenant_id) REFERENCES public.dining_sessions(id,outlet_id,tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY (order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
ALTER TABLE public.restaurant_order_first_item_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_first_item_receipts FROM PUBLIC, anon, authenticated;
