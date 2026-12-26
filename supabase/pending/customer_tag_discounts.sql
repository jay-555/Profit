-- P4-03: a discount that customers with a tag get on their bill. Set by the owner; no tag has one until then.
-- Requires crm_customer_tags.sql. Additive only. Run as one transaction.

-- Percentage values are basis points (1000 = 10%), rupee values and the minimum bill are paise, as on coupons.
ALTER TABLE public.customer_tags
    ADD COLUMN discount_kind text CHECK (discount_kind IN ('percentage', 'fixed')),
    ADD COLUMN discount_value bigint,
    ADD COLUMN discount_min_subtotal_minor bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT customer_tags_discount_complete CHECK (
        (discount_kind IS NULL) = (discount_value IS NULL)
        AND (discount_value IS NULL OR discount_value > 0)
        AND (discount_kind IS DISTINCT FROM 'percentage' OR discount_value <= 10000)
        AND discount_min_subtotal_minor >= 0);
