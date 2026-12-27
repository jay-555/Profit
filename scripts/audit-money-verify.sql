-- Step 3 of 3. Read only: run in the Supabase SQL editor after the money and orders update of the activity log.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('money and order entries are allowed', (SELECT pg_get_constraintdef(oid) LIKE '%money%orders%' FROM pg_constraint
      WHERE conrelid = to_regclass('hospitality_private.audit_event') AND conname = 'audit_event_category_check')),
  ('discounts, refunds, cancellations, reprints and table moves are watched', NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['restaurant_bills', 'restaurant_financial_corrections', 'restaurant_payment_refunds', 'restaurant_payment_attempts',
          'restaurant_bill_payments', 'restaurant_due_collections', 'session_bill_splits', 'restaurant_order_item_cancellations',
          'restaurant_order_events', 'restaurant_kot_print_jobs', 'guest_order_requests', 'restaurant_channel_orders',
          'dining_session_table_assignments']) AS t(name)
      WHERE to_regclass('public.' || t.name) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('public.' || t.name) AND tgname = 'write_money_to_audit_log' AND tgenabled = 'O'))),
  ('edited and removed bills and payments are watched', NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['restaurant_bills', 'restaurant_bill_payments', 'restaurant_due_collections', 'restaurant_financial_corrections']) AS t(name)
      WHERE to_regclass('public.' || t.name) IS NOT NULL AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('public.' || t.name)
          AND tgname IN ('write_edits_to_audit_log', 'write_removals_to_audit_log', 'write_emptying_to_audit_log') AND tgenabled = 'O') <> 3)),
  ('entries are still locked, always', (SELECT count(*) = 2 AND bool_and(tgenabled = 'A') FROM pg_trigger
      WHERE tgrelid = to_regclass('hospitality_private.audit_event') AND tgname IN ('audit_event_is_append_only', 'audit_event_is_never_emptied'))),
  ('app users cannot call the log functions', NOT has_function_privilege('authenticated', 'hospitality_private.attach_money_audit()', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'hospitality_private.audit_money_event(text,jsonb,jsonb,boolean)', 'EXECUTE'))
) AS checks(check_name, ok);
