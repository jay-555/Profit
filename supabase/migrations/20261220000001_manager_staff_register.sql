-- Let seeded managers open the Team page and register frontline PIN staff.
-- staff:register is enforced by the API: waiter, cashier or kitchen staff only, at the manager's own outlets.
-- Run as one transaction. Never activate a previously stored grant or override.
LOCK TABLE public.tenants, public.tenant_roles, public.tenant_permission_overrides
    IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'staff:register' = ANY(permission_keys))
       OR EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'staff:register') THEN
        RAISE EXCEPTION 'Reconcile staff:register grants and overrides before activation';
    END IF;
END;
$guard$;

-- New tenants: extend the seeded manager role as it is inserted.
CREATE FUNCTION hospitality_private.grant_manager_staff_register()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.role_key = 'manager' AND NEW.is_system THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['members:read','staff:register']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_manager_staff_register() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER seed_manager_staff_register BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_manager_staff_register();

-- Existing tenants: append only, so restaurants that edited their manager role keep their other grants.
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['members:read','staff:register']) ORDER BY 1),
    revision = revision + 1
WHERE role_key = 'manager' AND is_system
  AND NOT permission_keys @> ARRAY['members:read','staff:register'];
