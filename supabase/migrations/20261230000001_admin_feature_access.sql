-- Super Admin control of each restaurant admin's features. Run as one transaction, before the app that goes with it.
-- Nobody's access changes until the Super Admin changes it.

-- One row per action the Super Admin has decided for a person in a restaurant. It is kept by person, not by membership,
-- so removing someone and adding them again does not undo it.
CREATE TABLE hospitality_private.admin_access (
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    permission_key text NOT NULL,
    allowed boolean NOT NULL,
    changed_by uuid NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id, permission_key)
);
ALTER TABLE hospitality_private.admin_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.admin_access FROM PUBLIC, anon, authenticated;

-- What the restaurant's own roles and overrides give, as before this update.
ALTER FUNCTION hospitality_private.effective_permissions(uuid) RENAME TO restaurant_permissions;
ALTER FUNCTION hospitality_private.effective_permissions(uuid, uuid) RENAME TO restaurant_permissions;

-- The Super Admin's decisions come last, so nothing in the restaurant can override them, and they cover owners.
-- "Off" follows the person into any role. "On" counts only while they are an owner or admin.
CREATE FUNCTION hospitality_private.with_admin_access(target_member uuid, grants text[])
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH decided AS (
        SELECT a.permission_key, a.allowed, m.role
        FROM public.tenant_members m
        JOIN hospitality_private.admin_access a ON a.tenant_id = m.tenant_id AND a.user_id = m.user_id
        WHERE m.id = target_member
    )
    SELECT ARRAY(
        (SELECT unnest(grants)
         UNION SELECT permission_key FROM decided WHERE allowed AND role IN ('owner', 'admin'))
        EXCEPT SELECT permission_key FROM decided WHERE NOT allowed
    );
$$;

CREATE FUNCTION hospitality_private.effective_permissions(target_member uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT hospitality_private.with_admin_access(target_member, hospitality_private.restaurant_permissions(target_member));
$$;

CREATE FUNCTION hospitality_private.effective_permissions(target_member uuid, target_outlet uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT hospitality_private.with_admin_access(target_member, hospitality_private.restaurant_permissions(target_member, target_outlet));
$$;

REVOKE EXECUTE ON FUNCTION hospitality_private.with_admin_access(uuid, text[]),
    hospitality_private.restaurant_permissions(uuid), hospitality_private.restaurant_permissions(uuid, uuid),
    hospitality_private.effective_permissions(uuid), hospitality_private.effective_permissions(uuid, uuid)
    FROM PUBLIC, anon, authenticated;

-- Inventory and outlets checked only the owner or admin role when written directly, not through the app.
DO $$
DECLARE relation text;
BEGIN
    FOREACH relation IN ARRAY ARRAY[
        'inventory_suppliers', 'inventory_items', 'outlet_inventory_balances', 'inventory_movements', 'menu_item_recipes'
    ] LOOP
        EXECUTE format(
            'CREATE POLICY "Require inventory read" ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'inventory:read');
        EXECUTE format(
            'CREATE POLICY "Require inventory management for insert" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated
             WITH CHECK (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'inventory:manage');
        EXECUTE format(
            'CREATE POLICY "Require inventory management for update" ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))
             WITH CHECK (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'inventory:manage', 'inventory:manage');
        EXECUTE format(
            'CREATE POLICY "Require inventory management for delete" ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated
             USING (hospitality_private.current_user_has_permission(tenant_id, %L))', relation, 'inventory:manage');
    END LOOP;
END;
$$;

-- Admins manage outlets through the menu permission today, and that stays. An owner also needs Setup.
CREATE FUNCTION hospitality_private.current_user_can_change_outlets(target_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT hospitality_private.current_user_has_permission(target_tenant, 'menu:manage')
       AND (NOT public.has_tenant_role(target_tenant, ARRAY['owner'])
            OR hospitality_private.current_user_has_permission(target_tenant, 'tenant:manage'));
$$;
REVOKE EXECUTE ON FUNCTION hospitality_private.current_user_can_change_outlets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION hospitality_private.current_user_can_change_outlets(uuid) TO authenticated;
CREATE POLICY "Require outlet management for insert" ON public.outlets AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (hospitality_private.current_user_can_change_outlets(tenant_id));
CREATE POLICY "Require outlet management for update" ON public.outlets AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (hospitality_private.current_user_can_change_outlets(tenant_id))
    WITH CHECK (hospitality_private.current_user_can_change_outlets(tenant_id));
CREATE POLICY "Require outlet management for delete" ON public.outlets AS RESTRICTIVE FOR DELETE TO authenticated
    USING (hospitality_private.current_user_can_change_outlets(tenant_id));
