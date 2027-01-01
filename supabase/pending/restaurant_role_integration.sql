-- Candidate only. Do not apply until backend-only membership writes and grants are verified.
-- Run in a transaction through the verified migration workflow.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.tenant_members FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Owners and admins can add tenant members" ON public.tenant_members;
DROP POLICY IF EXISTS "Owners and admins can update tenant members" ON public.tenant_members;
DROP POLICY IF EXISTS "Owners and admins can remove tenant members" ON public.tenant_members;
ALTER TABLE public.tenant_members DROP CONSTRAINT chk_tenant_members_role;
ALTER TABLE public.tenant_members ADD CONSTRAINT chk_tenant_members_role
CHECK (role IN ('owner','admin','staff','viewer','manager','cashier','waiter','kitchen_staff','accountant'));
-- Existing roles and default unchanged. Application still rejects reserved roles.
