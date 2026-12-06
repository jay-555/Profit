-- Inventory Management V1: Suppliers, Master Ingredients, Outlet Pantry Balances, Immutable Stock Ledger, and Dish Recipes (BOM).
-- Multi-tenant isolation via tenant_id + outlet_id scoping and PostgreSQL Row-Level Security (RLS).
-- Read access: active tenant members (public.is_tenant_member).
-- Write access: owners and admins only (public.has_tenant_role(..., ARRAY['owner', 'admin'])).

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
    CONSTRAINT chk_inventory_suppliers_name_not_blank CHECK (btrim(name) <> '')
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
    default_supplier_id uuid REFERENCES public.inventory_suppliers(id) ON DELETE SET NULL,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_inventory_items_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_inventory_items_store_not_blank CHECK (btrim(store_category) <> ''),
    CONSTRAINT chk_inventory_items_unit CHECK (base_unit IN ('kg', 'g', 'l', 'ml', 'pcs'))
);

CREATE INDEX IF NOT EXISTS idx_inventory_items_tenant_store
    ON public.inventory_items(tenant_id, store_category, name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_items_tenant_sku
    ON public.inventory_items(tenant_id, lower(sku))
    WHERE sku IS NOT NULL AND btrim(sku) <> '';

-- ============================================================================
-- 3. Per-Outlet Inventory Balances
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.outlet_inventory_balances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    quantity_on_hand numeric(12, 3) NOT NULL DEFAULT 0,
    par_level numeric(12, 3) NOT NULL DEFAULT 0,
    reorder_point numeric(12, 3) NOT NULL DEFAULT 0,
    avg_unit_cost numeric(12, 2) NOT NULL DEFAULT 0,
    last_restocked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_outlet_inventory_balance UNIQUE (outlet_id, inventory_item_id),
    CONSTRAINT chk_outlet_inventory_qty_non_negative CHECK (quantity_on_hand >= 0),
    CONSTRAINT chk_outlet_inventory_par_non_negative CHECK (par_level >= 0),
    CONSTRAINT chk_outlet_inventory_reorder_non_negative CHECK (reorder_point >= 0),
    CONSTRAINT chk_outlet_inventory_cost_non_negative CHECK (avg_unit_cost >= 0)
);

CREATE INDEX IF NOT EXISTS idx_outlet_inventory_balances_scope
    ON public.outlet_inventory_balances(tenant_id, outlet_id, inventory_item_id);

-- ============================================================================
-- 4. Immutable Inventory Movements Ledger
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.inventory_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    movement_type text NOT NULL,
    quantity_delta numeric(12, 3) NOT NULL,
    balance_after numeric(12, 3) NOT NULL,
    unit_cost numeric(12, 2) NOT NULL DEFAULT 0,
    reference_type text,
    reference_id uuid,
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
    CONSTRAINT chk_inventory_movements_cost_non_negative CHECK (unit_cost >= 0)
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_outlet_item_time
    ON public.inventory_movements(tenant_id, outlet_id, inventory_item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_outlet_time
    ON public.inventory_movements(tenant_id, outlet_id, created_at DESC);

-- ============================================================================
-- 5. Menu Item Recipes (BOM - Bill of Materials)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_item_recipes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    variant_id uuid REFERENCES public.menu_item_variants(id) ON DELETE CASCADE,
    inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    quantity_required numeric(12, 3) NOT NULL,
    unit text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_menu_item_recipes_qty_positive CHECK (quantity_required > 0),
    CONSTRAINT chk_menu_item_recipes_unit CHECK (unit IN ('kg', 'g', 'l', 'ml', 'pcs'))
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
