-- Disposable rehearsal gate for item_cancellations.sql. Structure and privilege checks; behaviour is covered by the backend integration fixtures.
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_order_items' AND column_name='voided_at') THEN
  RAISE EXCEPTION 'voided_at missing'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.restaurant_order_item_cancellations'::regclass) THEN
  RAISE EXCEPTION 'cancellations must have row level security'; END IF;
 IF has_table_privilege('anon','public.restaurant_order_item_cancellations','SELECT')
    OR has_table_privilege('authenticated','public.restaurant_order_item_cancellations','SELECT,INSERT,UPDATE,DELETE') THEN
  RAISE EXCEPTION 'cancellations must be backend only'; END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.restaurant_order_item_cancellations'::regclass AND tgname='immutable_item_cancellations') THEN
  RAISE EXCEPTION 'cancellations must be immutable'; END IF;
 IF position('voided_at' IN pg_get_functiondef('public.session_payment_verified(uuid,uuid,bigint,boolean)'::regprocedure))=0 THEN
  RAISE EXCEPTION 'payment check must skip voided items'; END IF;
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.restaurant_order_item_cancellations'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%other%' AND pg_get_constraintdef(oid) LIKE '%note%') THEN
  RAISE EXCEPTION 'reason other must need a note'; END IF;
END $$;
