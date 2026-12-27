-- Rehearsal only. Apply after session_billing, bill_tips_and_dues and delivery_orders in one transaction.
-- Several bills may belong to one table visit after a split. Each split bill keeps its own number,
-- payments and receipt. A superseded parent or undone child stays in history and is ignored by sales.

ALTER TABLE public.restaurant_bills
  ADD COLUMN IF NOT EXISTS split_group_id uuid,
  ADD COLUMN IF NOT EXISTS split_role text CHECK (split_role IS NULL OR split_role IN ('parent', 'child')),
  ADD COLUMN IF NOT EXISTS split_kind text CHECK (split_kind IS NULL OR split_kind IN ('equal', 'item')),
  ADD COLUMN IF NOT EXISTS split_index integer CHECK (split_index IS NULL OR split_index BETWEEN 1 AND 12),
  ADD COLUMN IF NOT EXISTS split_count integer CHECK (split_count IS NULL OR split_count BETWEEN 2 AND 12),
  ADD COLUMN IF NOT EXISTS split_of_bill_id uuid,
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz;

ALTER TABLE public.restaurant_bills DROP CONSTRAINT IF EXISTS restaurant_bills_session_id_key;
CREATE INDEX IF NOT EXISTS idx_bills_session ON public.restaurant_bills(session_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_active_unsplit_session_bill
  ON public.restaurant_bills(session_id)
  WHERE session_id IS NOT NULL AND superseded_at IS NULL AND split_role IS DISTINCT FROM 'child';

ALTER TABLE public.restaurant_bill_orders DROP CONSTRAINT IF EXISTS restaurant_bill_orders_pkey;
ALTER TABLE public.restaurant_bill_orders ADD PRIMARY KEY (bill_id, order_id);

ALTER TABLE public.restaurant_bill_lines
  ADD COLUMN IF NOT EXISTS sold_quantity integer,
  ADD COLUMN IF NOT EXISTS split_share boolean NOT NULL DEFAULT false;
UPDATE public.restaurant_bill_lines SET sold_quantity = quantity WHERE sold_quantity IS NULL;
ALTER TABLE public.restaurant_bill_lines ALTER COLUMN sold_quantity SET NOT NULL;
ALTER TABLE public.restaurant_bill_lines DROP CONSTRAINT IF EXISTS restaurant_bill_lines_sold_quantity_check;
ALTER TABLE public.restaurant_bill_lines
  ADD CONSTRAINT restaurant_bill_lines_sold_quantity_check CHECK (sold_quantity BETWEEN 0 AND 99);

DO $drop_gross$
DECLARE c name;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.restaurant_bill_lines'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%gross_minor = ((unit_minor + modifier_minor) * quantity)%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.restaurant_bill_lines DROP CONSTRAINT %I', c);
  END IF;
END
$drop_gross$;
ALTER TABLE public.restaurant_bill_lines
  ADD CONSTRAINT restaurant_bill_lines_gross_check
  CHECK (split_share OR gross_minor = (unit_minor + modifier_minor) * quantity);

CREATE OR REPLACE FUNCTION public.default_sold_quantity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.sold_quantity IS NULL THEN NEW.sold_quantity := NEW.quantity; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS default_sold_quantity ON public.restaurant_bill_lines;
CREATE TRIGGER default_sold_quantity BEFORE INSERT ON public.restaurant_bill_lines
  FOR EACH ROW EXECUTE FUNCTION public.default_sold_quantity();

DO $drop_events$
DECLARE c name;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.restaurant_bill_events'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%issued%payment_recorded%zero_settled%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.restaurant_bill_events DROP CONSTRAINT %I', c);
  END IF;
END
$drop_events$;
ALTER TABLE public.restaurant_bill_events
  ADD CONSTRAINT restaurant_bill_events_event_type_check
  CHECK (event_type IN ('issued', 'payment_recorded', 'zero_settled', 'split', 'split_undone'));

CREATE TABLE IF NOT EXISTS public.session_bill_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, session_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('equal', 'item')),
  bill_count integer NOT NULL CHECK (bill_count BETWEEN 2 AND 12),
  parent_bill_id uuid,
  operation_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  UNIQUE (tenant_id, outlet_id, operation_id)
);
CREATE INDEX IF NOT EXISTS idx_session_bill_splits_session ON public.session_bill_splits(session_id, created_at);
ALTER TABLE public.session_bill_splits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_bill_splits FROM PUBLIC, anon, authenticated;

