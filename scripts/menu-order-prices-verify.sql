-- Step 3 of 3. Read only: run in the Supabase SQL editor after the menu order prices update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('categories have a tax category and a prep time', (SELECT count(*) = 2 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'menu_categories' AND column_name IN ('default_tax_category', 'default_prep_minutes'))),
  ('all four tables are in, for the app only', (SELECT count(*) = 4 AND bool_and(relrowsecurity)
        AND NOT bool_or(has_table_privilege('anon', oid, 'SELECT') OR has_table_privilege('authenticated', oid, 'SELECT'))
      FROM pg_class WHERE oid IN (to_regclass('public.order_menu_prices'), to_regclass('public.menu_category_stations'),
        to_regclass('public.menu_stock_returns'), to_regclass('public.menu_photos')))),
  ('the limited app login can use them', NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hospitalityos_app')
      OR (SELECT has_table_privilege(oid, 'public.order_menu_prices', 'INSERT') FROM pg_roles WHERE rolname = 'hospitalityos_app')),
  ('changes go to the activity log', (SELECT count(*) = 2 FROM pg_trigger WHERE tgname = 'write_menu_order_prices_to_audit_log' AND tgenabled = 'O')),
  ('stock changes cancel a return time', (SELECT count(*) = 2 FROM pg_trigger WHERE tgname = 'forget_stock_return' AND tgenabled = 'O'))
) AS checks(check_name, ok);
