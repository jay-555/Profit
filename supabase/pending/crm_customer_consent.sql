-- CRM phase 4: marketing consent, customer export and erasure.
-- Requires crm_customer_tags.sql. Additive only. Run as one transaction. Backend-only access, like the other CRM tables.

-- Marketing consent: whether the customer agreed to offers, and when, where and by whom it last changed.
ALTER TABLE public.restaurant_customers
    ADD COLUMN marketing_consent boolean NOT NULL DEFAULT false,
    ADD COLUMN consent_at timestamptz,
    ADD COLUMN consent_source text CHECK (consent_source IN ('ticket','profile')),
    ADD COLUMN consent_by uuid,
    ADD COLUMN erased_at timestamptz;
ALTER TABLE public.restaurant_customers
    ADD CONSTRAINT restaurant_customers_consent_record
        CHECK ((consent_at IS NULL) = (consent_source IS NULL) AND (consent_at IS NULL) = (consent_by IS NULL)
               AND (NOT marketing_consent OR consent_at IS NOT NULL));

-- Erased customers keep their row, because bills and visits point at it, but lose every personal field.
ALTER TABLE public.restaurant_customers ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.restaurant_customers
    ADD CONSTRAINT restaurant_customers_phone_or_erased CHECK (phone IS NOT NULL OR erased_at IS NOT NULL),
    ADD CONSTRAINT restaurant_customers_erased_blank CHECK (erased_at IS NULL OR (
        phone IS NULL AND display_name IS NULL AND email IS NULL AND birthday IS NULL AND anniversary IS NULL
        AND notes IS NULL AND allergy_note IS NULL AND NOT marketing_consent));

-- Bills keep a one-way hash of an erased customer's phone instead of the number, so a later request can still be
-- matched to the bills without storing the number. The name and phone copies on those bills are cleared.
ALTER TABLE public.restaurant_bills
    ADD COLUMN customer_phone_hash text CHECK (customer_phone_hash ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT restaurant_bills_customer_erased CHECK (customer_phone_hash IS NULL OR customer_phone IS NULL);

-- Who exported or erased customer data, and every consent change. The phone is never written here.
CREATE TABLE public.customer_data_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    customer_id uuid,
    action text NOT NULL CHECK (action IN ('exported','erased','consent_given','consent_withdrawn')),
    actor uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    detail jsonb NOT NULL DEFAULT '{}'::jsonb,
    FOREIGN KEY (customer_id, tenant_id) REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE RESTRICT,
    CHECK ((action = 'exported') = (customer_id IS NULL))
);
CREATE INDEX idx_customer_data_events_tenant ON public.customer_data_events (tenant_id, at DESC);
CREATE INDEX idx_customer_data_events_customer ON public.customer_data_events (tenant_id, customer_id, at DESC) WHERE customer_id IS NOT NULL;
ALTER TABLE public.customer_data_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_data_events FROM PUBLIC, anon, authenticated;

-- The log is append-only.
CREATE FUNCTION hospitality_private.protect_customer_data_events()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $protect$
BEGIN
    RAISE EXCEPTION 'Customer data events are append-only' USING ERRCODE = '23514';
END;
$protect$;
REVOKE EXECUTE ON FUNCTION hospitality_private.protect_customer_data_events() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER append_only_customer_data_events BEFORE UPDATE OR DELETE ON public.customer_data_events
FOR EACH ROW EXECUTE FUNCTION hospitality_private.protect_customer_data_events();

-- customers:export downloads the customer list; customers:erase erases a customer. Owner only by default; an owner can
-- give them to another role on the Team page. Append only, so edited owner roles keep their other grants.
CREATE FUNCTION hospitality_private.grant_customer_data_rights()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.is_system AND NEW.role_key = 'owner' THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['customers:export','customers:erase']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_customer_data_rights() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_customer_data_rights BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_customer_data_rights();

LOCK TABLE public.tenant_roles IN SHARE ROW EXCLUSIVE MODE;
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['customers:export','customers:erase']) ORDER BY 1),
    revision = revision + 1
WHERE role_key = 'owner' AND is_system
  AND NOT permission_keys @> ARRAY['customers:export','customers:erase'];

-- Copy these into the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_customer_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_customer_audit();
    END IF;
END;
$audit$;
