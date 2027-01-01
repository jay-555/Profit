-- P4-03: a business customer's GSTIN, name and address, saved once and printed on their bills.
-- Requires delivery_orders.sql and crm_customer_consent.sql. Additive only. Run as one transaction.

-- A tax invoice to a business needs all three, so they are saved and cleared together.
ALTER TABLE public.restaurant_customers
    ADD COLUMN gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
    ADD COLUMN business_name text CHECK (char_length(btrim(business_name)) BETWEEN 1 AND 200),
    ADD COLUMN business_address text CHECK (char_length(btrim(business_address)) BETWEEN 5 AND 300),
    ADD CONSTRAINT restaurant_customers_business_complete
        CHECK (num_nulls(gstin, business_name, business_address) IN (0, 3)),
    ADD CONSTRAINT restaurant_customers_erased_business CHECK (erased_at IS NULL OR gstin IS NULL);

-- The bill keeps its own copy, taken when it is issued. Later edits to the customer never change an issued bill.
-- An issued tax invoice must keep the buyer it was made out to, so erasing the customer leaves this copy in place.
ALTER TABLE public.restaurant_bills
    ADD COLUMN customer_gstin text,
    ADD COLUMN customer_business_name text,
    ADD COLUMN customer_business_address text,
    ADD CONSTRAINT restaurant_bills_business_complete CHECK (
        num_nulls(customer_gstin, customer_business_name, customer_business_address) IN (0, 3)
        AND (customer_gstin IS NULL OR customer_id IS NOT NULL));

-- Same function as delivery_orders.sql, with the business details added to the customer copy.
CREATE OR REPLACE FUNCTION hospitality_private.copy_bill_customer()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $copy$
DECLARE
    visit uuid := NEW.session_id;
BEGIN
    IF visit IS NULL AND NEW.order_id IS NOT NULL THEN
        SELECT o.session_id INTO visit FROM public.restaurant_orders o
        WHERE o.id = NEW.order_id AND o.tenant_id = NEW.tenant_id AND o.outlet_id = NEW.outlet_id;
    END IF;
    SELECT rc.id, rc.display_name, rc.phone, rc.gstin, rc.business_name, rc.business_address
    INTO NEW.customer_id, NEW.customer_name, NEW.customer_phone,
         NEW.customer_gstin, NEW.customer_business_name, NEW.customer_business_address
    FROM public.dining_session_customers sc
    JOIN public.restaurant_customers rc ON rc.id = sc.customer_id AND rc.tenant_id = sc.tenant_id
    WHERE sc.session_id = visit AND sc.tenant_id = NEW.tenant_id AND sc.outlet_id = NEW.outlet_id;
    SELECT s.delivery_address INTO NEW.delivery_address
    FROM public.dining_sessions s
    WHERE s.id = visit AND s.tenant_id = NEW.tenant_id AND s.outlet_id = NEW.outlet_id;
    RETURN NEW;
END;
$copy$;
