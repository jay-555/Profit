-- Disposable check: unsplit visits still reject a second bill; split children can share a session.
DO $gate$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='restaurant_bills' AND column_name='superseded_at') THEN
  RAISE EXCEPTION 'split_bills.sql is not applied';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_bills'::regclass AND conname='restaurant_bills_session_id_key') THEN
  RAISE EXCEPTION 'One-bill session unique constraint is still in place';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE indexname='one_active_unsplit_session_bill') THEN
  RAISE EXCEPTION 'Active unsplit bill uniqueness is missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_bill_orders'::regclass AND contype='p'
   AND pg_get_constraintdef(oid) LIKE '%bill_id, order_id%') THEN
  RAISE EXCEPTION 'Bill coverage is still one bill per order';
 END IF;
END
$gate$;
