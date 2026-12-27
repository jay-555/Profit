-- Candidate only; requires Phase 9 and KOT foundations. Apply atomically in disposable rehearsal first.
CREATE TABLE public.restaurant_bills (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, order_id uuid NOT NULL UNIQUE,
 order_version bigint NOT NULL CHECK(order_version>=0),
 currency text NOT NULL CHECK(currency='INR'),
 bill_number text NOT NULL CHECK(btrim(bill_number)<>''),
 operation_id uuid NOT NULL, request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 calculation_version text NOT NULL CHECK(btrim(calculation_version)<>''),
 policy_snapshot jsonb NOT NULL CHECK(jsonb_typeof(policy_snapshot)='object'),
 receipt_snapshot jsonb NOT NULL CHECK(jsonb_typeof(receipt_snapshot)='object'),
 subtotal_minor bigint NOT NULL CHECK(subtotal_minor BETWEEN 0 AND 100000000000),
 discount_minor bigint NOT NULL CHECK(discount_minor BETWEEN 0 AND subtotal_minor),
 service_minor bigint NOT NULL CHECK(service_minor BETWEEN 0 AND 100000000000),
 taxable_minor bigint NOT NULL CHECK(taxable_minor BETWEEN 0 AND 100000000000),
 tax_minor bigint NOT NULL CHECK(tax_minor BETWEEN 0 AND 100000000000),
 rounding_minor bigint NOT NULL CHECK(rounding_minor BETWEEN -49 AND 50),
 total_minor bigint NOT NULL CHECK(total_minor BETWEEN 0 AND 100000000000),
 status text NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','partially_paid','paid')),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 issued_by uuid NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(),
 CHECK(total_minor=taxable_minor+tax_minor+rounding_minor),
 UNIQUE(id,outlet_id,tenant_id), UNIQUE(id,order_id,outlet_id,tenant_id),
 UNIQUE(tenant_id,outlet_id,bill_number), UNIQUE(tenant_id,outlet_id,operation_id),
 FOREIGN KEY(order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_bill_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_id uuid NOT NULL, order_id uuid NOT NULL, order_item_id uuid NOT NULL,
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 item_name text NOT NULL CHECK(btrim(item_name)<>''), variant_name text,
 modifiers jsonb NOT NULL CHECK(jsonb_typeof(modifiers)='array'),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 unit_minor bigint NOT NULL CHECK(unit_minor BETWEEN 0 AND 100000000000),
 modifier_minor bigint NOT NULL CHECK(modifier_minor BETWEEN 0 AND 100000000000),
 gross_minor bigint NOT NULL CHECK(gross_minor BETWEEN 0 AND 100000000000),
 item_discount_minor bigint NOT NULL CHECK(item_discount_minor BETWEEN 0 AND gross_minor),
 bill_discount_minor bigint NOT NULL CHECK(bill_discount_minor BETWEEN 0 AND gross_minor-item_discount_minor),
 bill_discount_eligible boolean NOT NULL,
 service_minor bigint NOT NULL CHECK(service_minor BETWEEN 0 AND 100000000000),
 taxable_minor bigint NOT NULL CHECK(taxable_minor BETWEEN 0 AND 100000000000),
 tax_minor bigint NOT NULL CHECK(tax_minor BETWEEN 0 AND 100000000000),
 total_minor bigint NOT NULL CHECK(total_minor BETWEEN 0 AND 100000000000),
 price_mode text NOT NULL CHECK(price_mode IN ('inclusive','exclusive')),
 treatment text NOT NULL CHECK(treatment IN ('exempt','zero_rated','intra_state','inter_state')),
 CHECK(gross_minor=(unit_minor+modifier_minor)*quantity),
 CHECK(bill_discount_eligible OR bill_discount_minor=0),
 CHECK(total_minor=taxable_minor+tax_minor),
 CHECK(gross_minor-item_discount_minor-bill_discount_minor+service_minor=CASE WHEN price_mode='inclusive' THEN total_minor ELSE taxable_minor END),
 CHECK(treatment NOT IN ('exempt','zero_rated') OR tax_minor=0),
 UNIQUE(bill_id,order_item_id), UNIQUE(id,bill_id,outlet_id,tenant_id),
 FOREIGN KEY(bill_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_bills(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT,
 FOREIGN KEY(order_item_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_order_items(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_bill_tax_components (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_line_id uuid NOT NULL, bill_id uuid NOT NULL, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 code text NOT NULL CHECK(code IN ('CGST','SGST','IGST')),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 10000),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 0 AND 100000000000),
 UNIQUE(bill_line_id,code),
 FOREIGN KEY(bill_line_id,bill_id,outlet_id,tenant_id) REFERENCES public.restaurant_bill_lines(id,bill_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_bill_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_id uuid NOT NULL, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 operation_id uuid NOT NULL, request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 method text NOT NULL CHECK(method IN ('cash','upi','debit_card','credit_card')),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000000),
 external_reference text CHECK(char_length(external_reference)<=200),
 recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,outlet_id,operation_id),
 FOREIGN KEY(bill_id,outlet_id,tenant_id) REFERENCES public.restaurant_bills(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_bill_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_id uuid NOT NULL, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 version bigint NOT NULL CHECK(version>=0),
 event_type text NOT NULL CHECK(event_type IN ('issued','payment_recorded','zero_settled')),
 actor_id uuid NOT NULL, operation_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(bill_id,version),
 FOREIGN KEY(bill_id,outlet_id,tenant_id) REFERENCES public.restaurant_bills(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_bill_sequences (
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 series text NOT NULL CHECK(btrim(series)<>''), next_number bigint NOT NULL CHECK(next_number>0),
 PRIMARY KEY(tenant_id,outlet_id,series),
 FOREIGN KEY(outlet_id,tenant_id) REFERENCES public.outlets(id,tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_bills_scope ON public.restaurant_bills(tenant_id,outlet_id,status,issued_at);
CREATE INDEX idx_bill_payments_bill ON public.restaurant_bill_payments(bill_id);
ALTER TABLE public.restaurant_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_bill_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_bill_tax_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_bill_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_bill_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_bill_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_bills,public.restaurant_bill_lines,public.restaurant_bill_tax_components,public.restaurant_bill_payments,public.restaurant_bill_events,public.restaurant_bill_sequences FROM PUBLIC,anon,authenticated;

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;
