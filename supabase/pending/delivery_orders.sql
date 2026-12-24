-- Rehearsal only. Apply after takeaway_sessions, pos_coupons_and_order_type, crm_customer_entry and session_billing
-- in one transaction.
-- Delivery: a dining session with no table, a daily order number, a required customer and a delivery address.
-- Rider assignment and delivery charges are not part of this first version.

ALTER TABLE public.dining_sessions
  DROP CONSTRAINT IF EXISTS dining_sessions_service_mode_check;
ALTER TABLE public.dining_sessions
  ADD CONSTRAINT dining_sessions_service_mode_check CHECK (service_mode IN ('dine_in', 'takeaway', 'delivery'));

ALTER TABLE public.dining_sessions
  ADD COLUMN IF NOT EXISTS delivery_address text
    CHECK (delivery_address IS NULL OR (char_length(btrim(delivery_address)) BETWEEN 5 AND 300
      AND delivery_address !~ '[\x00-\x1f\x7f]'));

ALTER TABLE public.dining_sessions DROP CONSTRAINT IF EXISTS dining_session_service_shape;
ALTER TABLE public.dining_sessions ADD CONSTRAINT dining_session_service_shape CHECK (
  (service_mode = 'dine_in' AND table_id IS NOT NULL AND token_number IS NULL AND service_date IS NULL
    AND opening_operation_id IS NULL AND delivery_address IS NULL)
  OR (service_mode = 'takeaway' AND table_id IS NULL AND token_number IS NOT NULL AND token_number BETWEEN 1 AND 9999
    AND service_date IS NOT NULL AND opening_operation_id IS NOT NULL AND delivery_address IS NULL)
  OR (service_mode = 'delivery' AND table_id IS NULL AND token_number IS NOT NULL AND token_number BETWEEN 1 AND 9999
    AND service_date IS NOT NULL AND opening_operation_id IS NOT NULL
    AND delivery_address IS NOT NULL AND char_length(btrim(delivery_address)) BETWEEN 5 AND 300)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_token_per_day
  ON public.dining_sessions(tenant_id, outlet_id, service_date, token_number)
  WHERE service_mode = 'delivery';
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_opening_operation
  ON public.dining_sessions(tenant_id, outlet_id, opened_by, opening_operation_id)
  WHERE service_mode = 'delivery';
CREATE INDEX IF NOT EXISTS idx_delivery_open
  ON public.dining_sessions(tenant_id, outlet_id, opened_at)
  WHERE service_mode = 'delivery' AND closed_at IS NULL;

-- Keep the takeaway identity trigger, and also freeze a delivery address's service identity.
DROP TRIGGER IF EXISTS immutable_dining_service_identity ON public.dining_sessions;
CREATE TRIGGER immutable_dining_service_identity BEFORE UPDATE ON public.dining_sessions
 FOR EACH ROW WHEN (OLD.service_mode IS DISTINCT FROM NEW.service_mode
  OR OLD.token_number IS DISTINCT FROM NEW.token_number
  OR OLD.service_date IS DISTINCT FROM NEW.service_date
  OR OLD.opening_operation_id IS DISTINCT FROM NEW.opening_operation_id
  OR (OLD.service_mode IN ('takeaway', 'delivery') AND NEW.table_id IS NOT NULL))
 EXECUTE FUNCTION public.protect_dining_service_identity();

CREATE OR REPLACE FUNCTION public.reject_takeaway_table_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.dining_sessions s WHERE s.id = NEW.session_id AND s.service_mode IN ('takeaway', 'delivery')) THEN
  RAISE EXCEPTION 'Takeaway and delivery sessions cannot be assigned a table' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

ALTER TABLE public.restaurant_orders DROP CONSTRAINT IF EXISTS restaurant_orders_order_type_check;
ALTER TABLE public.restaurant_orders
  ADD CONSTRAINT restaurant_orders_order_type_check CHECK (order_type IN ('dine-in', 'takeaway', 'delivery'));

-- Receipt settings: customer and delivery address print when these are on.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS receipt_show_customer boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS receipt_show_delivery_address boolean NOT NULL DEFAULT true;

-- Copy of the delivery address on the bill, taken when the bill is issued.
ALTER TABLE public.restaurant_bills
  ADD COLUMN IF NOT EXISTS delivery_address text
    CHECK (delivery_address IS NULL OR char_length(btrim(delivery_address)) BETWEEN 5 AND 300);

