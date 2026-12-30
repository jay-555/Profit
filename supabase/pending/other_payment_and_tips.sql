-- "Other" payments and tips on card and UPI (order screen stage 5). Apply after pay_before_serving, in one transaction.
--  * A payment can be recorded as 'other' with a short note that says what it was, such as a wallet or a voucher.
--  * A UPI, card or other payment can carry a tip. The guest is charged amount + tip; like a cash tip, it is not part of the
--    bill total, its tax or the payment amount.
--  * tenants.payment_other lets the owner switch Other off. It is on by default.
-- Safe to run twice. Nothing existing changes meaning: every current payment has no note, and no tip unless it was cash.
LOCK TABLE public.restaurant_bill_payments IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.tenants IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                   AND table_name = 'restaurant_bill_payments' AND column_name = 'tip_minor') THEN
        RAISE EXCEPTION 'Apply the tips and dues update first';
    END IF;
END;
$guard$;

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS payment_other boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.tenants.payment_other IS 'Whether staff may record a payment as Other, with a note that says what it was.';

ALTER TABLE public.restaurant_bill_payments ADD COLUMN IF NOT EXISTS payment_note text;

-- Keeps every method already allowed, because the online payment update adds more of them.
DO $method$
DECLARE def text;
BEGIN
    SELECT pg_get_constraintdef(oid) INTO STRICT def FROM pg_constraint
    WHERE conrelid = 'public.restaurant_bill_payments'::regclass AND conname = 'bill_payment_method_check';
    IF position('''other''' IN def) = 0 THEN
        ALTER TABLE public.restaurant_bill_payments DROP CONSTRAINT bill_payment_method_check;
        IF position('''other_gateway''' IN def) > 0 THEN
            ALTER TABLE public.restaurant_bill_payments ADD CONSTRAINT bill_payment_method_check CHECK (method IN
                ('cash','upi','debit_card','credit_card','due','bank_transfer','card','netbanking','wallet','other_gateway','other'));
        ELSE
            ALTER TABLE public.restaurant_bill_payments ADD CONSTRAINT bill_payment_method_check CHECK (method IN
                ('cash','upi','debit_card','credit_card','due','other'));
        END IF;
    END IF;
END;
$method$;

ALTER TABLE public.restaurant_bill_payments
 DROP CONSTRAINT bill_payment_tender_check,
 ADD CONSTRAINT bill_payment_tender_check CHECK (
   (method = 'cash' AND cash_tendered_minor IS NOT NULL AND tip_minor BETWEEN 0 AND 100000000000
     AND cash_tendered_minor BETWEEN amount_minor + tip_minor AND 100000000000
     AND cash_change_minor = cash_tendered_minor - amount_minor - tip_minor AND due_customer_id IS NULL)
   OR (method = 'due' AND cash_tendered_minor IS NULL AND cash_change_minor = 0 AND tip_minor = 0 AND due_customer_id IS NOT NULL)
   OR (method IN ('upi','debit_card','credit_card','other') AND cash_tendered_minor IS NULL AND cash_change_minor = 0
     AND tip_minor BETWEEN 0 AND 100000000000 AND due_customer_id IS NULL)
   OR (method NOT IN ('cash','due','upi','debit_card','credit_card','other') AND cash_tendered_minor IS NULL
     AND cash_change_minor = 0 AND tip_minor = 0 AND due_customer_id IS NULL)),
 DROP CONSTRAINT IF EXISTS bill_payment_note_check,
 ADD CONSTRAINT bill_payment_note_check CHECK (
   CASE WHEN method = 'other' THEN payment_note IS NOT NULL AND payment_note = btrim(payment_note) AND length(payment_note) BETWEEN 1 AND 40
        ELSE payment_note IS NULL END);
