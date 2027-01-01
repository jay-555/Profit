-- Tips and dues (billing phase 6). Apply after session_billing and crm_customer_consent.
--  * A cash payment can keep part of the change as a tip: tip_minor is stored on the payment and the change returned is
--    cash received - amount - tip. The tip is not part of the bill total, its tax or the payment amount.
--  * A bill can be settled with part (or all) of the amount left as due against the table's customer. The due part is a
--    payment row with method 'due' and the customer's id, so the bill closes like any other.
--  * Dues are collected later in cash, in one or more parts, into restaurant_due_collections.
--  * tenants.bill_dues_enabled lets the owner switch dues off. It is on by default.
-- Run as one transaction. Nothing existing changes meaning: every current payment has tip 0 and no customer.
LOCK TABLE public.restaurant_bill_payments IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.tenants IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND ((table_name = 'restaurant_bill_payments' AND column_name IN ('tip_minor','due_customer_id'))
                 OR (table_name = 'tenants' AND column_name = 'bill_dues_enabled')))
       OR to_regclass('public.restaurant_due_collections') IS NOT NULL THEN
        RAISE EXCEPTION 'Tips and dues storage already exists; reconcile it before applying this update';
    END IF;
    IF to_regclass('public.restaurant_customers') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.restaurant_bill_payments'::regclass
                      AND conname = 'bill_payment_tender_check') THEN
        RAISE EXCEPTION 'Apply the payment recording and customer updates first';
    END IF;
END;
$guard$;

ALTER TABLE public.tenants ADD COLUMN bill_dues_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.tenants.bill_dues_enabled IS 'Whether a cashier may settle a bill with part of it left as due against the customer.';

-- The original method check has a generated name; find it by its definition.
DO $method$
DECLARE name text;
BEGIN
    SELECT conname INTO name FROM pg_constraint
    WHERE conrelid = 'public.restaurant_bill_payments'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%method%' AND pg_get_constraintdef(oid) LIKE '%credit_card%'
      AND conname <> 'bill_payment_tender_check';
    IF name IS NULL THEN RAISE EXCEPTION 'Payment method check not found'; END IF;
    EXECUTE format('ALTER TABLE public.restaurant_bill_payments DROP CONSTRAINT %I', name);
END;
$method$;

ALTER TABLE public.restaurant_bill_payments
 ADD COLUMN tip_minor bigint NOT NULL DEFAULT 0,
 ADD COLUMN due_customer_id uuid,
 DROP CONSTRAINT bill_payment_tender_check,
 ADD CONSTRAINT bill_payment_method_check CHECK (method IN ('cash','upi','debit_card','credit_card','due')),
 ADD CONSTRAINT bill_payment_tender_check CHECK (
   (method = 'cash' AND cash_tendered_minor IS NOT NULL AND tip_minor BETWEEN 0 AND 100000000000
     AND cash_tendered_minor BETWEEN amount_minor + tip_minor AND 100000000000
     AND cash_change_minor = cash_tendered_minor - amount_minor - tip_minor AND due_customer_id IS NULL)
   OR (method = 'due' AND cash_tendered_minor IS NULL AND cash_change_minor = 0 AND tip_minor = 0 AND due_customer_id IS NOT NULL)
   OR (method NOT IN ('cash','due') AND cash_tendered_minor IS NULL AND cash_change_minor = 0 AND tip_minor = 0 AND due_customer_id IS NULL)),
 ADD CONSTRAINT bill_payment_due_customer_fk FOREIGN KEY (due_customer_id, tenant_id)
   REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE RESTRICT,
 ADD CONSTRAINT bill_payment_due_key UNIQUE (id, tenant_id, outlet_id);

CREATE INDEX idx_bill_payments_open_dues ON public.restaurant_bill_payments (tenant_id, outlet_id, due_customer_id)
 WHERE method = 'due';

-- Cash received later against one due. The API keeps the total collected at or below the due amount.
CREATE TABLE public.restaurant_due_collections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 due_payment_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 method text NOT NULL CHECK (method = 'cash'),
 amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000000),
 cash_tendered_minor bigint NOT NULL,
 cash_change_minor bigint NOT NULL,
 collected_by uuid NOT NULL,
 collected_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id, outlet_id, operation_id),
 CONSTRAINT due_collection_tender_check CHECK (cash_tendered_minor BETWEEN amount_minor AND 100000000000
   AND cash_change_minor = cash_tendered_minor - amount_minor),
 FOREIGN KEY (due_payment_id, tenant_id, outlet_id)
   REFERENCES public.restaurant_bill_payments(id, tenant_id, outlet_id) ON DELETE RESTRICT
);
CREATE INDEX idx_due_collections_payment ON public.restaurant_due_collections (due_payment_id);

-- Backend only, like every other billing table.
ALTER TABLE public.restaurant_due_collections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_due_collections FROM PUBLIC, anon, authenticated;

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;
