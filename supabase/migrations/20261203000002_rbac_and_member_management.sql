-- Phase 4: Role-Based Access Control (RBAC) & Tenant Member Management

-- 1. Normalize existing role values and enforce valid application roles
UPDATE public.tenant_members
SET role = 'staff'
WHERE role NOT IN ('owner', 'admin', 'staff', 'viewer');

ALTER TABLE public.tenant_members
    ALTER COLUMN role SET DEFAULT 'staff';

ALTER TABLE public.tenant_members
    DROP CONSTRAINT IF EXISTS chk_tenant_members_role;

ALTER TABLE public.tenant_members
    ADD CONSTRAINT chk_tenant_members_role
    CHECK (role IN ('owner', 'admin', 'staff', 'viewer'));

-- 2. Role-aware RLS helper function
CREATE OR REPLACE FUNCTION public.has_tenant_role(p_tenant_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.tenant_members tm
        INNER JOIN public.tenants t ON t.id = tm.tenant_id
        WHERE tm.tenant_id = p_tenant_id
          AND tm.user_id = auth.uid()
          AND tm.is_active = true
          AND t.is_active = true
          AND tm.role = ANY(p_roles)
    );
$$;

-- 3. RLS policies for tenant member management
CREATE POLICY "Owners and admins can add tenant members"
    ON public.tenant_members
    FOR INSERT
    WITH CHECK (
        public.has_tenant_role(tenant_id, ARRAY['owner', 'admin'])
        AND (
            role <> 'owner'
            OR public.has_tenant_role(tenant_id, ARRAY['owner'])
        )
    );

CREATE POLICY "Owners and admins can update tenant members"
    ON public.tenant_members
    FOR UPDATE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']))
    WITH CHECK (
        public.has_tenant_role(tenant_id, ARRAY['owner', 'admin'])
        AND (
            role <> 'owner'
            OR public.has_tenant_role(tenant_id, ARRAY['owner'])
        )
    );

CREATE POLICY "Owners and admins can remove tenant members"
    ON public.tenant_members
    FOR DELETE
    USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));
