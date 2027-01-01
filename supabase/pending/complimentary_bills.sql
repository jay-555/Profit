-- Complimentary (free) bills (order screen stage 6). Apply after other_payment_and_tips, in one transaction.
--  * A free bill has a total and tax of zero, a reason, and the name of the manager or owner who approved it.
--  * It can be settled without a payment. Every other bill still needs payments that add up to its total.
--  * A bill that was already printed can be replaced by a free one. The old bill stays in history, marked as replaced.
-- Safe to run twice. No existing bill changes.
DO $guard$
BEGIN
    IF to_regclass('public.session_settlements') IS NULL OR NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'restaurant_bills' AND column_name = 'superseded_at')
       OR position('service_mode' IN pg_get_functiondef('public.session_payment_verified(uuid,uuid,bigint,boolean)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'Apply the split bills and pay before serving updates first';
    END IF;
END;
$guard$;

CREATE TABLE IF NOT EXISTS public.restaurant_complimentary_bills (
    bill_id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
    reason_code text NOT NULL CHECK (reason_code IN ('guest_complaint','long_wait','owner_guest','staff_meal','promotion','other')),
    note text CHECK (char_length(note) <= 100),
    -- What the food would have cost before tax.
    worth_minor bigint NOT NULL CHECK (worth_minor >= 0),
    requested_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    -- The printed bill this one took the place of.
    replaced_bill_id uuid UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (reason_code <> 'other' OR btrim(coalesce(note, '')) <> ''),
    CHECK (replaced_bill_id IS DISTINCT FROM bill_id),
    FOREIGN KEY (bill_id, outlet_id, tenant_id) REFERENCES public.restaurant_bills(id, outlet_id, tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY (replaced_bill_id, outlet_id, tenant_id) REFERENCES public.restaurant_bills(id, outlet_id, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_complimentary_bills_day ON public.restaurant_complimentary_bills (tenant_id, outlet_id, created_at);
-- Backend only, and a saved approval is never edited or removed.
ALTER TABLE public.restaurant_complimentary_bills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_complimentary_bills FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.protect_complimentary_bills() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Free bill approvals are permanent' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION public.protect_complimentary_bills() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS immutable_complimentary_bills ON public.restaurant_complimentary_bills;
CREATE TRIGGER immutable_complimentary_bills BEFORE UPDATE OR DELETE ON public.restaurant_complimentary_bills
    FOR EACH ROW EXECUTE FUNCTION public.protect_complimentary_bills();

-- Same check as pay_before_serving.sql, plus the free bill.
CREATE OR REPLACE FUNCTION public.session_payment_verified(visit uuid, invoice uuid, expected bigint, completed boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH ledger AS (
  SELECT resulting_bill_version,remaining_minor,
   row_number() OVER w AS position, sum(amount_minor) OVER w AS paid
  FROM public.restaurant_bill_payments WHERE bill_id=invoice
  WINDOW w AS (ORDER BY resulting_bill_version)
 ), bill AS (
  SELECT * FROM public.restaurant_bills WHERE id=invoice AND session_id=visit AND superseded_at IS NULL
 )
 SELECT EXISTS (
  SELECT FROM bill b
  JOIN public.session_bill_requests r ON r.id=b.request_id AND r.status='issued'
  WHERE b.status='paid' AND b.currency='INR'
   AND b.version=expected AND CASE
    WHEN b.total_minor>0 THEN (SELECT count(*) FROM ledger)=expected
     AND (SELECT max(paid) FROM ledger)=b.total_minor
     AND NOT EXISTS(SELECT FROM ledger WHERE position<>resulting_bill_version OR remaining_minor<>b.total_minor-paid)
    -- A free bill has nothing to pay. It counts as paid only when its reason and approval are saved.
    ELSE b.tax_minor=0 AND expected=1 AND NOT EXISTS(SELECT FROM ledger)
     AND EXISTS(SELECT FROM public.restaurant_complimentary_bills f WHERE f.bill_id=b.id) END
 )
 AND NOT EXISTS(SELECT FROM public.session_bill_requests WHERE session_id=visit AND status='pending')
 AND EXISTS(SELECT FROM public.restaurant_bill_orders WHERE bill_id=invoice)
 AND NOT EXISTS(
  SELECT FROM public.restaurant_orders o
  LEFT JOIN public.restaurant_bill_orders c ON c.order_id=o.id AND c.bill_id=invoice
  WHERE o.session_id=visit AND CASE
   WHEN (SELECT split_role FROM bill)='child' THEN
    CASE WHEN c.order_id IS NULL THEN false
         WHEN completed THEN o.status<>'completed' OR o.version<>c.order_version+1 OR NOT EXISTS(
          SELECT FROM public.restaurant_order_events e WHERE e.order_id=o.id AND e.version=o.version AND e.event_type='completed')
         ELSE o.status<>'confirmed' OR o.version<>c.order_version END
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
  WHERE c.bill_id=invoice AND (o.session_id<>visit OR k.ticket_id IS NULL
    OR ((SELECT split_role FROM bill) IS DISTINCT FROM 'child' AND l.id IS NULL AND i.voided_at IS NULL)
    OR ((SELECT split_role FROM bill)='child' AND l.id IS NULL AND i.voided_at IS NULL
        AND EXISTS(SELECT FROM public.restaurant_bill_lines x WHERE x.bill_id=invoice AND x.order_id=o.id)
        AND false))
 )
 AND NOT EXISTS(
  SELECT FROM public.restaurant_bill_lines l
  LEFT JOIN public.restaurant_kot_lines k ON k.order_item_id=l.order_item_id
  WHERE l.bill_id=invoice AND k.ticket_id IS NULL
 )
 AND NOT EXISTS(
  SELECT FROM public.restaurant_bill_orders c JOIN public.restaurant_kot_tickets k ON k.order_id=c.order_id
  WHERE c.bill_id=invoice AND (k.order_version<>c.order_version OR (k.status<>'served' AND (completed
    OR NOT EXISTS(SELECT FROM public.dining_sessions d WHERE d.id=visit AND d.service_mode IN ('takeaway','delivery')))))
 )
$$;

-- The activity log gets one entry that says the bill was free, who asked and who approved, in place of a discount entry.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.audit_new_money_event()') IS NULL THEN
        RETURN;
    END IF;
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION hospitality_private.audit_complimentary_bill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
BEGIN
    PERFORM hospitality_private.write_audit('money', 'bill.complimentary', NEW.tenant_id, NEW.outlet_id,
        hospitality_private.acting_kind(NEW.requested_by), NEW.requested_by, NULL,
        (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = NEW.bill_id),
        jsonb_strip_nulls(jsonb_build_object('valueMinor', NEW.worth_minor,
            'replacedBill', (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = NEW.replaced_bill_id),
            -- Someone who may approve on their own is saved as their own approver.
            'approvedBy', CASE WHEN NEW.approved_by <> NEW.requested_by
                THEN hospitality_private.audit_other_person(NEW.approved_by, NEW.tenant_id) END)),
        concat_ws(': ', replace(NEW.reason_code, '_', ' '), NULLIF(btrim(NEW.note), '')), NULL, NEW.created_at,
        'restaurant_complimentary_bills:' || NEW.bill_id);
    RETURN NULL;
END;
$body$
$fn$;
    REVOKE ALL ON FUNCTION hospitality_private.audit_complimentary_bill() FROM PUBLIC, anon, authenticated;
    DROP TRIGGER IF EXISTS write_money_to_audit_log ON public.restaurant_complimentary_bills;
    CREATE TRIGGER write_money_to_audit_log AFTER INSERT ON public.restaurant_complimentary_bills
        FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_complimentary_bill();
    DROP TRIGGER IF EXISTS write_money_to_audit_log ON public.restaurant_bills;
    CREATE TRIGGER write_money_to_audit_log AFTER INSERT ON public.restaurant_bills
        FOR EACH ROW WHEN (NEW.discount_minor > 0 AND NEW.policy_snapshot->'SessionInvoice'->>'Complimentary' IS NULL)
        EXECUTE FUNCTION hospitality_private.audit_new_money_event();
END;
$audit$;
