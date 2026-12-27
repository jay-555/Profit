-- Step 3 of 3. Read only: run in the Supabase SQL editor after the menu and settings update of the activity log.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('menu and settings entries are allowed', (SELECT pg_get_constraintdef(oid) LIKE '%menu%settings%' FROM pg_constraint
      WHERE conrelid = to_regclass('hospitality_private.audit_event') AND conname = 'audit_event_category_check')),
  ('every menu and settings table in this database is watched', NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['tenants', 'menu_categories', 'kitchen_stations', 'menu_items', 'menu_item_variants', 'modifier_groups',
          'modifier_options', 'outlet_menu_items', 'outlet_variant_overrides', 'outlet_modifier_overrides', 'outlets', 'outlet_closures',
          'outlet_tax_policies', 'restaurant_coupons', 'customer_tags', 'dining_areas', 'dining_tables', 'outlet_qr_settings',
          'dining_table_qr_codes', 'outlet_payment_preferences', 'payment_connections', 'cashfree_partner_merchants',
          'cashfree_oauth_connections']) AS t(name)
      WHERE to_regclass('public.' || t.name) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('public.' || t.name) AND tgname = 'write_settings_to_audit_log' AND tgenabled = 'O'))),
  ('opening hours are watched', (SELECT count(*) = 3 FROM pg_trigger WHERE tgrelid = to_regclass('public.outlet_hours')
      AND tgname IN ('write_added_hours_to_audit_log', 'write_changed_hours_to_audit_log', 'write_removed_hours_to_audit_log') AND tgenabled = 'O')),
  ('entries are still locked, always', (SELECT count(*) = 2 AND bool_and(tgenabled = 'A') FROM pg_trigger
      WHERE tgrelid = to_regclass('hospitality_private.audit_event') AND tgname IN ('audit_event_is_append_only', 'audit_event_is_never_emptied'))),
  ('app users cannot call the log functions', NOT has_function_privilege('authenticated', 'hospitality_private.attach_settings_audit()', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'hospitality_private.audit_values(text,jsonb)', 'EXECUTE'))
) AS checks(check_name, ok);
