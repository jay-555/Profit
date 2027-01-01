-- Run as one transaction. Never activate a previously stored grant or override.
LOCK TABLE public.tenants, public.tenant_roles, public.tenant_permission_overrides
    IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'billing:settle' = ANY(permission_keys))
       OR EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'billing:settle') THEN
        RAISE EXCEPTION 'Reconcile billing:settle grants and overrides before activation';
    END IF;
END;
$guard$;

-- Only extend system cashiers that already have the full collection workflow.
CREATE FUNCTION hospitality_private.grant_cashier_settlement()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.role_key = 'cashier' AND NEW.is_system
       AND NEW.permission_keys @> ARRAY['billing:read','billing:checkout','payments:collect']
       AND NOT ('billing:settle' = ANY(NEW.permission_keys)) THEN
        NEW.permission_keys := array_append(NEW.permission_keys, 'billing:settle');
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_cashier_settlement() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER seed_cashier_settlement BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_cashier_settlement();

UPDATE public.tenant_roles
SET permission_keys = array_append(permission_keys, 'billing:settle'), revision = revision + 1
WHERE role_key = 'cashier' AND is_system
  AND permission_keys @> ARRAY['billing:read','billing:checkout','payments:collect'];
