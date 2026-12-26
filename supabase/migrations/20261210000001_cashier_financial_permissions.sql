-- Activate financial permissions only after explicit review of dormant grants.
-- Never silently activate previously stored reserved permissions.
LOCK TABLE public.tenant_roles, public.tenant_permission_overrides IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE permission_keys && ARRAY['billing:checkout','payments:collect'])
       OR EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key IN ('billing:checkout','payments:collect')) THEN
        RAISE EXCEPTION 'Dormant financial grants require explicit reconciliation before activation';
    END IF;
END;
$guard$;
UPDATE public.tenant_roles
SET permission_keys=permission_keys || ARRAY['billing:checkout','payments:collect'], revision=revision+1
WHERE role_key='owner' AND is_system;

-- Preserve the existing seed function and trigger; add an AFTER INSERT trigger
-- for owner role rows, including those seeded for future tenants.
CREATE FUNCTION hospitality_private.add_owner_financial_permissions()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $owner$
BEGIN
    IF NEW.role_key='owner' AND NEW.is_system THEN
        UPDATE public.tenant_roles
        SET permission_keys=ARRAY(SELECT DISTINCT p FROM unnest(NEW.permission_keys || ARRAY['billing:checkout','payments:collect']) AS u(p) ORDER BY p)
        WHERE id=NEW.id;
    END IF;
    RETURN NEW;
END;
$owner$;
REVOKE EXECUTE ON FUNCTION hospitality_private.add_owner_financial_permissions() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER add_owner_financial_permissions AFTER INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.add_owner_financial_permissions();
