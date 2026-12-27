-- Candidate only. Requires verified Phase 8 assignment cutover. Apply in one transaction.
CREATE TABLE public.restaurant_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 session_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','cancelled','completed')),
 currency text NOT NULL DEFAULT 'INR' CHECK(currency ~ '^[A-Z]{3}$'),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,outlet_id,tenant_id),
 FOREIGN KEY(session_id,outlet_id,tenant_id) REFERENCES public.dining_sessions(id,outlet_id,tenant_id) ON DELETE RESTRICT,
 CHECK(updated_at>=created_at)
);
CREATE INDEX idx_restaurant_orders_session ON public.restaurant_orders(session_id,created_at);
CREATE INDEX idx_restaurant_orders_scope ON public.restaurant_orders(tenant_id,outlet_id,status,created_at);
CREATE TABLE public.restaurant_order_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 -- Historical source identifiers, deliberately not catalog FKs: catalog deletion must not erase history.
 menu_item_id uuid NOT NULL,
 variant_id uuid,
 item_name text NOT NULL CHECK(char_length(btrim(item_name)) BETWEEN 1 AND 200),
 variant_name text,
 tax_category text NOT NULL CHECK(btrim(tax_category)<>''),
 unit_price numeric(10,2) NOT NULL CHECK(unit_price BETWEEN 0 AND 99999999.99),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 notes text CHECK(char_length(notes)<=500),
 UNIQUE(id,outlet_id,tenant_id),
 FOREIGN KEY(order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT,
 CHECK((variant_id IS NULL AND variant_name IS NULL) OR (variant_id IS NOT NULL AND variant_name IS NOT NULL AND btrim(variant_name)<>''))
);
CREATE INDEX idx_restaurant_order_items_order ON public.restaurant_order_items(order_id);
CREATE TABLE public.restaurant_order_item_modifiers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_item_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 modifier_option_id uuid NOT NULL,
 group_name text NOT NULL CHECK(btrim(group_name)<>''),
 option_name text NOT NULL CHECK(btrim(option_name)<>''),
 unit_price numeric(10,2) NOT NULL CHECK(unit_price BETWEEN 0 AND 99999999.99),
 UNIQUE(order_item_id,modifier_option_id),
 FOREIGN KEY(order_item_id,outlet_id,tenant_id) REFERENCES public.restaurant_order_items(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE TABLE public.restaurant_order_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 version bigint NOT NULL CHECK(version>=0),
 event_type text NOT NULL CHECK(event_type IN ('created','edited','confirmed','cancelled','completed')),
 actor_id uuid NOT NULL,
 reason text CHECK(char_length(reason)<=500),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_id,version),
 FOREIGN KEY(order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
ALTER TABLE public.restaurant_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_item_modifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_orders,public.restaurant_order_items,public.restaurant_order_item_modifiers,public.restaurant_order_events FROM PUBLIC,anon,authenticated;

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
