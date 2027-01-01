-- Inventory Management V1: Suppliers, Master Ingredients, Outlet Pantry Balances, Immutable Stock Ledger, and Dish Recipes (BOM).
-- Multi-tenant isolation via composite (tenant_id, ...) foreign keys and PostgreSQL Row-Level Security (RLS).
-- Read access: active tenant members (public.is_tenant_member).
-- Write access: owners and admins only (public.has_tenant_role(..., ARRAY['owner', 'admin'])).

-- ============================================================================
-- 0. Tenant-Composite Parent Keys on Existing Tables (Idempotent)
-- ============================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_outlets_tenant_id') THEN
        ALTER TABLE public.outlets ADD CONSTRAINT uq_outlets_tenant_id UNIQUE (tenant_id, id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_menu_items_tenant_id') THEN
        ALTER TABLE public.menu_items ADD CONSTRAINT uq_menu_items_tenant_id UNIQUE (tenant_id, id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_menu_item_variants_tenant_item_id') THEN
        ALTER TABLE public.menu_item_variants ADD CONSTRAINT uq_menu_item_variants_tenant_item_id UNIQUE (tenant_id, menu_item_id, id);
    END IF;
END $$;

-- ============================================================================
-- 1. Suppliers
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.inventory_suppliers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name text NOT NULL,
    contact_name text,
    phone text,
    email text,
    gst_number text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_inventory_suppliers_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT uq_inventory_suppliers_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_suppliers_tenant
    ON public.inventory_suppliers(tenant_id, name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_suppliers_tenant_name
    ON public.inventory_suppliers(tenant_id, lower(name));

-- ============================================================================
-- 2. Master Inventory Items (Ingredients / Pantry Catalog per Tenant)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.inventory_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name text NOT NULL,
    sku text,
    store_category text NOT NULL DEFAULT 'Dry Store',
    base_unit text NOT NULL DEFAULT 'kg',
    default_supplier_id uuid,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_inventory_items_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_inventory_items_store_not_blank CHECK (btrim(store_category) <> ''),
    CONSTRAINT chk_inventory_items_unit CHECK (base_unit IN ('kg', 'g', 'l', 'ml', 'pcs')),
    CONSTRAINT uq_inventory_items_tenant_id UNIQUE (tenant_id, id),
    CONSTRAINT fk_inventory_items_supplier_tenant
        FOREIGN KEY (tenant_id, default_supplier_id)
        REFERENCES public.inventory_suppliers(tenant_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_inventory_items_tenant_store
    ON public.inventory_items(tenant_id, store_category, name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_items_tenant_sku
    ON public.inventory_items(tenant_id, lower(sku))
    WHERE sku IS NOT NULL AND btrim(sku) <> '';

-- ============================================================================
-- 3. Per-Outlet Inventory Balances (with optimistic concurrency version)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.outlet_inventory_balances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL,
    inventory_item_id uuid NOT NULL,
    quantity_on_hand numeric(12, 3) NOT NULL DEFAULT 0,
    par_level numeric(12, 3) NOT NULL DEFAULT 0,
    reorder_point numeric(12, 3) NOT NULL DEFAULT 0,
    avg_unit_cost numeric(12, 2) NOT NULL DEFAULT 0,
    version bigint NOT NULL DEFAULT 0,
    last_restocked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_outlet_inventory_balance UNIQUE (outlet_id, inventory_item_id),
    CONSTRAINT chk_outlet_inventory_qty_non_negative CHECK (quantity_on_hand >= 0),
    CONSTRAINT chk_outlet_inventory_par_non_negative CHECK (par_level >= 0),
    CONSTRAINT chk_outlet_inventory_reorder_non_negative CHECK (reorder_point >= 0),
    CONSTRAINT chk_outlet_inventory_cost_non_negative CHECK (avg_unit_cost >= 0),
    CONSTRAINT chk_outlet_inventory_version_non_negative CHECK (version >= 0),
    CONSTRAINT fk_outlet_inventory_balances_outlet_tenant
        FOREIGN KEY (tenant_id, outlet_id)
        REFERENCES public.outlets(tenant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT fk_outlet_inventory_balances_item_tenant
        FOREIGN KEY (tenant_id, inventory_item_id)
        REFERENCES public.inventory_items(tenant_id, id)
        ON DELETE RESTRICT
);

ALTER TABLE public.outlet_inventory_balances
    ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_outlet_inventory_balances_scope
    ON public.outlet_inventory_balances(tenant_id, outlet_id, inventory_item_id);

-- ============================================================================
-- 4. Immutable Inventory Movements Ledger (Append-Only Audit Trail)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.inventory_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    outlet_id uuid NOT NULL,
    inventory_item_id uuid NOT NULL,
    movement_type text NOT NULL,
    quantity_delta numeric(12, 3) NOT NULL,
    balance_after numeric(12, 3) NOT NULL,
    unit_cost numeric(12, 2) NOT NULL DEFAULT 0,
    reference_type text,
    reference_id uuid,
    idempotency_key text,
    reason text,
    actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_inventory_movements_type CHECK (
        movement_type IN (
            'grn_receipt',
            'restock',
            'wastage',
            'spoilage',
            'adjustment',
            'stock_take',
            'order_consumption',
            'transfer_in',
            'transfer_out'
        )
    ),
    CONSTRAINT chk_inventory_movements_nonzero CHECK (quantity_delta <> 0),
    CONSTRAINT chk_inventory_movements_balance_non_negative CHECK (balance_after >= 0),
    CONSTRAINT chk_inventory_movements_cost_non_negative CHECK (unit_cost >= 0),
    CONSTRAINT chk_inventory_movements_idempotency_not_blank CHECK (idempotency_key IS NULL OR btrim(idempotency_key) <> ''),
    CONSTRAINT fk_inventory_movements_outlet_tenant
        FOREIGN KEY (tenant_id, outlet_id)
        REFERENCES public.outlets(tenant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_inventory_movements_item_tenant
        FOREIGN KEY (tenant_id, inventory_item_id)
        REFERENCES public.inventory_items(tenant_id, id)
        ON DELETE RESTRICT
);

ALTER TABLE public.inventory_movements
    ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE INDEX IF NOT EXISTS idx_inventory_movements_outlet_item_time
    ON public.inventory_movements(tenant_id, outlet_id, inventory_item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_outlet_time
    ON public.inventory_movements(tenant_id, outlet_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_movements_idempotency
    ON public.inventory_movements(tenant_id, outlet_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.prevent_inventory_movements_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'inventory_movements is append-only and cannot be updated or deleted'
        USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_movements_append_only ON public.inventory_movements;
CREATE TRIGGER trg_inventory_movements_append_only
    BEFORE UPDATE OR DELETE ON public.inventory_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_inventory_movements_mutation();

-- ============================================================================
-- 5. Menu Item Recipes (BOM - Bill of Materials)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_item_recipes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL,
    variant_id uuid,
    inventory_item_id uuid NOT NULL,
    quantity_required numeric(12, 3) NOT NULL,
    unit text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_menu_item_recipes_qty_positive CHECK (quantity_required > 0),
    CONSTRAINT chk_menu_item_recipes_unit CHECK (unit IN ('kg', 'g', 'l', 'ml', 'pcs')),
    CONSTRAINT fk_menu_item_recipes_menu_item_tenant
        FOREIGN KEY (tenant_id, menu_item_id)
        REFERENCES public.menu_items(tenant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT fk_menu_item_recipes_variant_tenant
        FOREIGN KEY (tenant_id, menu_item_id, variant_id)
        REFERENCES public.menu_item_variants(tenant_id, menu_item_id, id)
        ON DELETE CASCADE,
    CONSTRAINT fk_menu_item_recipes_item_tenant
        FOREIGN KEY (tenant_id, inventory_item_id)
        REFERENCES public.inventory_items(tenant_id, id)
        ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_item_recipes_item_variant_ing
    ON public.menu_item_recipes(
        menu_item_id,
        COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
        inventory_item_id
    );

CREATE INDEX IF NOT EXISTS idx_menu_item_recipes_tenant_item
    ON public.menu_item_recipes(tenant_id, menu_item_id);

-- ============================================================================
-- 6. Row-Level Security (RLS)
-- ============================================================================
ALTER TABLE public.inventory_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outlet_inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_item_recipes ENABLE ROW LEVEL SECURITY;

-- Suppliers
DROP POLICY IF EXISTS "Tenant members can view inventory suppliers" ON public.inventory_suppliers;
CREATE POLICY "Tenant members can view inventory suppliers"
    ON public.inventory_suppliers FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can manage inventory suppliers" ON public.inventory_suppliers;
CREATE POLICY "Owners and admins can manage inventory suppliers"
    ON public.inventory_suppliers FOR ALL
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Master Items
DROP POLICY IF EXISTS "Tenant members can view inventory items" ON public.inventory_items;
CREATE POLICY "Tenant members can view inventory items"
    ON public.inventory_items FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can manage inventory items" ON public.inventory_items;
CREATE POLICY "Owners and admins can manage inventory items"
    ON public.inventory_items FOR ALL
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Outlet Balances
DROP POLICY IF EXISTS "Tenant members can view outlet inventory balances" ON public.outlet_inventory_balances;
CREATE POLICY "Tenant members can view outlet inventory balances"
    ON public.outlet_inventory_balances FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can manage outlet inventory balances" ON public.outlet_inventory_balances;
CREATE POLICY "Owners and admins can manage outlet inventory balances"
    ON public.outlet_inventory_balances FOR ALL
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Movements (Immutable append-only ledger: SELECT + INSERT only)
DROP POLICY IF EXISTS "Tenant members can view inventory movements" ON public.inventory_movements;
CREATE POLICY "Tenant members can view inventory movements"
    ON public.inventory_movements FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert inventory movements" ON public.inventory_movements;
CREATE POLICY "Owners and admins can insert inventory movements"
    ON public.inventory_movements FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Recipes (BOM)
DROP POLICY IF EXISTS "Tenant members can view menu item recipes" ON public.menu_item_recipes;
CREATE POLICY "Tenant members can view menu item recipes"
    ON public.menu_item_recipes FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can manage menu item recipes" ON public.menu_item_recipes;
CREATE POLICY "Owners and admins can manage menu item recipes"
    ON public.menu_item_recipes FOR ALL
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));
