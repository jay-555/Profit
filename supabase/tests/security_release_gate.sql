-- Run AFTER pending candidates on disposable database; raises on failed checks.
BEGIN READ ONLY;
DO $$
DECLARE r text; tbl text; priv text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['tenant_members','staff_outlet_assignments'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=tbl AND c.relrowsecurity) THEN
      RAISE EXCEPTION 'Missing RLS table: %',tbl;
    END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH priv IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
        IF has_table_privilege(r,'public.'||tbl,priv) THEN
          RAISE EXCEPTION 'Unexpected effective privilege: % % %',r,tbl,priv;
        END IF;
      END LOOP;
      IF has_any_column_privilege(r,'public.'||tbl,'INSERT') OR has_any_column_privilege(r,'public.'||tbl,'UPDATE') THEN
        RAISE EXCEPTION 'Unexpected column write privilege: % %',r,tbl;
      END IF;
      IF tbl='staff_outlet_assignments' AND (has_table_privilege(r,'public.'||tbl,'SELECT') OR has_any_column_privilege(r,'public.'||tbl,'SELECT')) THEN
        RAISE EXCEPTION 'Unexpected assignment read privilege: %',r;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tenant_members' AND cmd IN ('ALL','INSERT','UPDATE','DELETE')) THEN
    RAISE EXCEPTION 'Unexpected membership write policy';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.is_active AND NOT EXISTS
    (SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=t.id AND m.is_active AND m.role='owner')) THEN
    RAISE EXCEPTION 'Active tenant without active owner';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dining_tables t LEFT JOIN public.dining_areas a ON a.id=t.area_id WHERE a.id IS NULL OR a.outlet_id IS DISTINCT FROM t.outlet_id) THEN
    RAISE EXCEPTION 'Dining outlet mismatch';
  END IF;
END $$;
ROLLBACK;
