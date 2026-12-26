-- REMOVES DATA FOR EVERY RESTAURANT IN THIS DATABASE. Keeps the master data: restaurants, outlets, staff and logins, roles,
-- tables and QR codes, menu, kitchen stations, taxes, coupons, customer tags, suppliers, stock items and recipes.
--
-- Do NOT run it once real bills have been issued. It deletes every bill and invoice numbers start again from 1.
--
-- BEFORE RUNNING
--   1. Run 1-check-before-clean.sql and read its result.
--   2. Stop the API, or make sure nobody is using the app.
--   3. Change v_confirm below to 'DELETE TEST DATA'. Until then the script stops and changes nothing.
--
-- It is one transaction: if anything fails, nothing is removed. A copy of every removed table is kept in the private
-- schema clean_backup. When you are happy with the result, remove the copy with: drop schema clean_backup cascade;
do $clean$
declare
  v_confirm          text    := 'NO';     -- <-- change to 'DELETE TEST DATA'
  v_remove_customers boolean := false;    -- <-- true also removes customers, their tag links and consent history
  v_reset_stock      boolean := false;    -- <-- true also removes stock history and sets every stock count to 0
  v_tables text[] := array['guest_order_requests', 'guest_order_request_items',
    'dining_sessions', 'dining_session_table_assignments', 'dining_session_customers', 'dining_session_customer_events', 'waiter_opening_operations',
    'restaurant_orders', 'restaurant_order_items', 'restaurant_order_item_modifiers', 'restaurant_order_events', 'restaurant_order_item_cancellations', 'restaurant_order_first_item_receipts', 'restaurant_order_round_dispatch_receipts',
    'restaurant_kot_tickets', 'restaurant_kot_lines', 'restaurant_kot_events', 'restaurant_kot_print_jobs',
    'restaurant_bills', 'restaurant_bill_orders', 'restaurant_bill_lines', 'restaurant_bill_tax_components', 'restaurant_bill_events', 'restaurant_bill_payments', 'restaurant_payment_refunds', 'restaurant_bill_sequences', 'restaurant_due_collections', 'restaurant_financial_corrections',
    'session_bill_requests', 'session_bill_request_receipts', 'session_bill_splits', 'session_settlements',
    'customer_loyalty_entries',
    'restaurant_channel_orders', 'restaurant_channel_order_items', 'restaurant_channel_sync_log',
    'menu_availability_logs'];
  v_keep text[] := array['tenants', 'outlets', 'profiles', 'platform_admins', 'tenant_members', 'tenant_roles', 'tenant_permission_overrides', 'tenant_role_audit', 'staff_outlet_assignments',
    'outlet_hours', 'outlet_closures', 'outlet_tax_policies', 'outlet_qr_settings', 'dining_areas', 'dining_tables', 'dining_table_qr_codes', 'live_dining_tables',
    'kitchen_stations', 'menu_categories', 'menu_items', 'menu_item_variants', 'modifier_groups', 'modifier_options', 'outlet_menu_items', 'outlet_variant_overrides', 'outlet_modifier_overrides', 'outlet_favourite_items',
    'restaurant_coupons', 'restaurant_channel_item_maps', 'customer_tags',
    'inventory_suppliers', 'inventory_items', 'menu_item_recipes'];
  v_name text;
  v_list text;
  v_linked text;
begin
  if v_confirm is distinct from 'DELETE TEST DATA' then
    raise exception 'Nothing was changed. Set v_confirm to DELETE TEST DATA at the top of this script to go on.';
  end if;
  if to_regnamespace('clean_backup') is not null then
    raise exception 'Nothing was changed. A copy from an earlier clean-up is still there. Remove it first: drop schema clean_backup cascade;';
  end if;
  set local lock_timeout = '10s';

  if v_remove_customers then
    v_tables := v_tables || array['restaurant_customers', 'customer_tag_links', 'customer_data_events'];
  end if;
  if v_reset_stock then
    v_tables := v_tables || array['inventory_movements'];
  end if;
  -- Customer and stock tables stay unless their setting is on.
  if not v_remove_customers then
    v_keep := v_keep || array['restaurant_customers', 'customer_tag_links', 'customer_data_events'];
  end if;
  if not v_reset_stock then
    v_keep := v_keep || array['inventory_movements', 'outlet_inventory_balances'];
  end if;

  -- Some tables belong to optional updates, so only those this database has are used.
  select array_agg(n order by n) into v_tables from unnest(v_tables) n where to_regclass('public.' || n) is not null;

  -- A database can hold tables this script has never heard of. Any with a foreign key into a removed table, directly or
  -- through another, has rows that belong to that data, so it is removed with it. If one of them is a table to keep,
  -- or sits outside the public schema, stop instead. Partitions follow their parent table.
  with recursive linked(oid) as (
    select to_regclass('public.' || n)::oid from unnest(v_tables) n
    union
    select f.conrelid from pg_constraint f join linked l on f.confrelid = l.oid where f.contype = 'f'
  )
  select string_agg(c.oid::regclass::text, ', ') filter (where c.relnamespace <> 'public'::regnamespace or c.relname::text = any(v_keep)),
         string_agg(c.relname::text, ', ' order by c.relname) filter (where c.relname::text <> all(v_tables)),
         array_agg(c.relname::text order by c.relname)
    into v_name, v_linked, v_tables
    from linked l join pg_class c on c.oid = l.oid
   where not c.relispartition;
  if v_name is not null then
    raise exception 'Nothing was changed. These tables must be kept but point at data being removed: %', v_name;
  end if;
  if v_linked is not null then
    raise notice 'Also removing linked tables: %', v_linked;
  end if;

  -- One lock for all of them, so no order can slip in between the copy and the removal.
  select string_agg(format('public.%I', n), ', ') into v_list from unnest(v_tables) n;
  execute 'lock table ' || v_list || ' in access exclusive mode';

  create schema clean_backup;
  revoke all on schema clean_backup from public;
  foreach v_name in array v_tables loop
    execute format('create table clean_backup.%I as table public.%I', v_name, v_name);
  end loop;
  if v_reset_stock and to_regclass('public.outlet_inventory_balances') is not null then
    create table clean_backup.outlet_inventory_balances as table public.outlet_inventory_balances;
    update public.outlet_inventory_balances
       set quantity_on_hand = 0, version = version + 1, updated_at = now() where quantity_on_hand <> 0;
  end if;

  -- No CASCADE on purpose: if a table that is not on the list depends on these, this stops instead of emptying it.
  execute 'truncate table ' || v_list;

  -- Every table on the floor is free again.
  update public.live_dining_tables set status = 'available', version = version + 1, updated_at = now()
   where status <> 'available';
  raise notice 'Clean-up finished. Now run 3-verify-after-clean.sql.';
end
$clean$;
