-- Rehearsal only. Apply after payment_recording_foundation in one transaction.
ALTER TABLE public.dining_sessions
 ADD COLUMN billing_mode text NOT NULL DEFAULT 'legacy' CHECK (billing_mode IN ('legacy','session')),
 ADD UNIQUE (id,outlet_id,tenant_id,billing_mode);

CREATE FUNCTION public.protect_billing_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Billing identity is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_billing_mode BEFORE UPDATE ON public.dining_sessions
 FOR EACH ROW WHEN (OLD.billing_mode IS DISTINCT FROM NEW.billing_mode)
 EXECUTE FUNCTION public.protect_billing_identity();

CREATE TABLE public.session_bill_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, session_id uuid NOT NULL,
 billing_mode text NOT NULL DEFAULT 'session' CHECK (billing_mode='session'),
 operation_id uuid NOT NULL, requested_by uuid NOT NULL,
 revision text NOT NULL CHECK (btrim(revision)<>''),
 requested_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','invalidated','issued')),
 UNIQUE (tenant_id,outlet_id,operation_id),
 UNIQUE (id,session_id,outlet_id,tenant_id),
 FOREIGN KEY (session_id,outlet_id,tenant_id,billing_mode)
 REFERENCES public.dining_sessions(id,outlet_id,tenant_id,billing_mode)
);
CREATE UNIQUE INDEX one_pending_bill_request ON public.session_bill_requests(session_id) WHERE status='pending';
CREATE INDEX session_request_queue ON public.session_bill_requests(tenant_id,outlet_id,status,requested_at,id);

-- The two mutually exclusive header shapes keep legacy writes unchanged.
ALTER TABLE public.restaurant_bills
 ALTER COLUMN order_id DROP NOT NULL, ALTER COLUMN order_version DROP NOT NULL,
 ADD COLUMN session_id uuid UNIQUE, ADD COLUMN request_id uuid,
 ADD CHECK ((session_id IS NULL AND request_id IS NULL AND order_id IS NOT NULL AND order_version IS NOT NULL)
         OR (session_id IS NOT NULL AND request_id IS NOT NULL AND order_id IS NULL AND order_version IS NULL)),
 ADD FOREIGN KEY (request_id,session_id,outlet_id,tenant_id)
 REFERENCES public.session_bill_requests(id,session_id,outlet_id,tenant_id);
CREATE TRIGGER immutable_bill_scope BEFORE UPDATE ON public.restaurant_bills
 FOR EACH ROW WHEN ((OLD.order_id,OLD.order_version,OLD.session_id,OLD.request_id)
 IS DISTINCT FROM (NEW.order_id,NEW.order_version,NEW.session_id,NEW.request_id))
 EXECUTE FUNCTION public.protect_billing_identity();

CREATE TABLE public.restaurant_bill_orders (
 bill_id uuid NOT NULL, order_id uuid PRIMARY KEY, order_version bigint NOT NULL CHECK(order_version>=0),
 outlet_id uuid NOT NULL, tenant_id uuid NOT NULL,
 UNIQUE(bill_id,order_id,outlet_id,tenant_id),
 FOREIGN KEY(bill_id,outlet_id,tenant_id) REFERENCES public.restaurant_bills(id,outlet_id,tenant_id),
 FOREIGN KEY(order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id)
);
INSERT INTO public.restaurant_bill_orders(bill_id,order_id,order_version,outlet_id,tenant_id)
 SELECT id,order_id,order_version,outlet_id,tenant_id FROM public.restaurant_bills;

-- Resolve the original generated FK name even on servers that truncate identifiers.
DO $transition$
DECLARE old_fk name;
BEGIN
 SELECT conname INTO STRICT old_fk FROM pg_constraint
 WHERE conrelid='public.restaurant_bill_lines'::regclass AND contype='f'
 AND confrelid='public.restaurant_bills'::regclass;
 EXECUTE format('ALTER TABLE public.restaurant_bill_lines DROP CONSTRAINT %I',old_fk);
