-- Check exact source preservation, assignment mapping and lifecycle.
DO $gate$
BEGIN
 IF (SELECT count(*) FROM original_sessions)<>2 THEN RAISE EXCEPTION 'Expected populated history fixture'; END IF;
 IF EXISTS((SELECT * FROM original_sessions EXCEPT SELECT * FROM public.dining_sessions) UNION ALL (SELECT * FROM public.dining_sessions EXCEPT SELECT * FROM original_sessions)) THEN
  RAISE EXCEPTION 'Historical sessions changed';
 END IF;
 IF EXISTS((SELECT * FROM original_live EXCEPT SELECT * FROM public.live_dining_tables) UNION ALL (SELECT * FROM public.live_dining_tables EXCEPT SELECT * FROM original_live)) THEN
  RAISE EXCEPTION 'Live table state changed';
 END IF;
 IF (SELECT count(*) FROM public.dining_session_table_assignments)<>2 OR EXISTS(
  SELECT 1 FROM original_sessions s WHERE NOT EXISTS(
   SELECT 1 FROM public.dining_session_table_assignments a WHERE a.session_id=s.id AND a.table_id=s.table_id AND a.tenant_id=s.tenant_id AND a.outlet_id=s.outlet_id
    AND a.assigned_at=s.opened_at AND a.assigned_by=s.opened_by AND a.released_at IS NOT DISTINCT FROM s.closed_at AND a.released_by IS NOT DISTINCT FROM s.closed_by))
 THEN RAISE EXCEPTION 'Historical assignments differ from source'; END IF;
 IF (SELECT count(*) FROM public.dining_session_table_assignments WHERE released_at IS NULL)<>1 THEN RAISE EXCEPTION 'Wrong active assignment count'; END IF;
 IF to_regclass('public.uq_dining_session_open_table') IS NOT NULL THEN RAISE EXCEPTION 'Legacy index not removed'; END IF;
END $gate$;
