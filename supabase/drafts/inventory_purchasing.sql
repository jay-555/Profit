-- Review only. Requires inventory_management_v1 and outlet-scoped permissions.
CREATE TABLE public.inventory_purchase_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    supplier_name text NOT NULL,
    number bigint GENERATED ALWAYS AS IDENTITY,
    status text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','partial','received','cancelled')),
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(tenant_id,outlet_id,id),
    FOREIGN KEY(tenant_id,outlet_id) REFERENCES public.outlets(tenant_id,id),
    FOREIGN KEY(tenant_id,supplier_id) REFERENCES public.inventory_suppliers(tenant_id,id)
);
CREATE INDEX inventory_purchase_queue ON public.inventory_purchase_orders(tenant_id,outlet_id,status,created_at DESC);
CREATE TABLE public.inventory_purchase_lines (
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_name text NOT NULL,
    unit text NOT NULL,
    quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
    received numeric(12,3) NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND quantity),
    unit_cost numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
    PRIMARY KEY(tenant_id,outlet_id,order_id,item_id),
    FOREIGN KEY(tenant_id,outlet_id,order_id) REFERENCES public.inventory_purchase_orders(tenant_id,outlet_id,id),
    FOREIGN KEY(tenant_id,item_id) REFERENCES public.inventory_items(tenant_id,id)
);
CREATE TABLE public.inventory_supply_operations (
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES auth.users(id),
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(tenant_id,outlet_id,operation_id),
    FOREIGN KEY(tenant_id,outlet_id) REFERENCES public.outlets(tenant_id,id)
);
ALTER TABLE public.inventory_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_supply_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_purchase_orders, public.inventory_purchase_lines,
    public.inventory_supply_operations FROM PUBLIC, anon, authenticated;
