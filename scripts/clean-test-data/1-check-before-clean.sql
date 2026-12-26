-- CHECK ONLY. Changes nothing. Shows what the clean-up would remove and what it would keep.
-- Run in the Supabase SQL editor and read the "action" column before you run 2-clean-test-data.sql.
--   remove       test and day-to-day data: visits, orders, KOTs, bills, payments, dues, points
--   keep         master data
--   your choice  kept unless you change the setting at the top of script 2
--   not listed   a table these scripts do not know. It is kept. Ask before going on.
with groups(action, names) as (values
  ('remove', array['guest_order_requests', 'guest_order_request_items',
    'dining_sessions', 'dining_session_table_assignments', 'dining_session_customers', 'dining_session_customer_events', 'waiter_opening_operations',
    'restaurant_orders', 'restaurant_order_items', 'restaurant_order_item_modifiers', 'restaurant_order_events', 'restaurant_order_item_cancellations', 'restaurant_order_first_item_receipts', 'restaurant_order_round_dispatch_receipts',
    'restaurant_kot_tickets', 'restaurant_kot_lines', 'restaurant_kot_events', 'restaurant_kot_print_jobs',
    'restaurant_bills', 'restaurant_bill_orders', 'restaurant_bill_lines', 'restaurant_bill_tax_components', 'restaurant_bill_events', 'restaurant_bill_payments', 'restaurant_bill_sequences', 'restaurant_due_collections', 'restaurant_financial_corrections',
    'session_bill_requests', 'session_bill_request_receipts', 'session_bill_splits', 'session_settlements',
    'customer_loyalty_entries',
    'restaurant_channel_orders', 'restaurant_channel_order_items', 'restaurant_channel_sync_log',
    'menu_availability_logs']),
  ('keep', array['tenants', 'outlets', 'profiles', 'platform_admins', 'tenant_members', 'tenant_roles', 'tenant_permission_overrides', 'tenant_role_audit', 'staff_outlet_assignments',
    'outlet_hours', 'outlet_closures', 'outlet_tax_policies', 'outlet_qr_settings', 'dining_areas', 'dining_tables', 'dining_table_qr_codes', 'live_dining_tables',
    'kitchen_stations', 'menu_categories', 'menu_items', 'menu_item_variants', 'modifier_groups', 'modifier_options', 'outlet_menu_items', 'outlet_variant_overrides', 'outlet_modifier_overrides', 'outlet_favourite_items',
    'restaurant_coupons', 'restaurant_channel_item_maps', 'customer_tags',
    'inventory_suppliers', 'inventory_items', 'menu_item_recipes']),
  ('your choice', array['restaurant_customers', 'customer_tag_links', 'customer_data_events',
    'inventory_movements', 'outlet_inventory_balances'])
), tables as (
  select c.relname::text as table_name,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::bigint as row_count
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
)
select coalesce(g.action, 'not listed') as action, t.table_name, t.row_count
from tables t left join groups g on t.table_name = any(g.names)
order by case coalesce(g.action, 'not listed') when 'not listed' then 0 when 'remove' then 1 when 'your choice' then 2 else 3 end, t.table_name;