ALTER TABLE public.session_settlements DROP CONSTRAINT IF EXISTS session_settlements_pkey;
ALTER TABLE public.session_settlements ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
UPDATE public.session_settlements SET id = gen_random_uuid() WHERE id IS NULL;
ALTER TABLE public.session_settlements ALTER COLUMN id SET NOT NULL;
ALTER TABLE public.session_settlements ADD PRIMARY KEY (id);
CREATE UNIQUE INDEX IF NOT EXISTS one_settlement_per_bill ON public.session_settlements(bill_id);

CREATE OR REPLACE FUNCTION public.guard_session_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.session_id IS DISTINCT FROM NEW.session_id THEN
  RAISE EXCEPTION 'Order session is immutable' USING ERRCODE='23514';
 END IF;
 UPDATE public.dining_sessions SET billing_revision=billing_revision+1
 WHERE id=NEW.session_id AND billing_mode='session';
 IF FOUND THEN
  IF EXISTS(SELECT FROM public.dining_sessions WHERE id=NEW.session_id AND closed_at IS NOT NULL) THEN
   RAISE EXCEPTION 'Session closed' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT FROM public.restaurant_bills WHERE session_id=NEW.session_id AND superseded_at IS NULL) THEN
   RAISE EXCEPTION 'Session already invoiced' USING ERRCODE='23514';
  END IF;
  UPDATE public.session_bill_requests SET status='invalidated'
   WHERE session_id=NEW.session_id AND status='pending';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.capture_bill_orders() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.order_id IS NOT NULL THEN
  INSERT INTO public.restaurant_bill_orders
   SELECT NEW.id,o.id,NEW.order_version,NEW.outlet_id,NEW.tenant_id
   FROM public.restaurant_orders o JOIN public.dining_sessions s ON s.id=o.session_id
   WHERE o.id=NEW.order_id AND s.billing_mode='legacy';
 ELSE
  UPDATE public.dining_sessions SET billing_revision=billing_revision+1
   WHERE id=NEW.session_id AND closed_at IS NULL AND billing_mode='session';
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid billing session' USING ERRCODE='23514'; END IF;
  IF NEW.split_role = 'child' THEN
   IF NOT EXISTS(SELECT FROM public.session_bill_requests
                 WHERE id=NEW.request_id AND session_id=NEW.session_id AND status IN ('pending','issued')) THEN
    RAISE EXCEPTION 'Stale request or ineligible round' USING ERRCODE='23514';
   END IF;
   UPDATE public.session_bill_requests SET status='issued'
    WHERE id=NEW.request_id AND session_id=NEW.session_id AND status='pending';
  ELSE
   UPDATE public.session_bill_requests SET status='issued'
    WHERE id=NEW.request_id AND session_id=NEW.session_id AND status='pending';
   IF NOT FOUND THEN RAISE EXCEPTION 'Stale request or ineligible round' USING ERRCODE='23514'; END IF;
  END IF;
  IF EXISTS(SELECT FROM public.restaurant_orders WHERE session_id=NEW.session_id
            AND status NOT IN ('confirmed','cancelled')) THEN
   RAISE EXCEPTION 'Stale request or ineligible round' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.restaurant_bill_orders
   SELECT NEW.id,id,version,outlet_id,tenant_id FROM public.restaurant_orders
   WHERE session_id=NEW.session_id AND status='confirmed' ORDER BY restaurant_orders.id FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid invoice coverage' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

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
    OR ((SELECT split_role FROM bill) IS DISTINCT FROM 'child' AND l.id IS NULL)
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
  WHERE c.bill_id=invoice AND (k.status<>'served' OR k.order_version<>c.order_version)
 )
$$;

