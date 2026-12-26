-- Menu Management V1: Outlets, Kitchen Stations, Categories, Items, Variants, Modifiers, Outlet Overrides & 86 Audit Logs
-- Enforces multi-tenant isolation via tenant_id and PostgreSQL Row-Level Security (RLS).
-- Read access: active tenant members (public.is_tenant_member).
-- Write access: owners and admins only (public.has_tenant_role(..., ARRAY['owner', 'admin'])).

-- ============================================================================
-- 1. Outlets
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.outlets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name text NOT NULL,
    code text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_outlets_name_not_blank CHECK (btrim(name) <> '')
);

-- 20261205000002_outlets.sql on dev may have already created public.outlets without code.
ALTER TABLE public.outlets
    ADD COLUMN IF NOT EXISTS code text;

CREATE INDEX IF NOT EXISTS idx_outlets_tenant_id
    ON public.outlets(tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_outlets_tenant_code
    ON public.outlets(tenant_id, lower(code))
    WHERE code IS NOT NULL AND btrim(code) <> '';

-- ============================================================================
-- 2. Kitchen Stations
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.kitchen_stations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
    name text NOT NULL,
    sort_order integer NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_kitchen_stations_name_not_blank CHECK (btrim(name) <> '')
);

CREATE INDEX IF NOT EXISTS idx_kitchen_stations_tenant_outlet
    ON public.kitchen_stations(tenant_id, outlet_id, sort_order);

CREATE UNIQUE INDEX IF NOT EXISTS uq_kitchen_stations_tenant_outlet_name
    ON public.kitchen_stations(tenant_id, COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- ============================================================================
-- 3. Menu Categories (tenant-customizable)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    sort_order integer NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_menu_categories_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_menu_categories_slug_not_blank CHECK (btrim(slug) <> '')
);

CREATE INDEX IF NOT EXISTS idx_menu_categories_tenant_sort
    ON public.menu_categories(tenant_id, sort_order)
    WHERE archived_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_categories_tenant_slug
    ON public.menu_categories(tenant_id, lower(slug));

-- ============================================================================
-- 4. Menu Items (image_url nullable / TBD; no daypart scheduling)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    category_id uuid NOT NULL REFERENCES public.menu_categories(id) ON DELETE RESTRICT,
    station_id uuid REFERENCES public.kitchen_stations(id) ON DELETE SET NULL,
    name text NOT NULL,
    short_code text,
    description text,
    image_url text,
    dietary_type text NOT NULL DEFAULT 'veg',
    is_bestseller boolean NOT NULL DEFAULT false,
    is_available boolean NOT NULL DEFAULT true,
    base_price numeric(10, 2) NOT NULL,
    cost_price numeric(10, 2) NOT NULL DEFAULT 0,
    prep_time_minutes integer NOT NULL DEFAULT 15,
    tax_category text NOT NULL DEFAULT 'food',
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_menu_items_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_menu_items_dietary_type CHECK (dietary_type IN ('veg', 'non_veg', 'egg', 'vegan')),
    CONSTRAINT chk_menu_items_base_price_non_negative CHECK (base_price >= 0),
    CONSTRAINT chk_menu_items_cost_price_non_negative CHECK (cost_price >= 0),
    CONSTRAINT chk_menu_items_prep_time_positive CHECK (prep_time_minutes > 0),
    CONSTRAINT chk_menu_items_tax_category_not_blank CHECK (btrim(tax_category) <> '')
);

CREATE INDEX IF NOT EXISTS idx_menu_items_tenant_category
    ON public.menu_items(tenant_id, category_id)
    WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_menu_items_tenant_station
    ON public.menu_items(tenant_id, station_id)
    WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_menu_items_tenant_availability
    ON public.menu_items(tenant_id, is_available)
    WHERE archived_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_items_tenant_short_code
    ON public.menu_items(tenant_id, lower(short_code))
    WHERE short_code IS NOT NULL AND btrim(short_code) <> '' AND archived_at IS NULL;

-- ============================================================================
-- 5. Menu Item Variants
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_item_variants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    name text NOT NULL,
    price numeric(10, 2) NOT NULL,
    cost_price numeric(10, 2) NOT NULL DEFAULT 0,
    sku text,
    sort_order integer NOT NULL DEFAULT 0,
    is_available boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_menu_item_variants_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_menu_item_variants_price_non_negative CHECK (price >= 0),
    CONSTRAINT chk_menu_item_variants_cost_price_non_negative CHECK (cost_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_menu_item_variants_item_sort
    ON public.menu_item_variants(tenant_id, menu_item_id, sort_order);

CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_item_variants_item_name
    ON public.menu_item_variants(menu_item_id, lower(name));

-- ============================================================================
-- 6. Per-Item Modifiers (Groups & Options)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.modifier_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    name text NOT NULL,
    min_selections integer NOT NULL DEFAULT 0,
    max_selections integer NOT NULL DEFAULT 1,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_modifier_groups_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_modifier_groups_min_non_negative CHECK (min_selections >= 0),
    CONSTRAINT chk_modifier_groups_max_valid CHECK (max_selections >= min_selections AND max_selections >= 1)
);

