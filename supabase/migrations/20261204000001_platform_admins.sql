-- Phase 7: Platform Super-Admin & Restaurant Onboarding

-- 1. Platform Admins table
CREATE TABLE IF NOT EXISTS public.platform_admins (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Helper function for RLS
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.platform_admins
        WHERE user_id = auth.uid()
    );
$$;

-- 3. RLS on platform_admins
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can check their own platform admin status" ON public.platform_admins;
CREATE POLICY "Users can check their own platform admin status"
    ON public.platform_admins
    FOR SELECT
    USING (user_id = auth.uid());

-- 4. Allow platform admins to view and manage all tenants & memberships
DROP POLICY IF EXISTS "Platform admins can view all tenants" ON public.tenants;
CREATE POLICY "Platform admins can view all tenants"
    ON public.tenants
    FOR SELECT
    USING (public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admins can create tenants" ON public.tenants;
CREATE POLICY "Platform admins can create tenants"
    ON public.tenants
    FOR INSERT
    WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admins can update tenants" ON public.tenants;
CREATE POLICY "Platform admins can update tenants"
    ON public.tenants
    FOR UPDATE
    USING (public.is_platform_admin())
    WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admins can manage all tenant members" ON public.tenant_members;
CREATE POLICY "Platform admins can manage all tenant members"
    ON public.tenant_members
    FOR ALL
    USING (public.is_platform_admin())
    WITH CHECK (public.is_platform_admin());
