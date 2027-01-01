-- Rehearsal only. Apply after split_bills (and everything listed before this in migration-inventory.json) in one transaction.
-- A bill can be made and printed before the food is served. A takeaway or delivery order can also be paid then.
-- A dine-in bill is still settled only after every kitchen ticket is served, and no visit closes before that.

-- 'unserved' now means only that a kitchen ticket is out of date for its order.
CREATE OR REPLACE FUNCTION public.bill_request_blocker(visit uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT CASE
 WHEN NOT EXISTS(SELECT FROM public.dining_session_table_assignments WHERE session_id = visit AND released_at IS NULL)
  AND NOT EXISTS(SELECT FROM public.dining_sessions WHERE id = visit AND service_mode IN ('takeaway', 'delivery'))
 THEN 'unmapped_session'
 WHEN EXISTS(SELECT FROM public.restaurant_orders WHERE session_id = visit AND status = 'draft')
 THEN 'draft'
 WHEN NOT EXISTS(SELECT FROM public.restaurant_orders WHERE session_id = visit AND status = 'confirmed')
 THEN 'empty'
 WHEN EXISTS(
  SELECT FROM public.restaurant_orders o
  LEFT JOIN public.restaurant_order_items i ON i.order_id = o.id
  LEFT JOIN public.restaurant_kot_lines l ON l.order_item_id = i.id AND l.order_id = o.id
  WHERE o.session_id = visit AND o.status = 'confirmed' AND l.ticket_id IS NULL)
 THEN 'missing_ticket'
 WHEN EXISTS(
  SELECT FROM public.restaurant_orders o JOIN public.restaurant_kot_tickets k ON k.order_id = o.id
  WHERE o.session_id = visit AND o.status = 'confirmed' AND k.order_version <> o.version)
 THEN 'unserved'
 END
$$;

-- Payment check: served is required to close a visit, and to settle a dine-in bill. Cancelled dishes have no bill line.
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
