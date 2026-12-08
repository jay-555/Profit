CREATE TABLE public.tenant_roles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    role_key text NOT NULL CHECK (role_key ~ '^[a-z][a-z0-9_]{0,39}$'),
    label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
    is_system boolean NOT NULL DEFAULT false,
    permission_keys text[] NOT NULL DEFAULT '{}',
    revision bigint NOT NULL DEFAULT 0,
    UNIQUE (tenant_id, role_key),
    UNIQUE (tenant_id, role_key, id)
);

CREATE TABLE public.tenant_permission_overrides (
    member_id uuid NOT NULL REFERENCES public.tenant_members(id) ON DELETE CASCADE,
    permission_key text NOT NULL,
    allowed boolean NOT NULL,
    expires_at timestamptz,
    reason text,
    PRIMARY KEY (member_id, permission_key)
);

CREATE TABLE public.tenant_role_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_permission_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_role_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_roles, public.tenant_permission_overrides, public.tenant_role_audit
    FROM PUBLIC, anon, authenticated;

ALTER TABLE public.tenant_members ADD COLUMN role_id uuid;
ALTER TABLE public.tenant_members DROP CONSTRAINT IF EXISTS chk_tenant_members_role;
ALTER TABLE public.tenant_members ADD CONSTRAINT fk_tenant_members_role
    FOREIGN KEY (tenant_id, role, role_id) REFERENCES public.tenant_roles (tenant_id, role_key, id)
    DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX idx_tenant_members_role_id ON public.tenant_members (tenant_id, role, role_id);

