-- Test only: run on the disposable rehearsal database after bill_tips_and_dues.sql, never on a real project.
BEGIN;

DO $gate$
DECLARE
    def text;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;

    -- New and existing restaurants have dues switched on.
    IF EXISTS (SELECT 1 FROM public.tenants WHERE bill_dues_enabled IS DISTINCT FROM true) THEN
        RAISE EXCEPTION 'Dues must start switched on';
    END IF;

    -- Existing payments keep their meaning: no tip and no customer.
    IF EXISTS (SELECT 1 FROM public.restaurant_bill_payments WHERE tip_minor <> 0 OR due_customer_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Existing payments changed';
    END IF;

    -- Exactly one method check, and it allows due.
    IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.restaurant_bill_payments'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%credit_card%') <> 1 THEN
        RAISE EXCEPTION 'Unexpected payment method checks';
    END IF;
    SELECT pg_get_constraintdef(oid) INTO STRICT def FROM pg_constraint
    WHERE conrelid = 'public.restaurant_bill_payments'::regclass AND conname = 'bill_payment_method_check';
    IF def NOT LIKE '%''due''%' THEN RAISE EXCEPTION 'Due is not an allowed payment method'; END IF;

    SELECT pg_get_constraintdef(oid) INTO STRICT def FROM pg_constraint
    WHERE conrelid = 'public.restaurant_bill_payments'::regclass AND conname = 'bill_payment_tender_check';
    IF def NOT LIKE '%tip_minor%' OR def NOT LIKE '%due_customer_id IS NOT NULL%' THEN
        RAISE EXCEPTION 'Tender check does not cover tips and dues: %', def;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.restaurant_bill_payments'::regclass
                   AND conname = 'bill_payment_due_customer_fk' AND contype = 'f'
                   AND confrelid = 'public.restaurant_customers'::regclass) THEN
        RAISE EXCEPTION 'Due customer reference missing';
    END IF;

    -- Collections are backend only and tied to a payment.
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.restaurant_due_collections'::regclass AND relrowsecurity) THEN
        RAISE EXCEPTION 'Due collections must have row level security';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.restaurant_due_collections'::regclass) THEN
        RAISE EXCEPTION 'Unexpected policy on due collections';
    END IF;
    IF has_table_privilege('anon', 'public.restaurant_due_collections', 'SELECT')
       OR has_table_privilege('authenticated', 'public.restaurant_due_collections', 'SELECT')
       OR has_table_privilege('authenticated', 'public.restaurant_due_collections', 'INSERT') THEN
        RAISE EXCEPTION 'Due collections exposed to the Data API';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.restaurant_due_collections'::regclass
                   AND contype = 'f' AND confrelid = 'public.restaurant_bill_payments'::regclass) THEN
        RAISE EXCEPTION 'Due collections must reference the due payment';
    END IF;
END;
$gate$;

ROLLBACK;
