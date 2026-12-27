-- Rehearsal only. Apply after aggregator_orders in one transaction.
-- QR ordering at the table. Each table has one active QR code. A guest order waits in
-- guest_order_requests until staff accept it, and only then becomes a normal order and KOT.

CREATE TABLE IF NOT EXISTS public.outlet_qr_settings (
  outlet_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.dining_table_qr_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  table_id uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{22}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (table_id, outlet_id) REFERENCES public.dining_tables(id, outlet_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dining_table_qr_codes_active
  ON public.dining_table_qr_codes(table_id) WHERE replaced_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dining_table_qr_codes_outlet
  ON public.dining_table_qr_codes(tenant_id, outlet_id) WHERE replaced_at IS NULL;

CREATE TABLE IF NOT EXISTS public.guest_order_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  table_id uuid REFERENCES public.dining_tables(id) ON DELETE SET NULL,
  table_label text NOT NULL CHECK (char_length(btrim(table_label)) BETWEEN 1 AND 40),
  session_id uuid,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'declined', 'expired')),
  guest_key_hash text NOT NULL CHECK (guest_key_hash ~ '^[0-9a-f]{64}$'),
  expected_subtotal numeric(12,2) NOT NULL CHECK (expected_subtotal >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  decline_reason text CHECK (decline_reason IS NULL OR char_length(btrim(decline_reason)) BETWEEN 1 AND 300),
  order_id uuid,
  UNIQUE (id, outlet_id, tenant_id),
  FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (session_id, outlet_id, tenant_id) REFERENCES public.dining_sessions(id, outlet_id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (order_id, outlet_id, tenant_id) REFERENCES public.restaurant_orders(id, outlet_id, tenant_id) ON DELETE RESTRICT,
  CHECK (expires_at > created_at),
  CHECK (status NOT IN ('accepted', 'declined') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK ((status = 'accepted') = (order_id IS NOT NULL)),
  CHECK (status <> 'accepted' OR session_id IS NOT NULL),
  CHECK ((status = 'declined') = (decline_reason IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_guest_order_requests_waiting
  ON public.guest_order_requests(tenant_id, outlet_id, created_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_guest_order_requests_table
  ON public.guest_order_requests(table_id) WHERE status = 'waiting';

CREATE TABLE IF NOT EXISTS public.guest_order_request_items (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0),
  menu_item_id uuid NOT NULL,
  variant_id uuid,
  modifier_option_ids uuid[] NOT NULL DEFAULT '{}',
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 200),
  item_name text NOT NULL CHECK (char_length(btrim(item_name)) BETWEEN 1 AND 200),
  variant_name text,
  option_names text[] NOT NULL DEFAULT '{}',
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (request_id, line_number),
  FOREIGN KEY (request_id, outlet_id, tenant_id)
    REFERENCES public.guest_order_requests(id, outlet_id, tenant_id) ON DELETE CASCADE
);

-- Only the API reads and writes these tables.
ALTER TABLE public.outlet_qr_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dining_table_qr_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_order_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_order_request_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlet_qr_settings, public.dining_table_qr_codes,
  public.guest_order_requests, public.guest_order_request_items
  FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.outlet_qr_settings IS 'Whether guests can order from the QR codes at this outlet. Off until an owner turns it on.';
COMMENT ON TABLE public.dining_table_qr_codes IS 'QR code token for each table. A replaced code stays here with replaced_at set and no longer works.';
COMMENT ON TABLE public.guest_order_requests IS 'Orders sent by guests from a table QR code. They reach the kitchen only after staff accept them.';
COMMENT ON COLUMN public.guest_order_requests.session_id IS 'Table visit that was open when the guest ordered, or the visit the order joined once accepted.';
COMMENT ON COLUMN public.guest_order_requests.guest_key_hash IS 'SHA-256 of the secret kept on the guest phone. Only that phone can read the order status.';
COMMENT ON TABLE public.guest_order_request_items IS 'Dishes in a guest order, with the names and prices the guest saw. unit_price includes add-ons.';

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;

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
