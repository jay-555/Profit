-- Candidate only; apply after live_dining_foundation and coordinated repository cutover.
-- Do not run against a serving application. Existing history is backfilled from single-table sessions.
ALTER TABLE public.dining_sessions ADD CONSTRAINT uq_dining_session_scope UNIQUE (id,outlet_id,tenant_id);
CREATE TABLE public.dining_session_table_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL,
 table_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 assigned_at timestamptz NOT NULL DEFAULT now(),
 assigned_by uuid NOT NULL,
 released_at timestamptz,
 released_by uuid,
 CHECK ((released_at IS NULL AND released_by IS NULL) OR
        (released_at IS NOT NULL AND released_at >= assigned_at AND released_by IS NOT NULL)),
 FOREIGN KEY (session_id,outlet_id,tenant_id) REFERENCES public.dining_sessions(id,outlet_id,tenant_id) ON DELETE RESTRICT,
 FOREIGN KEY (table_id,outlet_id,tenant_id) REFERENCES public.live_dining_tables(table_id,outlet_id,tenant_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_active_dining_table_assignment ON public.dining_session_table_assignments(table_id) WHERE released_at IS NULL;
CREATE INDEX idx_dining_assignment_session ON public.dining_session_table_assignments(session_id,assigned_at);
CREATE INDEX idx_dining_assignment_scope ON public.dining_session_table_assignments(tenant_id,outlet_id);
ALTER TABLE public.dining_session_table_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dining_session_table_assignments FROM PUBLIC, anon, authenticated;
INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_at,assigned_by,released_at,released_by)
SELECT id,table_id,tenant_id,outlet_id,opened_at,opened_by,closed_at,closed_by FROM public.dining_sessions;
-- Keep legacy table_id and its unique index until repository cutover is verified.
-- Assignment rows become authoritative only after all readers/writers are migrated.

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;
