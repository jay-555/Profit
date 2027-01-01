-- Candidate only. Apply after billing and KOT foundations, in one transaction.
CREATE TABLE public.restaurant_financial_corrections (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 bill_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('void','comp','refund')),
 status text NOT NULL CHECK (status IN ('pending','approved')),
 reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
 amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000000),
 order_item_id uuid,
 payment_id uuid,
 requested_by uuid NOT NULL,
 approved_by uuid,
 operation_id uuid NOT NULL,
 request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 approved_at timestamptz,
 UNIQUE (tenant_id, outlet_id, operation_id),
 CHECK ((kind = 'refund' AND payment_id IS NOT NULL) OR (kind <> 'refund' AND order_item_id IS NOT NULL)),
 CHECK ((status = 'pending' AND approved_by IS NULL AND approved_at IS NULL)
     OR (status = 'approved' AND approved_by IS NOT NULL AND approved_by <> requested_by AND approved_at IS NOT NULL)),
 FOREIGN KEY (bill_id, outlet_id, tenant_id) REFERENCES public.restaurant_bills(id, outlet_id, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_financial_corrections_bill ON public.restaurant_financial_corrections(tenant_id, outlet_id, bill_id, created_at);
CREATE TABLE public.restaurant_kot_print_jobs (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 ticket_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 status text NOT NULL CHECK (status IN ('queued','printed','failed')),
 attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id, outlet_id, operation_id)
);
CREATE INDEX idx_kot_print_jobs_ticket ON public.restaurant_kot_print_jobs(tenant_id, outlet_id, ticket_id, created_at);
ALTER TABLE public.restaurant_financial_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_kot_print_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_financial_corrections, public.restaurant_kot_print_jobs FROM PUBLIC, anon, authenticated;

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;

-- Its alerts reach staff when the notifications update is already in.
DO $notify$
BEGIN
    IF to_regprocedure('hospitality_private.attach_notifications()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_notifications();
    END IF;
END;
$notify$;
