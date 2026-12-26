-- CHECK ONLY. Changes nothing. Shows what the clean-up would remove and what it would keep.
-- Run in the Supabase SQL editor and read the "action" column before you run 2-clean-test-data.sql.
--   remove       test and day-to-day data: visits, orders, KOTs, bills, payments, dues, points
--   keep         master data
--   your choice  kept unless you change the setting at the top of script 2
--   remove (linked)  a table these scripts do not know by name, but whose rows point at data being removed
--   blocks       a table to be kept that points at data being removed. Script 2 will stop until this is sorted out.
--   not listed   a table these scripts do not know, with no link to removed data. It is kept.
with recursive groups(action, names) as (values
  ('remove', array['guest_order_requests', 'guest_order_request_items',
    'dining_sessions', 'dining_session_table_assignments', 'dining_session_customers', 'dining_session_customer_events', 'waiter_opening_operations',
    'restaurant_orders', 'restaurant_order_items', 'restaurant_order_item_modifiers', 'restaurant_order_events', 'restaurant_order_item_cancellations', 'restaurant_order_first_item_receipts', 'restaurant_order_round_dispatch_receipts',
    'restaurant_kot_tickets', 'restaurant_kot_lines', 'restaurant_kot_events', 'restaurant_kot_print_jobs',
    'restaurant_bills', 'restaurant_bill_orders', 'restaurant_bill_lines', 'restaurant_bill_tax_components', 'restaurant_bill_events', 'restaurant_bill_payments', 'restaurant_payment_refunds', 'restaurant_bill_sequences', 'restaurant_due_collections', 'restaurant_financial_corrections',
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
), linked(oid) as (
  -- everything that has a foreign key into a removed table, directly or through another table
  select c.oid from pg_class c, groups g
   where g.action = 'remove' and c.relnamespace = 'public'::regnamespace and c.relname::text = any(g.names)
  union
  select f.conrelid from pg_constraint f join linked l on f.confrelid = l.oid where f.contype = 'f'
), tables as (
  select c.oid, c.relname::text as table_name,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::bigint as row_count
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
), listed as (
  select case when t.oid not in (select oid from linked) then coalesce(g.action, 'not listed')
              when g.action = 'keep' then 'blocks'
              else coalesce(g.action, 'remove (linked)') end as action,
         t.table_name, t.row_count
  from tables t left join groups g on t.table_name = any(g.names)
)
select action, table_name, row_count from listed
order by case action when 'blocks' then 0 when 'remove (linked)' then 1 when 'not listed' then 2 when 'remove' then 3 when 'your choice' then 4 else 5 end, table_name;
