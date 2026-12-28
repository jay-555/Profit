-- Let seeded managers make bills, take payments and close bills, the same as the seeded cashier.
-- Run as one transaction. Safe to run twice: a manager role that already has these grants is not touched.

-- New tenants: extend the seeded manager role as it is inserted.
CREATE OR REPLACE FUNCTION hospitality_private.grant_manager_settlement()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.role_key = 'manager' AND NEW.is_system THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys
                || ARRAY['billing:read','billing:checkout','payments:collect','billing:settle']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_manager_settlement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS seed_manager_settlement ON public.tenant_roles;
CREATE TRIGGER seed_manager_settlement BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_manager_settlement();

-- Existing tenants: append only, so restaurants that edited their manager role keep their other grants.
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys
            || ARRAY['billing:read','billing:checkout','payments:collect','billing:settle']) ORDER BY 1),
    revision = revision + 1
WHERE role_key = 'manager' AND is_system
  AND NOT permission_keys @> ARRAY['billing:read','billing:checkout','payments:collect','billing:settle'];
