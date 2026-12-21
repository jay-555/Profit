-- Candidate only: run in one transaction after all readers/writers are assignment-aware.
-- Maintenance window required; never run alongside the legacy single-table writer.
-- Takeaway sessions (table_id IS NULL) never hold a table assignment and are excluded from the preflight.
LOCK TABLE public.live_dining_tables, public.dining_sessions,
    public.dining_session_table_assignments IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indexrelid = to_regclass('public.uq_active_dining_table_assignment')
          AND i.indrelid = 'public.dining_session_table_assignments'::regclass
          AND i.indisunique AND i.indisvalid AND i.indisready
          AND i.indnkeyatts = 1 AND i.indnatts = 1
          AND pg_get_indexdef(i.indexrelid, 1, true) = 'table_id'
          AND pg_get_expr(i.indpred, i.indrelid) = '(released_at IS NULL)'
    ) THEN
        RAISE EXCEPTION 'Assignment uniqueness prerequisite missing or incompatible';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.dining_sessions s
        WHERE s.closed_at IS NULL AND s.table_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.dining_session_table_assignments a
            WHERE a.session_id=s.id AND a.tenant_id=s.tenant_id
              AND a.outlet_id=s.outlet_id AND a.released_at IS NULL
        )
    ) OR EXISTS (
        SELECT 1 FROM public.dining_session_table_assignments a
        JOIN public.dining_sessions s ON s.id=a.session_id
        JOIN public.live_dining_tables l ON l.table_id=a.table_id
        WHERE a.released_at IS NULL AND (s.closed_at IS NOT NULL OR l.status <> 'occupied')
    ) OR EXISTS (
        SELECT 1 FROM public.live_dining_tables l
        WHERE l.status='occupied' AND NOT EXISTS (
            SELECT 1 FROM public.dining_session_table_assignments a
            WHERE a.table_id=l.table_id AND a.released_at IS NULL
        )
    ) THEN
        RAISE EXCEPTION 'Assignment lifecycle preflight failed';
    END IF;
END $$;

DROP INDEX public.uq_dining_session_open_table;
-- Retain dining_sessions.table_id and all historical rows.
