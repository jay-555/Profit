-- CRM phase 2: customer list and profile.
-- Requires crm_customer_entry.sql. Additive only. Run as one transaction. Backend-only access stays as it is.

-- Profile details staff can fill in. Visits and spend are read from sessions and bills, not stored here.
ALTER TABLE public.restaurant_customers
    ADD COLUMN email text CHECK (email IS NULL OR (char_length(email) BETWEEN 3 AND 254 AND email ~ '^[^@\s]+@[^@\s]+$')),
    ADD COLUMN birthday date,
    ADD COLUMN anniversary date,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN version bigint NOT NULL DEFAULT 0 CHECK (version >= 0);

-- The Customers page lists newest first and searches by name.
CREATE INDEX idx_restaurant_customers_recent ON public.restaurant_customers (tenant_id, created_at DESC, id);
CREATE INDEX idx_restaurant_customers_name ON public.restaurant_customers (tenant_id, lower(display_name));
-- Visit counts per customer.
CREATE INDEX idx_dining_session_customers_visits ON public.dining_session_customers (tenant_id, customer_id, linked_at DESC);

-- customers:read opens the Customers page; customers:manage edits profiles.
-- Owner, admin and manager get both; viewer can read. Floor roles keep using the ticket only.
-- Append only, so restaurants that edited these roles keep their other grants. Custom roles are untouched.
CREATE FUNCTION hospitality_private.grant_customer_profiles()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.is_system AND NEW.role_key IN ('owner','admin','manager') THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['customers:read','customers:manage']) ORDER BY 1);
    ELSIF NEW.is_system AND NEW.role_key = 'viewer' THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['customers:read']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_customer_profiles() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_customer_profiles BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_customer_profiles();

LOCK TABLE public.tenant_roles IN SHARE ROW EXCLUSIVE MODE;
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['customers:read','customers:manage']) ORDER BY 1),
    revision = revision + 1
WHERE role_key IN ('owner','admin','manager') AND is_system
  AND NOT permission_keys @> ARRAY['customers:read','customers:manage'];
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['customers:read']) ORDER BY 1),
    revision = revision + 1
WHERE role_key = 'viewer' AND is_system
  AND NOT permission_keys @> ARRAY['customers:read'];