CREATE OR REPLACE FUNCTION public.session_ready_to_close(visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT (
  EXISTS(SELECT FROM public.restaurant_bills WHERE session_id=visit AND superseded_at IS NULL)
  AND NOT EXISTS(
   SELECT FROM public.restaurant_bills b
   WHERE b.session_id=visit AND b.superseded_at IS NULL
     AND NOT EXISTS(
      SELECT FROM public.session_settlements x
      WHERE x.bill_id=b.id AND public.session_payment_verified(visit,x.bill_id,x.bill_version,true)))
 ) OR (
  NOT EXISTS(SELECT FROM public.restaurant_orders WHERE session_id=visit AND status<>'cancelled')
  AND NOT EXISTS(SELECT FROM public.restaurant_bills WHERE session_id=visit AND superseded_at IS NULL)
  AND NOT EXISTS(SELECT FROM public.session_bill_requests WHERE session_id=visit AND status='pending')
 )
$$;

CREATE OR REPLACE FUNCTION public.settle_session(t uuid, outlet uuid, visit uuid, invoice uuid, expected bigint, actor uuid, op uuid)
RETURNS public.session_settlements LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE result public.session_settlements; versions jsonb; remaining integer; child boolean;
BEGIN
 PERFORM 1 FROM public.dining_sessions WHERE id=visit AND tenant_id=t AND outlet_id=outlet
  AND billing_mode='session' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO result FROM public.session_settlements
 WHERE tenant_id=t AND outlet_id=outlet AND operation_id=op;
 IF FOUND THEN
  IF (result.session_id,result.bill_id,result.bill_version,result.actor_id)
    IS DISTINCT FROM (visit,invoice,expected,actor) THEN RETURN NULL; END IF;
  RETURN result;
 END IF;
 IF NOT EXISTS(SELECT FROM public.dining_sessions WHERE id=visit AND closed_at IS NULL)
  OR (NOT EXISTS(SELECT FROM public.dining_session_table_assignments WHERE session_id=visit AND released_at IS NULL)
   AND NOT EXISTS(SELECT FROM public.dining_sessions WHERE id=visit AND service_mode IN ('takeaway','delivery')))
  OR EXISTS(SELECT FROM public.session_settlements WHERE bill_id=invoice) THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.restaurant_orders WHERE session_id=visit ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.restaurant_bills WHERE id=invoice AND session_id=visit AND superseded_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.restaurant_bill_payments WHERE bill_id=invoice ORDER BY resulting_bill_version FOR UPDATE;
 PERFORM 1 FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id=k.order_id
  WHERE o.session_id=visit ORDER BY k.id FOR UPDATE OF k;
 IF NOT public.session_payment_verified(visit,invoice,expected,false) THEN RETURN NULL; END IF;

 SELECT split_role='child' INTO child FROM public.restaurant_bills WHERE id=invoice;
 SELECT count(*) INTO remaining FROM public.restaurant_bills
  WHERE session_id=visit AND superseded_at IS NULL AND id<>invoice
    AND NOT EXISTS(SELECT FROM public.session_settlements s WHERE s.bill_id=restaurant_bills.id);

 IF remaining=0 THEN
  WITH changed AS (
   UPDATE public.restaurant_orders SET status='completed',version=version+1,updated_at=now()
   WHERE session_id=visit AND status='confirmed' RETURNING id,version
  ), events AS (
   INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id)
   SELECT id,t,outlet,version,'completed',actor FROM changed RETURNING order_id,version
  )
  SELECT jsonb_agg(jsonb_build_object('OrderId',order_id,'Version',version) ORDER BY order_id)
  INTO versions FROM events;
  IF jsonb_array_length(versions) IS DISTINCT FROM (SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id=invoice)
     AND NOT COALESCE(child,false)
  THEN RAISE EXCEPTION 'Incomplete settlement' USING ERRCODE='40001'; END IF;
  IF versions IS NULL THEN
   SELECT jsonb_agg(jsonb_build_object('OrderId',order_id,'Version',order_version) ORDER BY order_id)
   INTO versions FROM public.restaurant_bill_orders WHERE bill_id=invoice;
  END IF;
 ELSE
  SELECT jsonb_agg(jsonb_build_object('OrderId',order_id,'Version',order_version) ORDER BY order_id)
  INTO versions FROM public.restaurant_bill_orders WHERE bill_id=invoice;
 END IF;
 IF versions IS NULL OR jsonb_array_length(versions)=0 THEN RAISE EXCEPTION 'Incomplete settlement' USING ERRCODE='40001'; END IF;
 INSERT INTO public.session_settlements(session_id,bill_id,tenant_id,outlet_id,operation_id,actor_id,bill_version,orders)
 VALUES(visit,invoice,t,outlet,op,actor,expected,versions) RETURNING * INTO result;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.default_sold_quantity() FROM PUBLIC, anon, authenticated;

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;