CREATE OR REPLACE FUNCTION hospitality_private.copy_bill_customer()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $copy$
DECLARE
    visit uuid := NEW.session_id;
BEGIN
    IF visit IS NULL AND NEW.order_id IS NOT NULL THEN
        SELECT o.session_id INTO visit FROM public.restaurant_orders o
        WHERE o.id = NEW.order_id AND o.tenant_id = NEW.tenant_id AND o.outlet_id = NEW.outlet_id;
    END IF;
    SELECT rc.id, rc.display_name, rc.phone INTO NEW.customer_id, NEW.customer_name, NEW.customer_phone
    FROM public.dining_session_customers sc
    JOIN public.restaurant_customers rc ON rc.id = sc.customer_id AND rc.tenant_id = sc.tenant_id
    WHERE sc.session_id = visit AND sc.tenant_id = NEW.tenant_id AND sc.outlet_id = NEW.outlet_id;
    SELECT s.delivery_address INTO NEW.delivery_address
    FROM public.dining_sessions s
    WHERE s.id = visit AND s.tenant_id = NEW.tenant_id AND s.outlet_id = NEW.outlet_id;
    RETURN NEW;
END;
$copy$;

-- Takeaway and delivery have no table assignment. Session billing treated that as unmapped and refused the bill.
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
  WHERE o.session_id = visit AND o.status = 'confirmed' AND (k.status <> 'served' OR k.order_version <> o.version))
 THEN 'unserved'
 END
$$;

CREATE OR REPLACE FUNCTION public.settle_session(t uuid, outlet uuid, visit uuid, invoice uuid, expected bigint, actor uuid, op uuid)
RETURNS public.session_settlements LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE result public.session_settlements; versions jsonb;
BEGIN
 PERFORM 1 FROM public.dining_sessions WHERE id = visit AND tenant_id = t AND outlet_id = outlet
  AND billing_mode = 'session' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO result FROM public.session_settlements
 WHERE tenant_id = t AND outlet_id = outlet AND operation_id = op;
 IF FOUND THEN
  IF (result.session_id, result.bill_id, result.bill_version, result.actor_id)
    IS DISTINCT FROM (visit, invoice, expected, actor) THEN RETURN NULL; END IF;
  RETURN result;
 END IF;
 IF NOT EXISTS(SELECT FROM public.dining_sessions WHERE id = visit AND closed_at IS NULL)
  OR (
    NOT EXISTS(SELECT FROM public.dining_session_table_assignments WHERE session_id = visit AND released_at IS NULL)
    AND NOT EXISTS(SELECT FROM public.dining_sessions WHERE id = visit AND service_mode IN ('takeaway', 'delivery'))
  )
  OR EXISTS(SELECT FROM public.session_settlements WHERE session_id = visit) THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.restaurant_orders WHERE session_id = visit ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.restaurant_bills WHERE id = invoice AND session_id = visit FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.restaurant_bill_payments WHERE bill_id = invoice ORDER BY resulting_bill_version FOR UPDATE;
 PERFORM 1 FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id = k.order_id
  WHERE o.session_id = visit ORDER BY k.id FOR UPDATE OF k;
 IF NOT public.session_payment_verified(visit, invoice, expected, false) THEN RETURN NULL; END IF;

 WITH changed AS (
  UPDATE public.restaurant_orders SET status = 'completed', version = version + 1, updated_at = now()
  WHERE session_id = visit AND status = 'confirmed' RETURNING id, version
 ), events AS (
  INSERT INTO public.restaurant_order_events(order_id, tenant_id, outlet_id, version, event_type, actor_id)
  SELECT id, t, outlet, version, 'completed', actor FROM changed RETURNING order_id, version
 )
 SELECT jsonb_agg(jsonb_build_object('OrderId', order_id, 'Version', version) ORDER BY order_id)
 INTO versions FROM events;
 IF jsonb_array_length(versions) IS DISTINCT FROM (SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id = invoice)
 THEN RAISE EXCEPTION 'Incomplete settlement' USING ERRCODE = '40001'; END IF;
 INSERT INTO public.session_settlements(session_id, bill_id, tenant_id, outlet_id, operation_id, actor_id, bill_version, orders)
 VALUES(visit, invoice, t, outlet, op, actor, expected, versions) RETURNING * INTO result;
 RETURN result;
END $$;
