-- Disposable check: aggregator queue tables and session channel fields exist after aggregator_orders.sql.
DO $gate$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
  RAISE EXCEPTION 'Disposable database required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='channel') THEN
  RAISE EXCEPTION 'dining_sessions.channel is missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='external_order_id') THEN
  RAISE EXCEPTION 'dining_sessions.external_order_id is missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='channel_status') THEN
  RAISE EXCEPTION 'dining_sessions.channel_status is missing';
 END IF;
 IF to_regclass('public.restaurant_channel_orders') IS NULL
    OR to_regclass('public.restaurant_channel_order_items') IS NULL
    OR to_regclass('public.restaurant_channel_item_maps') IS NULL
    OR to_regclass('public.restaurant_channel_sync_log') IS NULL THEN
  RAISE EXCEPTION 'aggregator_orders.sql is not applied';
 END IF;
 IF EXISTS (
   SELECT 1 FROM pg_class c
   WHERE c.oid IN (
     'public.restaurant_channel_orders'::regclass,
     'public.restaurant_channel_order_items'::regclass,
     'public.restaurant_channel_item_maps'::regclass,
     'public.restaurant_channel_sync_log'::regclass)
     AND NOT c.relrowsecurity
 ) THEN
  RAISE EXCEPTION 'Channel order tables must keep row level security';
 END IF;
END
$gate$;
