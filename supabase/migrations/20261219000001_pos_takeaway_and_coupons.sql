-- Rehearsal candidate. Do not apply to a hosted database without a populated disposable clone.
-- Dine-in visits keep a required table. Takeaway visits have no table and carry a pickup token.

ALTER TABLE public.dining_sessions
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'dine-in',
  ADD COLUMN IF NOT EXISTS pickup_token text;

ALTER TABLE public.dining_sessions
  ALTER COLUMN table_id DROP NOT NULL;

ALTER TABLE public.dining_sessions
  DROP CONSTRAINT IF EXISTS dining_sessions_kind_check;
ALTER TABLE public.dining_sessions
  ADD CONSTRAINT dining_sessions_kind_check CHECK (kind IN ('dine-in', 'takeaway'));

ALTER TABLE public.dining_sessions
  DROP CONSTRAINT IF EXISTS dining_sessions_kind_table_check;
ALTER TABLE public.dining_sessions
  ADD CONSTRAINT dining_sessions_kind_table_check CHECK (
    (kind = 'dine-in' AND table_id IS NOT NULL AND pickup_token IS NULL)
    OR (kind = 'takeaway' AND table_id IS NULL AND pickup_token IS NOT NULL AND char_length(btrim(pickup_token)) BETWEEN 1 AND 20)
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_open_takeaway_pickup_token
  ON public.dining_sessions (outlet_id, pickup_token)
  WHERE closed_at IS NULL AND kind = 'takeaway';

ALTER TABLE public.restaurant_orders
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine-in';
ALTER TABLE public.restaurant_orders
  DROP CONSTRAINT IF EXISTS restaurant_orders_order_type_check;
ALTER TABLE public.restaurant_orders
  ADD CONSTRAINT restaurant_orders_order_type_check CHECK (order_type IN ('dine-in', 'takeaway'));

CREATE TABLE IF NOT EXISTS public.restaurant_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 2 AND 32),
  kind text NOT NULL CHECK (kind IN ('fixed', 'percentage')),
  value bigint NOT NULL CHECK (value > 0),
  min_subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (min_subtotal_minor >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, code),
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.takeaway_opening_operations (
  operation_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  pickup_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, outlet_id, actor_id, operation_id),
  FOREIGN KEY (session_id, outlet_id, tenant_id) REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE RESTRICT
);

ALTER TABLE public.restaurant_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeaway_opening_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_coupons, public.takeaway_opening_operations FROM PUBLIC, anon, authenticated;
