CREATE TABLE public.restaurant_order_round_dispatch_receipts (
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    order_id uuid NOT NULL UNIQUE,
    draft_version bigint NOT NULL CHECK (draft_version >= 0),
    expected_subtotal numeric NOT NULL CHECK (expected_subtotal >= 0 AND expected_subtotal = round(expected_subtotal, 2)),
    customer_acknowledged boolean NOT NULL,
    ticket_ids uuid[] NOT NULL CHECK (cardinality(ticket_ids) > 0),
    PRIMARY KEY (tenant_id, outlet_id, actor_id, operation_id),
    FOREIGN KEY (order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
ALTER TABLE public.restaurant_order_round_dispatch_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_round_dispatch_receipts FROM PUBLIC, anon, authenticated;