END $transition$;
ALTER TABLE public.restaurant_bill_lines ADD FOREIGN KEY(bill_id,order_id,outlet_id,tenant_id)
 REFERENCES public.restaurant_bill_orders(bill_id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT;

-- Serialize order admission and issue on the same visit. A write also forces
-- stale repeatable-read writers to retry instead of missing a new round.
ALTER TABLE public.dining_sessions ADD COLUMN billing_revision bigint NOT NULL DEFAULT 0;
CREATE FUNCTION public.guard_session_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.session_id IS DISTINCT FROM NEW.session_id THEN
  RAISE EXCEPTION 'Order session is immutable' USING ERRCODE='23514';
 END IF;
 UPDATE public.dining_sessions SET billing_revision=billing_revision+1
 WHERE id=NEW.session_id AND billing_mode='session';
 IF FOUND THEN
  IF EXISTS(SELECT FROM public.restaurant_bills WHERE session_id=NEW.session_id) THEN
   RAISE EXCEPTION 'Session already invoiced' USING ERRCODE='23514';
  END IF;
  UPDATE public.session_bill_requests SET status='invalidated'
   WHERE session_id=NEW.session_id AND status='pending';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_session_order BEFORE INSERT OR UPDATE OF session_id ON public.restaurant_orders
 FOR EACH ROW EXECUTE FUNCTION public.guard_session_order();

CREATE FUNCTION public.capture_bill_orders() RETURNS trigger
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
  UPDATE public.session_bill_requests SET status='issued'
   WHERE id=NEW.request_id AND session_id=NEW.session_id AND status='pending';
  IF NOT FOUND OR EXISTS(SELECT FROM public.restaurant_orders WHERE session_id=NEW.session_id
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
CREATE TRIGGER capture_bill_orders AFTER INSERT ON public.restaurant_bills
 FOR EACH ROW EXECUTE FUNCTION public.capture_bill_orders();

CREATE FUNCTION public.check_bill_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (
  SELECT FROM public.restaurant_bills b JOIN public.restaurant_orders o ON o.id=NEW.order_id
  WHERE b.id=NEW.bill_id AND
   ((b.order_id=o.id AND b.order_version=NEW.order_version) OR
    (b.session_id=o.session_id AND o.version=NEW.order_version AND o.status='confirmed'))
 ) THEN RAISE EXCEPTION 'Order outside invoice scope' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_bill_order BEFORE INSERT ON public.restaurant_bill_orders
 FOR EACH ROW EXECUTE FUNCTION public.check_bill_order();
CREATE TRIGGER immutable_bill_orders BEFORE UPDATE OR DELETE ON public.restaurant_bill_orders
 FOR EACH ROW EXECUTE FUNCTION public.protect_billing_identity();

ALTER TABLE public.restaurant_bill_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_bill_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_bill_orders,public.session_bill_requests FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.protect_billing_identity(),public.guard_session_order(),
 public.capture_bill_orders(),public.check_bill_order() FROM PUBLIC,anon,authenticated;

-- Each device retains its own replay key even when several devices join one request.
CREATE TABLE public.session_bill_request_receipts (
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, operation_id uuid NOT NULL,
 actor_id uuid NOT NULL, request_id uuid NOT NULL, session_id uuid NOT NULL,
 initial_state text NOT NULL CHECK(initial_state IN ('ready','waiting')),
 PRIMARY KEY(tenant_id,outlet_id,operation_id),
 FOREIGN KEY(request_id,session_id,outlet_id,tenant_id)
 REFERENCES public.session_bill_requests(id,session_id,outlet_id,tenant_id)
);
CREATE INDEX bill_receipts_request ON public.session_bill_request_receipts(request_id);
ALTER TABLE public.session_bill_request_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_bill_request_receipts FROM PUBLIC,anon,authenticated;

-- Repository edits advance the owning order's version in the same transaction.
CREATE FUNCTION public.invalidate_round_request() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 UPDATE public.session_bill_requests SET status='invalidated'
 WHERE session_id=NEW.session_id AND status='pending';
 RETURN NEW;
END $$;
CREATE TRIGGER invalidate_round_request AFTER UPDATE ON public.restaurant_orders
 FOR EACH ROW WHEN ((OLD.version,OLD.status) IS DISTINCT FROM (NEW.version,NEW.status))
 EXECUTE FUNCTION public.invalidate_round_request();

CREATE FUNCTION public.bill_request_blocker(visit uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE
 WHEN NOT EXISTS(SELECT FROM public.dining_session_table_assignments WHERE session_id=visit AND released_at IS NULL)
 THEN 'unmapped_session'
 WHEN EXISTS(SELECT FROM public.restaurant_orders WHERE session_id=visit AND status='draft')
 THEN 'draft'
 WHEN NOT EXISTS(SELECT FROM public.restaurant_orders WHERE session_id=visit AND status='confirmed')
 THEN 'empty'
 WHEN EXISTS(
  SELECT FROM public.restaurant_orders o
  LEFT JOIN public.restaurant_order_items i ON i.order_id=o.id
  LEFT JOIN public.restaurant_kot_lines l ON l.order_item_id=i.id AND l.order_id=o.id
  WHERE o.session_id=visit AND o.status='confirmed' AND l.ticket_id IS NULL)
 THEN 'missing_ticket'
 WHEN EXISTS(
  SELECT FROM public.restaurant_orders o JOIN public.restaurant_kot_tickets k ON k.order_id=o.id
  WHERE o.session_id=visit AND o.status='confirmed' AND (k.status<>'served' OR k.order_version<>o.version))
 THEN 'unserved'
 END
$$;
REVOKE ALL ON FUNCTION public.invalidate_round_request(),public.bill_request_blocker(uuid)
 FROM PUBLIC,anon,authenticated;
