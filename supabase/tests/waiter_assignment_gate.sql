-- Disposable check: waiter assignment and the receipt toggle exist after waiter_assignment.sql.
DO $gate$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='waiter_member_id') THEN
  RAISE EXCEPTION 'waiter_assignment.sql is not applied';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.dining_sessions'::regclass AND conname='dining_sessions_waiter_member_id_fkey') THEN
  RAISE EXCEPTION 'Waiter assignment is missing its staff foreign key';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tenants' AND column_name='receipt_show_waiter') THEN
  RAISE EXCEPTION 'Waiter receipt toggle is missing';
 END IF;
END
$gate$;