CREATE INDEX IF NOT EXISTS idx_modifier_groups_item_sort
    ON public.modifier_groups(tenant_id, menu_item_id, sort_order);

CREATE TABLE IF NOT EXISTS public.modifier_options (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    modifier_group_id uuid NOT NULL REFERENCES public.modifier_groups(id) ON DELETE CASCADE,
    name text NOT NULL,
    price numeric(10, 2) NOT NULL DEFAULT 0,
    dietary_type text NOT NULL DEFAULT 'veg',
    is_available boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_modifier_options_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT chk_modifier_options_price_non_negative CHECK (price >= 0),
    CONSTRAINT chk_modifier_options_dietary_type CHECK (dietary_type IN ('veg', 'non_veg', 'egg', 'vegan'))
);

CREATE INDEX IF NOT EXISTS idx_modifier_options_group_sort
    ON public.modifier_options(tenant_id, modifier_group_id, sort_order);

-- ============================================================================
-- 7. Per-Outlet Menu Item Overrides (Enable / 86 / Price Override)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.outlet_menu_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    is_enabled boolean NOT NULL DEFAULT true,
    is_available boolean NOT NULL DEFAULT true,
    price_override numeric(10, 2),
    updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_outlet_menu_items_price_override_non_negative CHECK (price_override IS NULL OR price_override >= 0),
    CONSTRAINT uq_outlet_menu_items_tenant_outlet_item UNIQUE (tenant_id, outlet_id, menu_item_id)
);

CREATE INDEX IF NOT EXISTS idx_outlet_menu_items_tenant_outlet
    ON public.outlet_menu_items(tenant_id, outlet_id);

CREATE INDEX IF NOT EXISTS idx_outlet_menu_items_tenant_item
    ON public.outlet_menu_items(tenant_id, menu_item_id);

