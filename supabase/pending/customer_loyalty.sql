-- P4-03: loyalty points. Requires crm_customer_consent.sql, bill_tips_and_dues.sql and service_corrections.sql.
-- Additive only. Run as one transaction. No restaurant gives points until its owner turns them on.

-- Owner rules. Amounts are paise, and the share of a bill that points may pay is basis points (5000 = half).
ALTER TABLE public.tenants
    ADD COLUMN loyalty_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN loyalty_spend_per_point_minor bigint NOT NULL DEFAULT 5000,
    ADD COLUMN loyalty_point_value_minor bigint NOT NULL DEFAULT 100,
    ADD COLUMN loyalty_min_redeem_points bigint NOT NULL DEFAULT 50,
    ADD COLUMN loyalty_max_redeem_bps integer NOT NULL DEFAULT 5000,
    ADD COLUMN loyalty_rules_updated_by uuid,
    ADD CONSTRAINT tenants_loyalty_rules_range CHECK (
        loyalty_spend_per_point_minor BETWEEN 100 AND 100000000
        AND loyalty_point_value_minor BETWEEN 1 AND 1000000
        AND loyalty_min_redeem_points BETWEEN 1 AND 1000000
        AND loyalty_max_redeem_bps BETWEEN 1 AND 10000);

-- Every change to a customer's points. The balance is the sum of points, across all outlets of the restaurant.
--  * earned: once per settled bill, with the rate used, so a later refund takes points back at the same rate.
--  * taken_back: after an approved void, comp or refund. The balance may go below zero if the points were already used.
--  * used: once per bill, with the rupee discount it gave. returned: used points given back.
--  * erased: clears the balance when the customer is erased.
CREATE TABLE public.customer_loyalty_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    customer_id uuid NOT NULL,
    outlet_id uuid,
    bill_id uuid,
    kind text NOT NULL CHECK (kind IN ('earned','taken_back','used','returned','erased')),
    points bigint NOT NULL,
    spend_per_point_minor bigint,
    discount_minor bigint,
    actor uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT loyalty_entry_points CHECK (
        (kind IN ('earned','returned') AND points > 0) OR (kind IN ('taken_back','used') AND points < 0) OR (kind = 'erased' AND points <> 0)),
    CONSTRAINT loyalty_entry_bill CHECK ((bill_id IS NULL) = (kind = 'erased') AND (outlet_id IS NULL) = (bill_id IS NULL)),
    CONSTRAINT loyalty_entry_rate CHECK ((spend_per_point_minor IS NOT NULL) = (kind = 'earned') AND (spend_per_point_minor IS NULL OR spend_per_point_minor > 0)),
    CONSTRAINT loyalty_entry_discount CHECK ((discount_minor IS NOT NULL) = (kind = 'used') AND (discount_minor IS NULL OR discount_minor > 0)),
    FOREIGN KEY (customer_id, tenant_id) REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY (bill_id, outlet_id, tenant_id) REFERENCES public.restaurant_bills(id, outlet_id, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_loyalty_entries_customer ON public.customer_loyalty_entries (tenant_id, customer_id, at DESC, id DESC);
CREATE INDEX idx_loyalty_entries_bill ON public.customer_loyalty_entries (bill_id) WHERE bill_id IS NOT NULL;
-- A repeated settlement or issue can never add or use points twice.
CREATE UNIQUE INDEX uq_loyalty_entries_once_per_bill ON public.customer_loyalty_entries (bill_id, kind) WHERE kind IN ('earned','used');

-- Backend only, and append-only.
ALTER TABLE public.customer_loyalty_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_loyalty_entries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.protect_customer_loyalty_entries()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $protect$
BEGIN
    RAISE EXCEPTION 'Loyalty entries are append-only' USING ERRCODE = '23514';
END;
$protect$;
REVOKE EXECUTE ON FUNCTION hospitality_private.protect_customer_loyalty_entries() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER append_only_customer_loyalty_entries BEFORE UPDATE OR DELETE ON public.customer_loyalty_entries
FOR EACH ROW EXECUTE FUNCTION hospitality_private.protect_customer_loyalty_entries();
