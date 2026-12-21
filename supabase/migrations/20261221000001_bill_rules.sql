-- Owner bill rules (billing phase 3): round cash bills to the nearest rupee, and limit how much discount a cashier may give.
-- Owners and roles holding discounts:apply skip the limit; active outlet coupons always apply. The API enforces both.
-- Run as one transaction. Existing restaurants start with round-off on and a cashier limit of 0 (no manual discounts).
LOCK TABLE public.tenants IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'tenants'
                 AND column_name IN ('bill_round_to_rupee','cashier_discount_limit_bps','cashier_discount_cap_minor','bill_rules_updated_by')) THEN
        RAISE EXCEPTION 'Bill rules columns already exist; reconcile them before applying this update';
    END IF;
END;
$guard$;

ALTER TABLE public.tenants
 ADD COLUMN bill_round_to_rupee boolean NOT NULL DEFAULT true,
 ADD COLUMN cashier_discount_limit_bps integer NOT NULL DEFAULT 0,
 ADD COLUMN cashier_discount_cap_minor bigint,
 ADD COLUMN bill_rules_updated_by uuid,
 ADD CONSTRAINT tenants_cashier_discount_limit_range CHECK (cashier_discount_limit_bps BETWEEN 0 AND 10000),
 ADD CONSTRAINT tenants_cashier_discount_cap_range CHECK (cashier_discount_cap_minor IS NULL OR cashier_discount_cap_minor BETWEEN 0 AND 100000000000);

COMMENT ON COLUMN public.tenants.bill_round_to_rupee IS 'Round the payable amount of every new bill to the nearest rupee (rounding between -0.49 and +0.50).';
COMMENT ON COLUMN public.tenants.cashier_discount_limit_bps IS 'Largest manual bill discount a cashier may give, in basis points of the bill subtotal (1000 = 10%).';
COMMENT ON COLUMN public.tenants.cashier_discount_cap_minor IS 'Optional rupee ceiling (in paise) on a cashier manual discount. NULL means only the percentage applies.';