CREATE SCHEMA IF NOT EXISTS hospitality_private;
REVOKE ALL ON SCHEMA hospitality_private FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.seed_roles(target_tenant uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES
      (target_tenant, 'owner', 'Owner', true, ARRAY[
        'tenant:read', 'tenant:manage', 'members:read', 'members:manage', 'roles:read', 'roles:manage',
        'tables:read', 'tables:manage', 'orders:read', 'orders:create', 'orders:update', 'orders:cancel',
        'kot:read', 'kot:create', 'kot:update_status', 'billing:read',
        'properties:read', 'properties:manage', 'bookings:read', 'bookings:manage',
        'guests:read', 'guests:manage', 'menu:read', 'menu:manage', 'menu:toggle_availability', 'inventory:read', 'inventory:manage', 'reports:read']),
      (target_tenant, 'admin', 'Admin', true, ARRAY[
        'tenant:read', 'members:read', 'members:manage', 'roles:read',
        'properties:read', 'properties:manage', 'bookings:read', 'bookings:manage',
        'guests:read', 'guests:manage', 'menu:read', 'menu:manage', 'menu:toggle_availability', 'inventory:read', 'inventory:manage', 'reports:read']),
      (target_tenant, 'staff', 'Staff', true, ARRAY[
        'tenant:read', 'properties:read', 'bookings:read', 'bookings:manage', 'guests:read', 'guests:manage', 'menu:read', 'inventory:read']),
      (target_tenant, 'viewer', 'Viewer', true, ARRAY[
        'tenant:read', 'properties:read', 'bookings:read', 'guests:read', 'menu:read', 'inventory:read', 'reports:read'])
    ON CONFLICT (tenant_id, role_key) DO NOTHING;
$$;

CREATE FUNCTION hospitality_private.seed_roles_for_new_tenant()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM hospitality_private.seed_roles(NEW.id);
    RETURN NEW;
END;
$$;

CREATE TRIGGER seed_roles_for_new_tenant
    AFTER INSERT ON public.tenants FOR EACH ROW
    EXECUTE FUNCTION hospitality_private.seed_roles_for_new_tenant();

SELECT hospitality_private.seed_roles(id) FROM public.tenants;

CREATE FUNCTION hospitality_private.set_member_role_id()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    SELECT id INTO STRICT NEW.role_id FROM public.tenant_roles
    WHERE tenant_id = NEW.tenant_id AND role_key = NEW.role;
    RETURN NEW;
END;
$$;

CREATE TRIGGER set_member_role_id
    BEFORE INSERT OR UPDATE OF tenant_id, role, role_id ON public.tenant_members FOR EACH ROW
    EXECUTE FUNCTION hospitality_private.set_member_role_id();

UPDATE public.tenant_members SET role_id = r.id
FROM public.tenant_roles r WHERE r.tenant_id = tenant_members.tenant_id AND r.role_key = tenant_members.role;
ALTER TABLE public.tenant_members ALTER COLUMN role_id SET NOT NULL;

CREATE FUNCTION hospitality_private.effective_permissions(target_member uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH member_role AS (
        SELECT m.id, m.role, r.permission_keys
        FROM public.tenant_members m
        JOIN public.tenant_roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
        WHERE m.id = target_member
    ), active_overrides AS (
        SELECT o.permission_key, o.allowed
        FROM public.tenant_permission_overrides o
        JOIN member_role m ON m.id = o.member_id AND m.role <> 'owner'
        WHERE o.expires_at IS NULL OR o.expires_at > statement_timestamp()
    ), grants(permission_key) AS (
        SELECT unnest(permission_keys) FROM member_role
        UNION SELECT permission_key FROM active_overrides WHERE allowed
        EXCEPT SELECT permission_key FROM active_overrides WHERE NOT allowed
    ), implications(manage, read) AS (
        VALUES ('menu:manage', 'menu:read'), ('tables:manage', 'tables:read')
    )
    SELECT ARRAY(
        SELECT * FROM grants
        UNION SELECT i.read FROM implications i JOIN grants g ON g.permission_key = i.manage
        EXCEPT SELECT permission_key FROM active_overrides WHERE NOT allowed
    );
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA hospitality_private FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Owners and admins can add tenant members" ON public.tenant_members;
DROP POLICY IF EXISTS "Owners and admins can update tenant members" ON public.tenant_members;
DROP POLICY IF EXISTS "Owners and admins can remove tenant members" ON public.tenant_members;
DROP POLICY IF EXISTS "Platform admins can manage all tenant members" ON public.tenant_members;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.tenant_members FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.current_user_has_permission(target_tenant uuid, required text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.tenant_members m
        JOIN public.tenants t ON t.id = m.tenant_id
        WHERE m.tenant_id = target_tenant AND m.user_id = auth.uid()
          AND m.is_active AND t.is_active
          AND required = ANY(hospitality_private.effective_permissions(m.id))
    );
$$;
REVOKE EXECUTE ON FUNCTION hospitality_private.current_user_has_permission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION hospitality_private.current_user_has_permission(uuid, text) TO authenticated;

DROP POLICY IF EXISTS "Users can view memberships in their tenants" ON public.tenant_members;
CREATE POLICY "Read memberships" ON public.tenant_members FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR hospitality_private.current_user_has_permission(tenant_id, 'members:read'));

-- The existing menu policies require an active tenant or a seeded role. These
-- restrictive policies also honor explicit access revocation.
DO $$
DECLARE relation text;
BEGIN
    FOREACH relation IN ARRAY ARRAY[
        'kitchen_stations', 'menu_categories', 'menu_items', 'menu_item_variants', 'modifier_groups',
        'modifier_options', 'outlet_menu_items', 'menu_availability_logs'
    ] LOOP
        EXECUTE format(
            'CREATE POLICY "Require menu read" ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'menu:read');
        EXECUTE format(
            'CREATE POLICY "Require menu management for insert" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated
             WITH CHECK (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'menu:manage');
        EXECUTE format(
            'CREATE POLICY "Require menu management for update" ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))
             WITH CHECK (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'menu:manage', 'menu:manage');
        EXECUTE format(
            'CREATE POLICY "Require menu management for delete" ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'menu:manage');
    END LOOP;
END;
$$;

-- Scoped assignments are required before a non-owner can use a live operation.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_members_id_tenant ON public.tenant_members (id, tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rbac_outlets_id_tenant ON public.outlets (id, tenant_id);
CREATE TABLE IF NOT EXISTS public.staff_outlet_assignments (
    tenant_id uuid NOT NULL,
    member_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (member_id, outlet_id),
    CONSTRAINT fk_assignment_member FOREIGN KEY (member_id, tenant_id)
        REFERENCES public.tenant_members(id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_assignment_outlet FOREIGN KEY (outlet_id, tenant_id)
        REFERENCES public.outlets(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_outlet ON public.staff_outlet_assignments(outlet_id, tenant_id);
ALTER TABLE public.staff_outlet_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_outlet_assignments FROM PUBLIC, anon, authenticated;
-- No client policies or grants: access through authorized backend only.
