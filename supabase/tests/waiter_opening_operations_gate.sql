DO $$
BEGIN
  IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
    RAISE EXCEPTION 'Dedicated disposable database required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.waiter_opening_operations'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Opening receipts require RLS';
  END IF;
  IF has_table_privilege('anon','public.waiter_opening_operations','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated','public.waiter_opening_operations','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Client opening receipt access forbidden';
  END IF;
END $$;