-- ============================================================================
-- 8. Menu Availability (86) Audit Logs
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.menu_availability_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
    menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
    variant_id uuid REFERENCES public.menu_item_variants(id) ON DELETE SET NULL,
    previous_available boolean NOT NULL,
    new_available boolean NOT NULL,
    reason text,
    changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_availability_logs_tenant_item_time
    ON public.menu_availability_logs(tenant_id, menu_item_id, changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_menu_availability_logs_tenant_outlet_time
    ON public.menu_availability_logs(tenant_id, outlet_id, changed_at DESC);

-- ============================================================================
-- 9. Row-Level Security (RLS)
--    SELECT: any active tenant member (is_tenant_member)
--    INSERT / UPDATE / DELETE: owners and admins only (has_tenant_role)
-- ============================================================================
ALTER TABLE public.outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kitchen_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_item_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modifier_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modifier_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outlet_menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_availability_logs ENABLE ROW LEVEL SECURITY;

-- Outlets
DROP POLICY IF EXISTS "Members can view outlets" ON public.outlets;
DROP POLICY IF EXISTS "Tenant members can view outlets" ON public.outlets;
CREATE POLICY "Tenant members can view outlets"
    ON public.outlets FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert outlets" ON public.outlets;
CREATE POLICY "Owners and admins can insert outlets"
    ON public.outlets FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update outlets" ON public.outlets;
CREATE POLICY "Owners and admins can update outlets"
    ON public.outlets FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete outlets" ON public.outlets;
CREATE POLICY "Owners and admins can delete outlets"
    ON public.outlets FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Kitchen Stations
DROP POLICY IF EXISTS "Tenant members can view kitchen stations" ON public.kitchen_stations;
CREATE POLICY "Tenant members can view kitchen stations"
    ON public.kitchen_stations FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert kitchen stations" ON public.kitchen_stations;
CREATE POLICY "Owners and admins can insert kitchen stations"
    ON public.kitchen_stations FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update kitchen stations" ON public.kitchen_stations;
CREATE POLICY "Owners and admins can update kitchen stations"
    ON public.kitchen_stations FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete kitchen stations" ON public.kitchen_stations;
CREATE POLICY "Owners and admins can delete kitchen stations"
    ON public.kitchen_stations FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Menu Categories
DROP POLICY IF EXISTS "Tenant members can view menu categories" ON public.menu_categories;
CREATE POLICY "Tenant members can view menu categories"
    ON public.menu_categories FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert menu categories" ON public.menu_categories;
CREATE POLICY "Owners and admins can insert menu categories"
    ON public.menu_categories FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update menu categories" ON public.menu_categories;
CREATE POLICY "Owners and admins can update menu categories"
    ON public.menu_categories FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete menu categories" ON public.menu_categories;
CREATE POLICY "Owners and admins can delete menu categories"
    ON public.menu_categories FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Menu Items
DROP POLICY IF EXISTS "Tenant members can view menu items" ON public.menu_items;
CREATE POLICY "Tenant members can view menu items"
    ON public.menu_items FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert menu items" ON public.menu_items;
CREATE POLICY "Owners and admins can insert menu items"
    ON public.menu_items FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update menu items" ON public.menu_items;
CREATE POLICY "Owners and admins can update menu items"
    ON public.menu_items FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete menu items" ON public.menu_items;
CREATE POLICY "Owners and admins can delete menu items"
    ON public.menu_items FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Menu Item Variants
DROP POLICY IF EXISTS "Tenant members can view menu item variants" ON public.menu_item_variants;
CREATE POLICY "Tenant members can view menu item variants"
    ON public.menu_item_variants FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert menu item variants" ON public.menu_item_variants;
CREATE POLICY "Owners and admins can insert menu item variants"
    ON public.menu_item_variants FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update menu item variants" ON public.menu_item_variants;
CREATE POLICY "Owners and admins can update menu item variants"
    ON public.menu_item_variants FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete menu item variants" ON public.menu_item_variants;
CREATE POLICY "Owners and admins can delete menu item variants"
    ON public.menu_item_variants FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Modifier Groups
DROP POLICY IF EXISTS "Tenant members can view modifier groups" ON public.modifier_groups;
CREATE POLICY "Tenant members can view modifier groups"
    ON public.modifier_groups FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert modifier groups" ON public.modifier_groups;
CREATE POLICY "Owners and admins can insert modifier groups"
    ON public.modifier_groups FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update modifier groups" ON public.modifier_groups;
CREATE POLICY "Owners and admins can update modifier groups"
    ON public.modifier_groups FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete modifier groups" ON public.modifier_groups;
CREATE POLICY "Owners and admins can delete modifier groups"
    ON public.modifier_groups FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Modifier Options
DROP POLICY IF EXISTS "Tenant members can view modifier options" ON public.modifier_options;
CREATE POLICY "Tenant members can view modifier options"
    ON public.modifier_options FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert modifier options" ON public.modifier_options;
CREATE POLICY "Owners and admins can insert modifier options"
    ON public.modifier_options FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update modifier options" ON public.modifier_options;
CREATE POLICY "Owners and admins can update modifier options"
    ON public.modifier_options FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete modifier options" ON public.modifier_options;
CREATE POLICY "Owners and admins can delete modifier options"
    ON public.modifier_options FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Outlet Menu Items
DROP POLICY IF EXISTS "Tenant members can view outlet menu items" ON public.outlet_menu_items;
CREATE POLICY "Tenant members can view outlet menu items"
    ON public.outlet_menu_items FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert outlet menu items" ON public.outlet_menu_items;
CREATE POLICY "Owners and admins can insert outlet menu items"
    ON public.outlet_menu_items FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update outlet menu items" ON public.outlet_menu_items;
CREATE POLICY "Owners and admins can update outlet menu items"
    ON public.outlet_menu_items FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete outlet menu items" ON public.outlet_menu_items;
CREATE POLICY "Owners and admins can delete outlet menu items"
    ON public.outlet_menu_items FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Menu Availability Logs
DROP POLICY IF EXISTS "Tenant members can view menu availability logs" ON public.menu_availability_logs;
CREATE POLICY "Tenant members can view menu availability logs"
    ON public.menu_availability_logs FOR SELECT
    USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "Owners and admins can insert menu availability logs" ON public.menu_availability_logs;
CREATE POLICY "Owners and admins can insert menu availability logs"
    ON public.menu_availability_logs FOR INSERT
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can update menu availability logs" ON public.menu_availability_logs;
CREATE POLICY "Owners and admins can update menu availability logs"
    ON public.menu_availability_logs FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "Owners and admins can delete menu availability logs" ON public.menu_availability_logs;
CREATE POLICY "Owners and admins can delete menu availability logs"
    ON public.menu_availability_logs FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));
