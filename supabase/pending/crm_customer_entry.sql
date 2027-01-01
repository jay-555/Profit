-- CRM phase 1: customer on the ticket and on the bill.
-- Requires dining_customers.sql (Phase 9 stage), billing, session billing and takeaway stages.
-- Additive only. Run as one transaction. Backend-only access: RLS on, no client grants.

-- Who linked, changed or removed the customer of a table or takeaway session.
CREATE TABLE public.dining_session_customer_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    session_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('linked','changed','removed')),
    actor uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    -- The log follows its session and customer, so clean-up scripts that delete test sessions keep working.
    FOREIGN KEY (session_id, outlet_id, tenant_id)
        REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE CASCADE,
    FOREIGN KEY (customer_id, tenant_id)
        REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX idx_session_customer_events_session
    ON public.dining_session_customer_events (tenant_id, session_id, at);
ALTER TABLE public.dining_session_customer_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dining_session_customer_events FROM PUBLIC, anon, authenticated;

-- Links and changes are logged by the database, so every path (open table, takeaway, ticket) is covered.
-- Removals are logged by the API in the same transaction, because a deleted row carries no actor.
CREATE FUNCTION hospitality_private.log_session_customer_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $log$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
        INSERT INTO public.dining_session_customer_events(tenant_id, outlet_id, session_id, customer_id, action, actor)
        VALUES (NEW.tenant_id, NEW.outlet_id, NEW.session_id, NEW.customer_id,
                CASE WHEN TG_OP = 'INSERT' THEN 'linked' ELSE 'changed' END, NEW.linked_by);
    END IF;
    RETURN NULL;
END;
$log$;
REVOKE EXECUTE ON FUNCTION hospitality_private.log_session_customer_link() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER log_session_customer_link
AFTER INSERT OR UPDATE OF customer_id ON public.dining_session_customers
FOR EACH ROW EXECUTE FUNCTION hospitality_private.log_session_customer_link();

-- A copy of the customer on the bill, taken when the bill is issued. Receipts and history read this copy.
ALTER TABLE public.restaurant_bills
    ADD COLUMN customer_id uuid,
    ADD COLUMN customer_name text CHECK (char_length(customer_name) BETWEEN 1 AND 120),
    ADD COLUMN customer_phone text CHECK (customer_phone ~ '^\+[1-9][0-9]{7,14}$'),
    ADD CONSTRAINT restaurant_bills_customer_fk FOREIGN KEY (customer_id, tenant_id)
        REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE RESTRICT,
    ADD CONSTRAINT restaurant_bills_customer_copy CHECK (customer_id IS NOT NULL OR (customer_name IS NULL AND customer_phone IS NULL));
CREATE INDEX idx_restaurant_bills_customer
    ON public.restaurant_bills (tenant_id, customer_id, issued_at DESC) WHERE customer_id IS NOT NULL;

-- Fills the copy for every way a bill is issued (one bill per table, or one per KOT on older tables).
CREATE FUNCTION hospitality_private.copy_bill_customer()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $copy$
DECLARE
    visit uuid := NEW.session_id;
BEGIN
    IF visit IS NULL AND NEW.order_id IS NOT NULL THEN
        SELECT o.session_id INTO visit FROM public.restaurant_orders o
        WHERE o.id = NEW.order_id AND o.tenant_id = NEW.tenant_id AND o.outlet_id = NEW.outlet_id;
    END IF;
    SELECT rc.id, rc.display_name, rc.phone INTO NEW.customer_id, NEW.customer_name, NEW.customer_phone
    FROM public.dining_session_customers sc
    JOIN public.restaurant_customers rc ON rc.id = sc.customer_id AND rc.tenant_id = sc.tenant_id
    WHERE sc.session_id = visit AND sc.tenant_id = NEW.tenant_id AND sc.outlet_id = NEW.outlet_id;
    RETURN NEW;
END;
$copy$;
REVOKE EXECUTE ON FUNCTION hospitality_private.copy_bill_customer() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER copy_bill_customer
BEFORE INSERT ON public.restaurant_bills
FOR EACH ROW EXECUTE FUNCTION hospitality_private.copy_bill_customer();

-- Per outlet: off hides the Customer button, optional shows it, required_before_bill blocks the bill without one.
-- It never blocks sending a KOT.
ALTER TABLE public.outlets
    ADD COLUMN customer_capture text NOT NULL DEFAULT 'optional'
        CHECK (customer_capture IN ('off','optional','required_before_bill'));

-- Let the seeded restaurant roles find and add customers from the ticket.
-- Append only, so restaurants that edited these roles keep their other grants. Custom roles are untouched.
CREATE FUNCTION hospitality_private.grant_floor_customer_entry()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.role_key IN ('manager','cashier','waiter') AND NEW.is_system THEN
        NEW.permission_keys := ARRAY(
            SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['guests:read','guests:manage']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_floor_customer_entry() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_floor_customer_entry BEFORE INSERT ON public.tenant_roles
FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_floor_customer_entry();

LOCK TABLE public.tenant_roles IN SHARE ROW EXCLUSIVE MODE;
UPDATE public.tenant_roles
SET permission_keys = ARRAY(
        SELECT DISTINCT unnest(permission_keys || ARRAY['guests:read','guests:manage']) ORDER BY 1),
    revision = revision + 1
WHERE role_key IN ('manager','cashier','waiter') AND is_system
  AND NOT permission_keys @> ARRAY['guests:read','guests:manage'];
