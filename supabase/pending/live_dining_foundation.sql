-- Review candidate only. Requires verified dining outlet integrity migration.
-- Execute as one transaction in an isolated database after prerequisite checks.
ALTER TABLE public.outlets ADD CONSTRAINT uq_live_outlet_tenant UNIQUE (id, tenant_id);
ALTER TABLE public.dining_tables ADD CONSTRAINT uq_live_table_outlet UNIQUE (id, outlet_id);
CREATE TABLE public.live_dining_tables (
 table_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','cleaning')),
 version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (table_id, outlet_id, tenant_id),
 FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE RESTRICT,
 FOREIGN KEY (table_id, outlet_id) REFERENCES public.dining_tables(id, outlet_id) ON DELETE RESTRICT
);
CREATE INDEX idx_live_dining_scope ON public.live_dining_tables(tenant_id,outlet_id);
CREATE TABLE public.dining_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 table_id uuid NOT NULL,
 guest_count integer NOT NULL CHECK (guest_count BETWEEN 1 AND 99),
 opened_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 opened_by uuid NOT NULL,
 closed_by uuid,
 CHECK ((closed_at IS NULL AND closed_by IS NULL) OR (closed_at >= opened_at AND closed_by IS NOT NULL AND closed_at IS NOT NULL)),
 FOREIGN KEY (table_id,outlet_id,tenant_id) REFERENCES public.live_dining_tables(table_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_dining_session_open_table ON public.dining_sessions(table_id) WHERE closed_at IS NULL;
CREATE INDEX idx_dining_sessions_scope ON public.dining_sessions(tenant_id,outlet_id,opened_at DESC);
ALTER TABLE public.live_dining_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dining_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_dining_tables, public.dining_sessions FROM PUBLIC, anon, authenticated;
-- No client policies or grants. Backend identity and effective grants must be verified.
