-- Rehearsal only. Apply after takeaway_sessions (and the CRM candidates) in one transaction.
-- Takeaway itself comes from takeaway_sessions.sql (dining_sessions.service_mode / token_number).
-- This adds the POS order type on each order and outlet coupons for the bill panel.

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

ALTER TABLE public.restaurant_coupons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_coupons FROM PUBLIC, anon, authenticated;

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;
