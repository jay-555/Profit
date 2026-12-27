-- Step 3 of 3. Read only: run in the Supabase SQL editor after the notifications update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('the alert tables are there', to_regclass('hospitality_private.notification') IS NOT NULL
      AND to_regclass('hospitality_private.notification_read') IS NOT NULL
      AND to_regclass('hospitality_private.notification_preference') IS NOT NULL),
  ('every part of the app that is set up raises its alerts', NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['guest_order_requests', 'restaurant_channel_orders', 'restaurant_kot_events',
          'restaurant_order_item_cancellations', 'restaurant_order_events', 'session_bill_requests',
          'restaurant_financial_corrections', 'restaurant_payment_refunds', 'restaurant_payment_attempts',
          'dining_sessions', 'outlet_inventory_balances']) AS t(name)
      WHERE to_regclass('public.' || t.name) IS NOT NULL
        AND (t.name <> 'dining_sessions' OR EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'dining_sessions' AND column_name = 'waiter_member_id'))
        AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.' || t.name) AND tgname = 'write_notification'))),
  ('the app''s own login can use them', NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hospitalityos_app')
      OR (has_table_privilege('hospitalityos_app', 'hospitality_private.notification', 'SELECT')
          AND has_table_privilege('hospitalityos_app', 'hospitality_private.notification_read', 'INSERT')
          AND has_table_privilege('hospitalityos_app', 'hospitality_private.notification_preference', 'UPDATE')))
) AS checks(check_name, ok);
