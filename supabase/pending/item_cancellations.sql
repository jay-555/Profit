-- Rehearsal only. Apply after takeaway_sessions in one transaction.
-- Cancelling one sent item (or part of its quantity), with the reason, the kitchen state at that moment and who approved it.
-- A fully cancelled item stays on the order for history but is "voided": the bill, payable estimate, stock deduction and
-- kitchen-coverage checks all skip voided items. A partly cancelled item simply has a lower quantity.
ALTER TABLE public.restaurant_order_items ADD COLUMN voided_at timestamptz;
CREATE INDEX idx_restaurant_order_items_voided ON public.restaurant_order_items(order_id) WHERE voided_at IS NOT NULL;

CREATE TABLE public.restaurant_order_item_cancellations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, order_id uuid NOT NULL, order_item_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
 quantity_before integer NOT NULL CHECK (quantity_before BETWEEN 1 AND 99),
 reason_code text NOT NULL CHECK (reason_code IN ('changed_mind','wrong_item','out_of_stock','long_wait','quality_issue','other')),
 note text CHECK (char_length(note)<=500),
 kitchen_status text NOT NULL CHECK (kitchen_status IN ('queued','preparing','ready','served')),
 outcome text NOT NULL CHECK (outcome IN ('no_charge','charge')),
 requested_by uuid NOT NULL, approved_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (quantity<=quantity_before),
 CHECK (reason_code<>'other' OR btrim(coalesce(note,''))<>''),
 UNIQUE (tenant_id,outlet_id,operation_id),
 FOREIGN KEY (order_item_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_order_items(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_item_cancellations_order ON public.restaurant_order_item_cancellations(order_id,created_at);
ALTER TABLE public.restaurant_order_item_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_item_cancellations FROM PUBLIC,anon,authenticated;

-- A cancellation is a record of what happened: it is never edited or removed.
CREATE FUNCTION public.protect_item_cancellations() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Item cancellations are permanent' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_item_cancellations BEFORE UPDATE OR DELETE ON public.restaurant_order_item_cancellations
 FOR EACH ROW EXECUTE FUNCTION public.protect_item_cancellations();

-- Kitchen slips can now be a normal KOT or a CANCELLED slip for a dish the kitchen should stop making.
ALTER TABLE public.restaurant_kot_print_jobs ADD COLUMN kind text NOT NULL DEFAULT 'kot' CHECK (kind IN ('kot','cancelled'));

-- The payment check requires a bill line for every item on a billed order. Voided items are never billed, so skip them.
CREATE OR REPLACE FUNCTION public.session_payment_verified(visit uuid, invoice uuid, expected bigint, completed boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH ledger AS (
  SELECT resulting_bill_version,remaining_minor,
   row_number() OVER w AS position, sum(amount_minor) OVER w AS paid
  FROM public.restaurant_bill_payments WHERE bill_id=invoice
  WINDOW w AS (ORDER BY resulting_bill_version)
 )
 SELECT EXISTS (
  SELECT FROM public.restaurant_bills b
  JOIN public.session_bill_requests r ON r.id=b.request_id AND r.status='issued'
  WHERE b.id=invoice AND b.session_id=visit AND b.status='paid' AND b.currency='INR'
   AND b.version=expected AND b.total_minor>0
   AND (SELECT count(*) FROM ledger)=expected
   AND (SELECT max(paid) FROM ledger)=b.total_minor
   AND NOT EXISTS(SELECT FROM ledger WHERE position<>resulting_bill_version OR remaining_minor<>b.total_minor-paid)
 )
 AND NOT EXISTS(SELECT FROM public.session_bill_requests WHERE session_id=visit AND status='pending')
 AND EXISTS(SELECT FROM public.restaurant_bill_orders WHERE bill_id=invoice)
 AND NOT EXISTS(
  SELECT FROM public.restaurant_orders o
  LEFT JOIN public.restaurant_bill_orders c ON c.order_id=o.id AND c.bill_id=invoice
  WHERE o.session_id=visit AND CASE
   WHEN o.status='cancelled' THEN c.order_id IS NOT NULL
   WHEN c.order_id IS NULL THEN true
   WHEN completed THEN o.status<>'completed' OR o.version<>c.order_version+1 OR NOT EXISTS(
    SELECT FROM public.restaurant_order_events e WHERE e.order_id=o.id AND e.version=o.version AND e.event_type='completed')
   ELSE o.status<>'confirmed' OR o.version<>c.order_version END
 )
 AND NOT EXISTS(
  SELECT FROM public.restaurant_bill_orders c JOIN public.restaurant_orders o ON o.id=c.order_id
  LEFT JOIN public.restaurant_order_items i ON i.order_id=o.id
  LEFT JOIN public.restaurant_bill_lines l ON l.bill_id=invoice AND l.order_item_id=i.id
  LEFT JOIN public.restaurant_kot_lines k ON k.order_item_id=i.id
  WHERE c.bill_id=invoice AND (o.session_id<>visit OR (i.voided_at IS NULL AND l.id IS NULL) OR k.ticket_id IS NULL)
 )
 AND NOT EXISTS(
  SELECT FROM public.restaurant_bill_orders c JOIN public.restaurant_kot_tickets k ON k.order_id=c.order_id
  WHERE c.bill_id=invoice AND (k.status<>'served' OR k.order_version<>c.order_version)
 )
$$;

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
