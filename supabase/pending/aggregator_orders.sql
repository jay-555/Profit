-- Rehearsal only. Apply after open_items in one transaction.
-- Aggregator orders from Swiggy and Zomato sit in a channel queue until staff accept or reject them.
-- Accepted orders reuse the delivery visit. Channel, external order id and status are stored on the
-- queue row and copied onto the dining session. This file does not connect to a live aggregator.

ALTER TABLE public.dining_sessions
  ADD COLUMN IF NOT EXISTS channel text
    CHECK (channel IS NULL OR channel IN ('swiggy', 'zomato')),
  ADD COLUMN IF NOT EXISTS external_order_id text
    CHECK (external_order_id IS NULL OR (char_length(btrim(external_order_id)) BETWEEN 1 AND 80
      AND external_order_id !~ '[\x00-\x1f\x7f]')),
  ADD COLUMN IF NOT EXISTS channel_status text
    CHECK (channel_status IS NULL OR channel_status IN ('received', 'accepted', 'rejected', 'ready_for_pickup'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_dining_sessions_channel_external
  ON public.dining_sessions(tenant_id, outlet_id, channel, external_order_id)
  WHERE channel IS NOT NULL AND external_order_id IS NOT NULL;

COMMENT ON COLUMN public.dining_sessions.channel IS 'Swiggy or Zomato when this visit came from an aggregator. Null for in-house orders.';
COMMENT ON COLUMN public.dining_sessions.external_order_id IS 'Order id from the aggregator. Null for in-house orders.';
COMMENT ON COLUMN public.dining_sessions.channel_status IS 'Aggregator lifecycle: received, accepted, rejected, or ready_for_pickup.';

CREATE TABLE IF NOT EXISTS public.restaurant_channel_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('swiggy', 'zomato')),
  external_order_id text NOT NULL CHECK (char_length(btrim(external_order_id)) BETWEEN 1 AND 80
    AND external_order_id !~ '[\x00-\x1f\x7f]'),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'accepted', 'rejected', 'ready_for_pickup')),
  adapter text NOT NULL DEFAULT 'simulated' CHECK (adapter IN ('simulated')),
  session_id uuid,
  customer_name text NOT NULL CHECK (char_length(btrim(customer_name)) BETWEEN 1 AND 120),
  customer_phone text NOT NULL CHECK (char_length(btrim(customer_phone)) BETWEEN 8 AND 20),
  delivery_address text NOT NULL CHECK (char_length(btrim(delivery_address)) BETWEEN 5 AND 300),
  reject_reason text CHECK (reject_reason IS NULL OR char_length(btrim(reject_reason)) BETWEEN 1 AND 300),
  received_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  rejected_at timestamptz,
  ready_at timestamptz,
  UNIQUE (tenant_id, outlet_id, channel, external_order_id),
  UNIQUE (id, outlet_id, tenant_id),
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (session_id, outlet_id, tenant_id) REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_channel_orders_queue
  ON public.restaurant_channel_orders(tenant_id, outlet_id, received_at DESC)
  WHERE status IN ('received', 'accepted', 'ready_for_pickup');

CREATE TABLE IF NOT EXISTS public.restaurant_channel_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_order_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  external_name text NOT NULL CHECK (char_length(btrim(external_name)) BETWEEN 1 AND 200),
  external_code text CHECK (external_code IS NULL OR char_length(btrim(external_code)) BETWEEN 1 AND 40),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price BETWEEN 0 AND 99999999.99),
  menu_item_id uuid,
  mapped boolean NOT NULL DEFAULT false,
  UNIQUE (id, outlet_id, tenant_id),
  FOREIGN KEY (channel_order_id, outlet_id, tenant_id)
    REFERENCES public.restaurant_channel_orders(id, outlet_id, tenant_id) ON DELETE RESTRICT,
  CHECK ((mapped AND menu_item_id IS NOT NULL) OR (NOT mapped AND menu_item_id IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_channel_order_items_order
  ON public.restaurant_channel_order_items(channel_order_id);

CREATE TABLE IF NOT EXISTS public.restaurant_channel_item_maps (
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('swiggy', 'zomato')),
  external_name text NOT NULL CHECK (char_length(btrim(external_name)) BETWEEN 1 AND 200),
  menu_item_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, outlet_id, channel, external_name),
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.restaurant_channel_sync_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  channel_order_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('accept', 'reject', 'ready_for_pickup')),
  adapter text NOT NULL DEFAULT 'simulated',
  succeeded boolean NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (channel_order_id, outlet_id, tenant_id)
    REFERENCES public.restaurant_channel_orders(id, outlet_id, tenant_id) ON DELETE RESTRICT
);

ALTER TABLE public.restaurant_channel_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_channel_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_channel_item_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_channel_sync_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_channel_orders, public.restaurant_channel_order_items,
  public.restaurant_channel_item_maps, public.restaurant_channel_sync_log
  FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.restaurant_channel_orders IS 'Incoming Swiggy and Zomato orders. The simulated adapter writes here until a live provider is chosen.';
COMMENT ON TABLE public.restaurant_channel_order_items IS 'Aggregator lines. Unmapped items stay on the order with mapped = false.';
COMMENT ON TABLE public.restaurant_channel_item_maps IS 'Saved outlet mapping from an aggregator item name to a menu dish.';
COMMENT ON TABLE public.restaurant_channel_sync_log IS 'Accept, reject and ready-for-pickup calls recorded by the channel adapter.';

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
