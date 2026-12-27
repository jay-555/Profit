-- Candidate only; apply after Phase 9 foundation in reviewed transaction.
ALTER TABLE public.restaurant_order_items ADD CONSTRAINT uq_kot_order_item_scope UNIQUE(id,order_id,outlet_id,tenant_id);
CREATE TABLE public.restaurant_kot_tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, order_id uuid NOT NULL,
 dispatch_id uuid NOT NULL, order_version bigint NOT NULL CHECK(order_version>=0),
 station_id uuid NOT NULL, station_name text NOT NULL CHECK(btrim(station_name)<>''),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','preparing','ready','served')),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_id,station_id), UNIQUE(id,order_id,outlet_id,tenant_id),
 FOREIGN KEY(order_id,outlet_id,tenant_id) REFERENCES public.restaurant_orders(id,outlet_id,tenant_id) ON DELETE RESTRICT
);
-- Station identity is a historical snapshot; routing validates current scope at dispatch.
CREATE INDEX idx_kot_queue ON public.restaurant_kot_tickets(tenant_id,outlet_id,status,created_at);
CREATE TABLE public.restaurant_kot_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_id uuid NOT NULL, order_id uuid NOT NULL, order_item_id uuid NOT NULL UNIQUE,
 tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 item_name text NOT NULL CHECK(btrim(item_name)<>''), variant_name text,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 notes text CHECK(char_length(notes)<=500),
 modifiers jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(modifiers)='array'),
 FOREIGN KEY(ticket_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_kot_tickets(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT,
 FOREIGN KEY(order_item_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_order_items(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_kot_lines_ticket ON public.restaurant_kot_lines(ticket_id);
CREATE TABLE public.restaurant_kot_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_id uuid NOT NULL, order_id uuid NOT NULL, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL,
 version bigint NOT NULL CHECK(version>=0), event_type text NOT NULL CHECK(event_type IN ('queued','preparing','ready','served')),
 actor_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(ticket_id,version),
 FOREIGN KEY(ticket_id,order_id,outlet_id,tenant_id) REFERENCES public.restaurant_kot_tickets(id,order_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
ALTER TABLE public.restaurant_kot_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_kot_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_kot_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_kot_tickets,public.restaurant_kot_lines,public.restaurant_kot_events FROM PUBLIC,anon,authenticated;

-- Its alerts reach staff when the notifications update is already in.
DO $notify$
BEGIN
    IF to_regprocedure('hospitality_private.attach_notifications()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_notifications();
    END IF;
END;
$notify$;
