-- Step 3 of 3. Read only: run in the Supabase SQL editor after the menu extras update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('dishes have an HSN code and a packing charge', (SELECT count(*) = 2 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'menu_items' AND column_name IN ('hsn_code', 'packing_charge'))),
  ('all six tables are in, for the app only', (SELECT count(*) = 6 AND bool_and(relrowsecurity)
        AND NOT bool_or(has_table_privilege('anon', oid, 'SELECT') OR has_table_privilege('authenticated', oid, 'SELECT'))
      FROM pg_class WHERE oid IN (to_regclass('public.shared_addon_groups'), to_regclass('public.shared_addon_options'),
        to_regclass('public.area_menu_prices'), to_regclass('public.timed_menus'), to_regclass('public.timed_menu_items'),
        to_regclass('public.menu_combo_items')))),
  ('the limited app login can use them', NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hospitalityos_app')
      OR (SELECT has_table_privilege(oid, 'public.menu_combo_items', 'INSERT') FROM pg_roles WHERE rolname = 'hospitalityos_app')),
  ('changes go to the activity log', (SELECT count(*) = 6 FROM pg_trigger WHERE tgname = 'write_menu_extras_to_audit_log' AND tgenabled = 'O')),
  ('a night menu runs past midnight', hospitality_private.timed_menu_is_on(ARRAY[5]::smallint[], '22:00', '02:00', '2026-12-26 01:30'))
) AS checks(check_name, ok);
