-- Disposable check: open items and the role grant exist after open_items.sql.
DO $gate$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 IF EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='public' AND table_name='restaurant_order_items' AND column_name='menu_item_id' AND is_nullable='NO'
 ) THEN
  RAISE EXCEPTION 'restaurant_order_items.menu_item_id is still required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_order_items' AND column_name='is_open_item') THEN
  RAISE EXCEPTION 'open_items.sql is not applied';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_order_items' AND column_name='station_id') THEN
  RAISE EXCEPTION 'Open item station is missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_order_items'::regclass AND conname='restaurant_order_items_open_item_check') THEN
  RAISE EXCEPTION 'Open item check constraint is missing';
 END IF;
 IF EXISTS (
   SELECT 1 FROM public.tenant_roles
   WHERE is_system AND role_key IN ('owner','manager','waiter')
     AND NOT permission_keys @> ARRAY['orders:open_item']
 ) THEN
  RAISE EXCEPTION 'Owner, manager or waiter is missing orders:open_item';
 END IF;
 IF EXISTS (
   SELECT 1 FROM public.tenant_roles
   WHERE is_system AND role_key IN ('cashier','kitchen_staff','accountant','admin','staff','viewer')
     AND permission_keys && ARRAY['orders:open_item']
 ) THEN
  RAISE EXCEPTION 'A role that does not take orders received orders:open_item';
 END IF;
END
$gate$;
