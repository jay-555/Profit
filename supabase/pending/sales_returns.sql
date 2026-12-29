-- Sales returns (order screen stage 7). Apply after complimentary_bills and service_corrections, in one transaction.
--  * Dishes given back on a paid bill are saved as a credit note with its own number. The bill itself is never edited.
--  * One person asks and a different person approves, as for every other refund.
--  * Each return also adds the matching approved refunds to restaurant_financial_corrections, so nothing can be refunded twice.
-- Safe to run twice. No existing bill, payment or refund changes.
DO $guard$
BEGIN
    IF to_regclass('public.restaurant_financial_corrections') IS NULL OR to_regclass('public.restaurant_complimentary_bills') IS NULL
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'restaurant_bill_lines' AND column_name = 'split_share') THEN
        RAISE EXCEPTION 'Apply the service corrections, split bills and complimentary bills updates first';
    END IF;
END;
$guard$;

CREATE TABLE IF NOT EXISTS public.restaurant_sales_returns (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, bill_id uuid NOT NULL,
    -- GST allows 16 characters.
    credit_note_number text NOT NULL CHECK (char_length(btrim(credit_note_number)) BETWEEN 1 AND 16),
    reason_code text NOT NULL CHECK (reason_code IN ('wrong_dish','quality','not_delivered','billed_by_mistake','guest_changed_mind','other')),
    note text CHECK (char_length(note) <= 100),
    refund_method text NOT NULL CHECK (refund_method IN ('cash','upi','card','other')),
    taxable_minor bigint NOT NULL CHECK (taxable_minor >= 0),
    tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
    rounding_minor bigint NOT NULL CHECK (abs(rounding_minor) <= 100),
    total_minor bigint NOT NULL CHECK (total_minor > 0),
    requested_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    operation_id uuid NOT NULL,
    request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, outlet_id, operation_id),
    UNIQUE (tenant_id, outlet_id, credit_note_number),
    CHECK (approved_by <> requested_by),
    CHECK (reason_code <> 'other' OR btrim(coalesce(note, '')) <> ''),
    CHECK (total_minor = taxable_minor + tax_minor + rounding_minor),
    FOREIGN KEY (bill_id, outlet_id, tenant_id) REFERENCES public.restaurant_bills(id, outlet_id, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_sales_returns_day ON public.restaurant_sales_returns (tenant_id, outlet_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_returns_bill ON public.restaurant_sales_returns (bill_id);

CREATE TABLE IF NOT EXISTS public.restaurant_sales_return_lines (
    return_id uuid NOT NULL REFERENCES public.restaurant_sales_returns(id) ON DELETE RESTRICT,
    bill_line_id uuid NOT NULL REFERENCES public.restaurant_bill_lines(id) ON DELETE RESTRICT,
    item_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    taxable_minor bigint NOT NULL CHECK (taxable_minor >= 0),
    tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
    total_minor bigint NOT NULL CHECK (total_minor = taxable_minor + tax_minor),
    tax_components jsonb NOT NULL CHECK (jsonb_typeof(tax_components) = 'array'),
    PRIMARY KEY (return_id, bill_line_id)
);
CREATE INDEX IF NOT EXISTS idx_sales_return_lines_bill_line ON public.restaurant_sales_return_lines (bill_line_id);

-- Which payments the money came from. One return can take from a cash and a UPI payment.
CREATE TABLE IF NOT EXISTS public.restaurant_sales_return_refunds (
    correction_id uuid PRIMARY KEY REFERENCES public.restaurant_financial_corrections(id) ON DELETE RESTRICT,
    return_id uuid NOT NULL REFERENCES public.restaurant_sales_returns(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_sales_return_refunds_return ON public.restaurant_sales_return_refunds (return_id);

-- Backend only, and a saved credit note is never edited or removed.
ALTER TABLE public.restaurant_sales_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_sales_return_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_sales_return_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_sales_returns, public.restaurant_sales_return_lines, public.restaurant_sales_return_refunds FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.protect_sales_returns() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Credit notes are permanent' USING ERRCODE = '23514';
END $$;

-- The last line of defence: the same dish cannot come back more often than it was sold, or on another bill.
CREATE OR REPLACE FUNCTION public.check_sales_return_line() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE sold integer; worth bigint; same_bill boolean; back integer; back_worth bigint;
BEGIN
    SELECT CASE WHEN l.split_share THEN 1 ELSE l.quantity END, l.total_minor,
           l.bill_id = (SELECT r.bill_id FROM public.restaurant_sales_returns r WHERE r.id = NEW.return_id)
      INTO sold, worth, same_bill FROM public.restaurant_bill_lines l WHERE l.id = NEW.bill_line_id FOR SHARE;
    IF same_bill IS NOT TRUE THEN
        RAISE EXCEPTION 'The returned dish is not on this bill' USING ERRCODE = '23514';
    END IF;
    SELECT sum(x.quantity), sum(x.total_minor) INTO back, back_worth
    FROM public.restaurant_sales_return_lines x WHERE x.bill_line_id = NEW.bill_line_id;
    IF back > sold OR back_worth > worth THEN
        RAISE EXCEPTION 'More is returned than was sold' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.protect_sales_returns(), public.check_sales_return_line() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS immutable_sales_returns ON public.restaurant_sales_returns;
CREATE TRIGGER immutable_sales_returns BEFORE UPDATE OR DELETE ON public.restaurant_sales_returns
    FOR EACH ROW EXECUTE FUNCTION public.protect_sales_returns();
DROP TRIGGER IF EXISTS immutable_sales_return_lines ON public.restaurant_sales_return_lines;
CREATE TRIGGER immutable_sales_return_lines BEFORE UPDATE OR DELETE ON public.restaurant_sales_return_lines
    FOR EACH ROW EXECUTE FUNCTION public.protect_sales_returns();
DROP TRIGGER IF EXISTS immutable_sales_return_refunds ON public.restaurant_sales_return_refunds;
CREATE TRIGGER immutable_sales_return_refunds BEFORE UPDATE OR DELETE ON public.restaurant_sales_return_refunds
    FOR EACH ROW EXECUTE FUNCTION public.protect_sales_returns();
DROP TRIGGER IF EXISTS check_sales_return_line ON public.restaurant_sales_return_lines;
CREATE TRIGGER check_sales_return_line AFTER INSERT ON public.restaurant_sales_return_lines
    FOR EACH ROW EXECUTE FUNCTION public.check_sales_return_line();
